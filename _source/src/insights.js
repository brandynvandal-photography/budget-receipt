/* BudgetInsights — everything Home, the ask sheet and the Map show, worked
 * out from the ledger. Pure functions: same inputs, same answer, nothing
 * stored, `today` passed in. All amounts are integer cents.
 *
 * now()     the money basis every screen shares (free to spend, bills held,
 *           pace, how long it lasts, what is safe to stash)
 * map()     where the money went in a pay cycle or month, as parts that add up
 * days()    the same period one day at a time
 * above() / repeats() / covers()   the short list of numbers worth acting on
 */
(function (root) {
  "use strict";
  var C = root.BudgetCore;

  /* ---------- calendar days as YYYY-MM-DD ---------- */
  function addDays(iso, n) {
    var d = new Date(iso + "T12:00:00");
    d.setDate(d.getDate() + n);
    var p = function (x) { return (x < 10 ? "0" : "") + x; };
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate());
  }
  function dayDiff(a, b) { // b - a in whole days
    return Math.round((new Date(b + "T12:00:00") - new Date(a + "T12:00:00")) / 864e5);
  }
  function addMonths(month, n) {
    var y = +month.slice(0, 4), m = +month.slice(5, 7) - 1 + n;
    y += Math.floor(m / 12); m = ((m % 12) + 12) % 12;
    return y + "-" + (m < 9 ? "0" : "") + (m + 1);
  }

  /* ---------- what kind of money is this? ---------- */
  // bill  = fixed and dated (rent, utilities, insurance, bills)
  // need  = everyday essentials, spend = everyday wants, stash = set aside
  var FIXED = { rent: 1, util: 1, ins: 1, bills: 1 };
  function kindOf(cat) {
    if (!cat) return "spend";
    if (cat.class === "SAVING") return "stash";
    if (FIXED[cat.id] || cat.class === "BILL") return "bill";
    return cat.class === "NEED" ? "need" : "spend";
  }
  function indexCats(categories) {
    var m = {};
    (categories || []).forEach(function (c) { m[c.id] = c; });
    return m;
  }
  var counts = function (t) { return !t.isTransfer && !t.billCovered; };
  // Everyday spending is what a daily pace can be read from. Fixed bills are
  // left out: rent on the 1st is not "$150 a day", and bills are held separately.
  function isEveryday(t, byId) {
    if (!counts(t) || String(t.id || "").indexOf("rec") === 0) return false;
    var k = kindOf(byId[t.categoryId]);
    return k === "need" || k === "spend";
  }
  function sumBetween(txns, from, to, test) { // [from, to)
    return txns.reduce(function (s, t) {
      return t.date >= from && t.date < to && test(t) ? s + t.amount : s;
    }, 0);
  }

  /* ---------- pay cycles ---------- */
  // The latest payday on or before `iso`: the day nextPayday() lands on itself.
  function lastPayday(anchor, schedule, iso) {
    if (!anchor) return null;
    for (var i = 0, d = iso; i < 35; i++, d = addDays(d, -1))
      if (C.nextPayday(anchor, schedule, d) === d) return d;
    return null;
  }
  // The period `today` sits in: payday to payday when one is set, else the month.
  function periodAt(settings, today, cycle) {
    var pay = settings.paycheck || {}, sched = pay.schedule || "biweekly";
    if (cycle && pay.payDate) {
      var start = lastPayday(pay.payDate, sched, today);
      var end = C.nextPayday(pay.payDate, sched, addDays(today, 1));
      if (start && end) return { mode: "cycle", start: start, end: end };
    }
    return monthPeriod(today.slice(0, 7));
  }
  function monthPeriod(month) {
    return { mode: "month", start: month + "-01", end: addMonths(month, 1) + "-01" };
  }
  function before(settings, period) {
    return period.mode === "month"
      ? monthPeriod(addMonths(period.start.slice(0, 7), -1))
      : periodAt(settings, addDays(period.start, -1), true);
  }
  // Up to three earlier periods the ledger fully covers.
  function earlier(settings, period, txns) {
    var first = null;
    txns.forEach(function (t) {
      if (String(t.id || "").indexOf("rec") !== 0 && (first == null || t.date < first)) first = t.date;
    });
    var out = [], w = period;
    while (first && out.length < 3) {
      w = before(settings, w);
      if (w.start < first || w.mode !== period.mode) break;
      out.push(w);
    }
    return out;
  }

  /* ---------- dated bills ---------- */
  function dues(commitments, from, to) { // [from, to), in date order
    var out = [];
    for (var m = from.slice(0, 7); m + "-01" < to; m = addMonths(m, 1)) {
      (commitments || []).forEach(function (c) {
        if (!(c.amount > 0)) return;
        var d = Math.min(c.dueDay || 1, C.daysInMonth(m));
        var iso = m + "-" + (d < 10 ? "0" : "") + d;
        if (iso >= from && iso < to) out.push({ id: c.id, name: c.name, cents: c.amount, date: iso });
      });
    }
    return out.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
  }

  /* ---------- the one basis ---------- */
  function now(p) {
    var today = p.today, month = today.slice(0, 7), txns = p.txns || [], income = p.income || [];
    var settings = p.settings || {}, byId = indexCats(p.categories), bank = p.availableNow;
    var dayNum = +today.slice(8, 10), dim = C.daysInMonth(month), nextMonth = addMonths(month, 1) + "-01";
    var monthIn = C.monthIncome(income, month), monthOut = C.monthSpend(txns, month), net = monthIn - monthOut;
    var floor = settings.balanceFloor || 0;

    // Horizon: a real balance paces to payday, or over the rest of the month
    // when no payday is set (freelance never has one). Only without a bank is it
    // the month's own in − out. On payday itself the horizon is the NEXT payday.
    var pay = settings.paycheck || {}, sched = pay.schedule || "biweekly";
    var freelance = (settings.incomeMode || "paycheck") === "freelance";
    var nextPay = freelance ? null : C.nextPayday(pay.payDate, sched, today);
    var payEnd = nextPay === today ? C.nextPayday(pay.payDate, sched, addDays(today, 1)) : nextPay;
    var horizon = bank == null ? "month" : payEnd ? "pay" : "free";
    var toPay = payEnd ? dayDiff(today, payEnd) : null;
    var days = horizon === "pay" ? toPay : dim - dayNum + 1; // counting today
    var paceDays = horizon === "pay" ? toPay : dim - dayNum;

    // Bills: dated ones still to come this month or before payday, plus the
    // rent, utilities and other fixed costs recent months say are still coming.
    var until = horizon === "pay" && payEnd > nextMonth ? payEnd : nextMonth;
    var due = dues(settings.commitments, today, until);
    var cents = function (list) { return list.reduce(function (s, d) { return s + d.cents; }, 0); };
    var isFixed = function (t) { return !t.isTransfer && kindOf(byId[t.categoryId]) === "bill"; };
    var monthsAll = C.monthsWithData(income, txns).filter(function (m) { return m < month; });
    var recent = monthsAll.slice(-3);
    var between = function (m, test) { return sumBetween(txns, m + "-01", addMonths(m, 1) + "-01", test); };
    // average fixed spending on days [a, b) of the given months, for one
    // category or all of them
    var usualFixed = function (months, a, b, cat) {
      return months.length ? Math.round(months.reduce(function (s, m) {
        return s + between(m, function (t) {
          var d = +t.date.slice(8, 10);
          return d >= a && d < b && isFixed(t) && (!cat || t.categoryId === cat);
        });
      }, 0) / months.length) : 0;
    };
    // This month: a kind of bill that is mostly paid is done (a power bill $5
    // under its average is not "still coming"). Otherwise the rest of it is, but
    // no more than usually lands from about now on. Bills typed in by hand are
    // in `due` or already past and never count twice.
    var autoBills = 0, paid = between(month, isFixed);
    (p.categories || []).forEach(function (c) {
      if (kindOf(c) !== "bill") return;
      var usual = usualFixed(recent, 1, 32, c.id), got = between(month, function (t) { return isFixed(t) && t.categoryId === c.id; });
      if (usual > 0 && got < usual * 0.75) autoBills += Math.min(usual - got, usualFixed(recent, dayNum - 7, 32, c.id));
    });
    autoBills = Math.max(0, autoBills - cents(dues(settings.commitments, today, nextMonth))
      - Math.max(0, cents(dues(settings.commitments, month + "-01", today)) - paid));
    // The first days of next month, when payday is past them.
    if (until > nextMonth)
      autoBills += Math.max(0, usualFixed(recent.concat(month).slice(-3), 1, +payEnd.slice(8, 10))
        - cents(dues(settings.commitments, nextMonth, until)));
    var held = cents(due) + autoBills;

    // Pace: everyday spending per day, steadied by past months early on.
    var everyday = function (t) { return isEveryday(t, byId); };
    var varMTD = between(month, everyday);
    var past = recent.map(function (m) { return between(m, everyday); }).filter(function (x) { return x > 0; });
    var typical = past.length ? Math.round(past.reduce(function (a, b) { return a + b; }, 0) / past.length) : 0;
    var pace = dayNum >= 3 || typical > 0 ? C.paceRate(varMTD, dayNum, typical) : null;
    if (pace != null && pace < 0) pace = 0;

    var base = horizon === "month" ? net : bank - floor;
    var free = base - held;
    var end = pace == null ? free : Math.round(free - pace * paceDays);
    var lasts = pace > 0 ? Math.max(0, free) / pace : free > 0 ? Infinity : 0;
    var spare = Math.max(0, pace == null ? free * 0.25 : end * 0.75);
    var safe = spare >= 2500 ? Math.floor(spare / 2500) * 2500 : Math.floor(spare / 500) * 500;

    // What the verdict engine takes (see simpleVerdict). With a bank its
    // projection is `end`, bills included, so an answer can never say "spend"
    // while Home says the money runs out. Without one the engine takes the
    // held bills off itself (ctx.heldManual).
    var clamped = horizon === "month" ? net : Math.max(0, base);
    var projected = pace == null ? null : bank != null ? end : Math.round(net - pace * paceDays);
    var perDayRaw = horizon === "month" ? (net > 0 ? Math.floor(net / days) : null) : Math.floor(clamped / days);
    var inc = {};
    income.forEach(function (e) { var m = C.monthOf(e.date); inc[m] = (inc[m] || 0) + e.amount; });
    var vals = Object.keys(inc).filter(function (m) { return m < month; }).map(function (m) { return inc[m]; });
    var stability = 0.7;
    if (vals.length >= 2) {
      var mean = vals.reduce(function (a, b) { return a + b; }, 0) / vals.length;
      var v = vals.reduce(function (s, x) { return s + (x - mean) * (x - mean); }, 0) / vals.length;
      stability = mean > 0 ? Math.max(0, Math.min(1, 1 - Math.sqrt(v) / mean)) : 0.5;
    }
    return {
      today: today, month: month, horizon: horizon, freelance: freelance,
      bank: bank, floor: floor, monthIn: monthIn, monthOut: monthOut, net: net,
      nextPay: nextPay, payEnd: payEnd, payAmount: pay.amount || 0,
      days: days, due: due, autoBills: autoBills, held: held,
      free: free, perDay: days > 0 ? Math.floor(Math.max(0, free) / days) : 0,
      pace: pace, end: end, lasts: lasts, makesIt: free >= 0 && end >= 0,
      runsOut: free >= 0 && end >= 0 ? null : addDays(today, Math.floor(lasts)),
      safe: safe, empty: bank == null && monthIn === 0 && monthOut === 0,
      period: periodAt(settings, today, horizon === "pay"),
      engine: {
        left: clamped, projected: projected, perDay: perDayRaw,
        ctx: {
          bank: bank, floor: floor, reserved: held, heldManual: bank == null ? held : 0,
          cushion: p.totalCushion, burn: p.burn, targetRunway: settings.targetRunway,
          stability: stability, trajectory: net > 0 ? 1 : net < 0 ? -1 : 0,
          daysLeft: days,
        },
      },
    };
  }

  /* ---------- the map: parts that add up ---------- */
  // Spending per category in a period, next to the usual for the same number
  // of days in earlier periods (null until two of them exist).
  function byCategory(p, period, upto) {
    var byId = indexCats(p.categories), txns = (p.txns || []).filter(counts), sums = {};
    var stop = upto && upto < period.end ? upto : period.end;
    var add = function (into, from, to) {
      txns.forEach(function (t) {
        if (t.date < from || t.date >= to) return;
        var k = kindOf(byId[t.categoryId]) === "stash" ? "_stash" : t.categoryId && byId[t.categoryId] ? t.categoryId : "_un";
        into[k] = (into[k] || 0) + t.amount;
      });
    };
    add(sums, period.start, stop);
    var prior = earlier(p.settings || {}, period, p.txns || []), was = {}, len = dayDiff(period.start, stop);
    prior.forEach(function (w) {
      var to = addDays(w.start, len);
      add(was, w.start, stop === period.end || to > w.end ? w.end : to);
    });
    return Object.keys(sums).map(function (k) {
      var cat = byId[k];
      return {
        key: k, cents: sums[k], kind: k === "_stash" ? "stash" : kindOf(cat),
        name: k === "_stash" ? "Stashed" : cat ? cat.name || "Unnamed" : "Uncategorized",
        usual: prior.length >= 2 ? Math.round((was[k] || 0) / prior.length) : null,
      };
    }).sort(function (a, b) { return b.cents - a.cents; });
  }
  function map(p, n, month) {
    var past = month && month !== n.month;
    var period = past ? monthPeriod(month) : n.period;
    var cats = byCategory(p, period, past ? null : addDays(n.today, 1)).filter(function (c) { return c.cents > 0; });
    var spent = cats.reduce(function (s, c) { return s + c.cents; }, 0), parts = [], short = 0;
    if (past) {
      var left = C.monthIncome(p.income || [], month) - C.monthSpend(p.txns || [], month);
      if (left > 0) parts.push({ key: "free", kind: "free", name: "Left over", cents: left });
      short = Math.max(0, -left);
    } else {
      // Only real money gets a tile: when free is negative the bank itself
      // is split between the bills and the floor, and the gap is reported.
      var have = n.horizon === "month" ? Math.max(0, n.net) : Math.max(0, n.bank);
      if (n.free > 0) parts.push({ key: "free", kind: "free", name: "Free to spend", cents: n.free });
      var held = Math.min(n.held, have);
      if (held > 0) parts.push({ key: "held", kind: "bill", name: "Held for bills", cents: held });
      var floor = n.horizon === "month" ? 0 : Math.min(n.floor, have - held);
      if (floor > 0) parts.push({ key: "floor", kind: "floor", name: "Your floor", cents: floor });
      short = Math.max(0, -n.free);
    }
    parts = parts.concat(cats);
    return {
      period: period, past: !!past, parts: parts, spent: spent, short: short,
      total: parts.reduce(function (s, c) { return s + c.cents; }, 0),
    };
  }
  // Squarified treemap in a w × h box: bigger amount, bigger tile.
  function blocks(parts, w, h) {
    var a = parts.slice().sort(function (p, q) { return q.cents - p.cents; });
    var total = a.reduce(function (s, i) { return s + i.cents; }, 0), out = [], x = 0, y = 0, i = 0;
    if (!(total > 0)) return out;
    var k = (w * h) / total;
    var worst = function (r, side) {
      var t = r.reduce(function (p, q) { return p + q; }, 0);
      return Math.max.apply(null, r.map(function (v) { return Math.max((side * side * v) / (t * t), (t * t) / (side * side * v)); }));
    };
    while (i < a.length) {
      var side = Math.min(w, h), r = [a[i].cents * k];
      while (i + r.length < a.length) {
        var more = r.concat(a[i + r.length].cents * k);
        if (worst(more, side) > worst(r, side)) break;
        r = more;
      }
      var depth = r.reduce(function (p, q) { return p + q; }, 0) / side, at = 0, wide = h <= w;
      r.forEach(function (v, j) {
        var len = v / depth;
        out.push(wide ? { part: a[i + j], x: x, y: y + at, w: depth, h: len } : { part: a[i + j], x: x + at, y: y, w: len, h: depth });
        at += len;
      });
      if (wide) { x += depth; w -= depth; } else { y += depth; h -= depth; }
      i += r.length;
    }
    return out;
  }

  /* ---------- one day at a time ---------- */
  function days(p, n, month) {
    var past = month && month !== n.month, period = past ? monthPeriod(month) : n.period;
    var byId = indexCats(p.categories), out = [];
    var due = past ? [] : dues((p.settings || {}).commitments, addDays(n.today, 1), period.end > n.today ? period.end : n.today);
    for (var d = period.start; d < period.end; d = addDays(d, 1)) {
      var list = (p.txns || []).filter(function (t) {
        return t.date === d && counts(t) && kindOf(byId[t.categoryId]) !== "stash";
      });
      var top = list.slice().sort(function (a, b) { return b.amount - a.amount; })[0];
      out.push({
        date: d, future: d > n.today, today: d === n.today, list: list,
        spent: list.reduce(function (s, t) { return s + t.amount; }, 0),
        kind: top ? kindOf(byId[top.categoryId]) : null,
        due: due.filter(function (x) { return x.date === d; }),
      });
    }
    return out;
  }

  /* ---------- numbers worth acting on ---------- */
  // The everyday category furthest above its usual, if it is far enough to
  // matter ($10 and 15%).
  function above(p, n) {
    var best = null;
    byCategory(p, n.period, addDays(n.today, 1)).forEach(function (c) {
      if (c.usual == null || c.key === "_un" || (c.kind !== "need" && c.kind !== "spend")) return;
      var over = c.cents - c.usual;
      if (over < 1000 || over < c.usual * 0.15) return;
      if (!best || over > best.over) best = { key: c.key, name: c.name, kind: c.kind, cents: c.cents, usual: c.usual, over: over };
    });
    return best;
  }
  // Same place, small amounts, three times or more in 30 days.
  function repeats(p, n) {
    var byId = indexCats(p.categories), from = addDays(n.today, -29), groups = {}, best = null;
    (p.txns || []).forEach(function (t) {
      if (t.date < from || t.date > n.today || !isEveryday(t, byId) || !(t.amount > 0) || t.amount > 2500) return;
      if (/^asked ·/i.test(t.merchant || "")) return;
      var key = String(t.merchant || "").toLowerCase().replace(/[^a-z& ]+/g, " ").replace(/\s+/g, " ").trim();
      if (key.length < 3) return;
      var g = groups[key] || (groups[key] = { name: t.merchant, key: t.categoryId, times: 0, cents: 0 });
      g.times++; g.cents += t.amount;
    });
    Object.keys(groups).forEach(function (k) {
      var g = groups[k];
      if (g.times >= 3 && (!best || g.cents > best.cents)) best = g;
    });
    if (best) best.each = Math.round(best.cents / best.times);
    return best;
  }
  // Days of normal spending the stash alone would pay for.
  function covers(saved, burn) {
    return burn > 0 ? Math.max(0, Math.floor(saved / (burn / 30))) : null;
  }
  // The stash over the last six months, walked back from today's total through
  // the entries that built it, so the line always ends at the number on screen.
  function stashLine(p) {
    var byId = indexCats(p.categories), from = addDays(p.today, -180), sums = {}, pts = [], v = p.savedTotal || 0;
    (p.txns || []).forEach(function (t) {
      if (t.isTransfer || t.date <= from || kindOf(byId[t.categoryId]) !== "stash") return;
      var d = t.date > p.today ? p.today : t.date; // later ones are already in the total
      sums[d] = (sums[d] || 0) + t.amount;
    });
    var days = Object.keys(sums).sort();
    // A synced savings balance moves for reasons the entries can't show.
    if (days.length < 2 || (p.settings || {}).savingsAnchor) return [];
    if (days[days.length - 1] !== p.today) pts.push({ d: p.today, v: v });
    for (var i = days.length - 1; i >= 0; i--) { pts.push({ d: days[i], v: v }); v -= sums[days[i]]; }
    pts.push({ d: addDays(days[0], -1), v: v });
    return pts.reverse();
  }
  // A daily cap the person set: { cents, until } per category, or "_all".
  // Lapses when the pay cycle it was set in ends.
  function cap(settings, key, today) {
    var c = ((settings || {}).caps || {})[key];
    return c && c.cents > 0 && c.until > today ? c.cents : null;
  }
  function spentToday(p, n, key) {
    var byId = indexCats(p.categories);
    return sumBetween(p.txns || [], n.today, addDays(n.today, 1), function (t) {
      return isEveryday(t, byId) && (key === "_all" || t.categoryId === key);
    });
  }

  root.BudgetInsights = {
    addDays: addDays, dayDiff: dayDiff, addMonths: addMonths, kindOf: kindOf, lastPayday: lastPayday,
    periodAt: periodAt, earlier: earlier, dues: dues, now: now, byCategory: byCategory, map: map,
    blocks: blocks, days: days, above: above, repeats: repeats, covers: covers, stashLine: stashLine, cap: cap, spentToday: spentToday,
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
