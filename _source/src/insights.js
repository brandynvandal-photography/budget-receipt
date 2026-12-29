/* BudgetInsights — everything Home, the ask sheet and the Map show, worked
 * out from the ledger. Pure functions: same inputs, same answer, nothing
 * stored, `today` passed in. All amounts are integer cents.
 *
 * now()     the money basis every screen shares (free to spend, bills held,
 *           pace, how long it lasts, what is safe to stash)
 * map()     where the money went in a pay cycle or month, as parts that add up
 * days()    the same period one day at a time
 * series() / repeating()   what keeps charging: subscriptions, bills, habits
 * tips()    ways to save, each with a dollar amount and one thing to do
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
        if (iso >= from && iso < to) out.push({ id: c.id, name: cleanName(c.name), cents: c.amount, date: iso });
      });
    }
    return out.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
  }

  /* ---------- bills nobody typed in ---------- */
  // "Not due" on Home hides one charge on one date. The next one comes back.
  function skipped(settings, id, date) { return !!(settings.notDue || {})[id + "@" + date]; }
  // Bills that landed around the same day in at least two of the last three
  // months are expected again. A bill seen once is not. Each one has a name and
  // a date, so a wrong one can be dismissed by itself.
  function expected(p, all, until) {
    var today = p.today, month = today.slice(0, 7), next = addMonths(month, 1), settings = p.settings || {};
    var byId = indexCats(p.categories), off = {}, groups = {}, rows = [], open = [], used = {}, ids = {}, out = [];
    all.forEach(function (c) { if (c.off) c.charges.forEach(function (t) { off[t.id] = 1; }); });
    var months = C.monthsWithData(p.income || [], p.txns || []).filter(function (m) { return m < month; });
    var day = function (t) { return +t.date.slice(8, 10); };
    var apart = function (a, b) { var d = Math.abs(a - b); return Math.min(d, Math.abs(30 - d)); };
    var oldest = addMonths(month, -4) + "-01", early = addDays(month + "-01", -6);
    (p.txns || []).forEach(function (t) {
      if (!counts(t) || !(t.amount > 0) || t.date > today || t.date < oldest || off[t.id] || String(t.id || "").indexOf("rec") === 0) return;
      if (kindOf(byId[t.categoryId]) !== "bill") return;
      var key = t.categoryId + ":" + placeKey(t.merchant);
      rows.push(t);
      (groups[key] || (groups[key] = [])).push(t);
    });
    // Charges that belong together: one a month, close in day (and in amount
    // when the bank gives the place a new name each time).
    var chains = function (list, span, same) {
      var c = [];
      list.filter(function (t) { return span.indexOf(t.date.slice(0, 7)) >= 0; }).sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; }).forEach(function (t) {
        var best = null, gap = same ? 5 : 9;
        c.forEach(function (x) {
          var g = apart(day(x[0]), day(t));
          if (g < gap && !x.some(function (y) { return y.date.slice(0, 7) === t.date.slice(0, 7); }) && (!same || near(x[0].amount, t.amount))) { best = x; gap = g; }
        });
        if (best) best.push(t); else c.push([t]);
      });
      return c.filter(function (x) { return x.length > 1; });
    };
    var typed = (settings.commitments || []).slice();
    var look = function (key, list, same) {
      var found = false;
      [[month, months.slice(-3), 12], [next, months.concat(month).slice(-3), 6]].forEach(function (w) {
        chains(list, w[1], same).map(function (x) {
          var d = Math.min(day(x[0]), C.daysInMonth(w[0]));
          return { x: x, date: w[0] + "-" + (d < 10 ? "0" : "") + d };
        }).sort(function (a, b) { return a.date < b.date ? -1 : 1; }).forEach(function (e) {
          found = true;
          var last = e.x[0], cents = near(last.amount, e.x[1].amount) ? last.amount : Math.round((last.amount + e.x[1].amount) / 2);
          // paid already, a little early or late
          var paid = null, gap = w[2] + 1;
          list.forEach(function (t) {
            var g = Math.abs(dayDiff(t.date, e.date));
            if (t.date >= early && !used[t.id] && g < gap && (!same || near(t.amount, cents))) { paid = t; gap = g; }
          });
          if (paid) { used[paid.id] = 1; return; }
          open.push({ key: key, same: same, date: e.date, last: last, cents: cents });
        });
      });
      return found;
    };
    var settle = function (e) {
      var last = e.last, cents = e.cents, key = e.key, same = e.same;
      // the same bill under a new name this month
      var other = rows.filter(function (t) {
        return !used[t.id] && t.date >= early && t.categoryId === last.categoryId && Math.abs(dayDiff(t.date, e.date)) <= 6 && Math.abs(t.amount - cents) <= Math.max(500, cents * 0.2);
      })[0];
      if (other) { used[other.id] = 1; return; }
      if (e.date >= until || e.date < addDays(today, -7)) return;
      // a bill typed in by hand is already held
      var name = placeKey(last.merchant), mine = typed.filter(function (c) {
        var n = placeKey(c.name);
        return (n && name && (name.indexOf(n) >= 0 || n.indexOf(name) >= 0)) || (apart(c.dueDay || 1, day(last)) <= 5 && Math.abs(c.amount - cents) <= Math.max(500, cents * 0.2));
      })[0];
      if (mine) return;
      var id = "exp:" + key + (same ? cents : ""), at = e.date;
      while (ids[id + "@" + at]) id += "+";
      ids[id + "@" + at] = 1;
      if (skipped(settings, id, at)) return;
      out.push({
        id: id, name: cleanName(last.merchant) || (byId[last.categoryId] || {}).name || "Bill", cents: cents,
        date: at < today ? today : at, late: at < today, guess: true, skip: id + "@" + at,
      });
    };
    var rest = {};
    Object.keys(groups).forEach(function (key) {
      if (/:$/.test(key) || !look(key, groups[key], false)) {
        var cat = key.split(":")[0];
        rest[cat] = (rest[cat] || []).concat(groups[key]);
      }
    });
    Object.keys(rest).forEach(function (cat) { look(cat + ":", rest[cat], true); });
    open.forEach(settle);
    return out;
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
    // rent, utilities and other bills recent months say are still coming.
    var until = horizon === "pay" && payEnd > nextMonth ? payEnd : nextMonth;
    // Subscriptions with a known next charge are held like a bill, and leave the
    // daily pace so the same charge is never counted twice.
    var all = series(p), subIds = {}, due = dues(settings.commitments, today, until);
    all.forEach(function (c) {
      if (c.kind === "bill" || c.off || c.bill) return;
      if (!c.ended) c.charges.forEach(function (t) { subIds[t.id] = 1; });
      if (c.ended) return;
      for (var i = 1, d = c.next; d < until; d = step(c.last, c.every, ++i))
        if (!skipped(settings, c.id, d)) due.push({ id: c.id, name: c.name, cents: c.cents, date: d < today ? today : d, sub: true, skip: c.id + "@" + d });
    });
    due = due.concat(expected(p, all, until));
    due.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
    var cents = function (list) { return list.reduce(function (s, d) { return s + d.cents; }, 0); };
    var monthsAll = C.monthsWithData(income, txns).filter(function (m) { return m < month; });
    var recent = monthsAll.slice(-3);
    var between = function (m, test) { return sumBetween(txns, m + "-01", addMonths(m, 1) + "-01", test); };
    var held = cents(due);

    // Pace: everyday spending per day, steadied by past months early on.
    var everyday = function (t) { return isEveryday(t, byId) && !subIds[t.id]; };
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
      series: all, subIds: subIds,
      days: days, due: due, held: held,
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
      if (held > 0) parts.push({ key: "held", kind: "bill", name: "Bills coming up", cents: held });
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
    var due = past ? [] : n.due.filter(function (x) { return x.date > n.today && x.date < period.end; });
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

  /* ---------- what keeps charging ---------- */
  // "COFFEE BAR #12" and "Coffee Bar" are one place.
  function placeKey(name) {
    if (/^asked ·/i.test(name || "")) return "";
    var key = String(name || "").toLowerCase().replace(/[^a-z& ]+/g, " ").replace(/\s+/g, " ").trim();
    return key.length < 3 ? "" : key;
  }
  // Banks send names like "Sqsp* Worksp". cleanName is for showing only: saved
  // entries, placeKey and category guesses all keep the bank's own text.
  var KNOWN = [
    [/^sqsp\W*worksp/i, "Squarespace Workspace"], [/^sqsp\b/i, "Squarespace"],
    [/^(help\.)?hbo ?max(\.com)?\b/i, "HBO Max"], [/^apple\.com\/bill\b/i, "Apple Services"],
    [/^(amzn mktp|amazon mktpl?|amzn\.com|amazon\.com\s*\*)/i, "Amazon"], [/^netflix(\.com)?$/i, "Netflix"],
    [/^disney ?plus$/i, "Disney+"], [/^openai\s*\*\s*chatgpt/i, "ChatGPT"],
    [/^gotinder\b/i, "Tinder"], [/^cash\.app\b/i, "Cash App"],
    [/^uber\s*\*\s*eats/i, "Uber Eats"], [/^uber\s*\*\s*one/i, "Uber One"], [/^uber\s*\*/i, "Uber"], [/^lyft\s*\*/i, "Lyft"],
  ];
  // Card processors that put their own tag in front of the store.
  var VIA = /^(sq|gosq|tst|pst|py|sp|fs|in|bt|eb|pp|ic|wpy|zsk|cke|paypal|google)\s*\*\s*/i;
  // "Billing.Example.com/Help" is Example. Some brands are only known by the
  // whole address.
  var SITE = "(?:[a-z0-9-]+\\.)*([a-z0-9-]+)\\.(?:com|net|org|co|io|ai|app|tv|gg|fm)";
  var IS_SITE = new RegExp("^" + SITE + "(?:/.*|\\s+[a-z]{2})?$", "i"), ENDS_SITE = new RegExp("^(.*[a-z]{3}.*?)[\\s,*-]+" + SITE + "(?:/\\S*)?$", "i");
  var WHOLE = /^(booking|hotels|cars|match|chess|care|monday|apartments|rent|stamps|vacations|weather|drugstore)$/i;
  function unSite(s) {
    var m = IS_SITE.exec(s);
    if (!m) return (m = ENDS_SITE.exec(s)) ? unSite(m[1].trim()) : s;
    if (m[1].replace(/[^a-z]/gi, "").length < 2) return s;
    return m[1].charAt(0).toUpperCase() + m[1].slice(1) + (WHOLE.test(m[1]) ? ".com" : "");
  }
  function cleanName(name) {
    var raw = String(name || "").trim(), i;
    for (i = 0; i < KNOWN.length; i++) if (KNOWN[i][0].test(raw)) return KNOWN[i][1];
    var s = raw.replace(VIA, "");
    for (i = 0; i < KNOWN.length; i++) if (KNOWN[i][0].test(s)) return KNOWN[i][1];
    s = s.replace(/^(www|help)\.(?=[^\s.]+\.)/i, "")
      .replace(/\s*\*\s*(?=[a-z]*\d)[a-z0-9]+$/i, "") // an order code
      .replace(/\s+\(?\d{3}\)?[-. ]\d{3}[-. ]?\d{4}\b.*$/, "") // a phone number
      .replace(/\s*\*\s*/g, " ")
      .replace(/\s*#\s*\d{3,}$|\s+\d{5,}$/, "") // a store number
      .replace(/[\s,]+(inc|llc|ltd|corp)\.?$/i, "")
      .replace(/\s+/g, " ").trim();
    s = unSite(s);
    for (i = 0; i < KNOWN.length; i++) if (KNOWN[i][0].test(s)) return KNOWN[i][1];
    return (s.match(/[a-z]/gi) || []).length < 2 ? raw : s;
  }
  // What to search Activity for: the name they share, else how they all start.
  function shared(list) {
    var clean = cleanName(list[0].merchant);
    if (clean.length > 2 && list.every(function (t) { return cleanName(t.merchant) === clean; })) return clean;
    var a = String(list[0].merchant || ""), i = a.length;
    list.forEach(function (t) {
      var b = String(t.merchant || "").toLowerCase(), j = 0;
      while (j < i && a[j].toLowerCase() === b[j]) j++;
      i = j;
    });
    var q = a.slice(0, i).trim();
    return q.length < 3 ? a : q;
  }
  // Services people hold more than one of without meaning to. `many` is how
  // many before it is worth a mention.
  var SERVICES = [
    { id: "video", many: 3, word: "streaming apps", re: /netflix|hulu|disney ?(plus|\+)|\bhbo|\bmax\.com|paramount ?(plus|\+)|peacock|apple ?tv|youtube ?(tv|premium)|prime ?video|crunchyroll|starz|showtime|\bsling\b|fubo/i },
    { id: "music", many: 2, word: "music apps", re: /spotify|apple ?music|\btidal\b|pandora|youtube ?music|amazon ?music|deezer|sirius/i },
    { id: "cloud", many: 2, word: "storage plans", re: /icloud|google ?one|dropbox|onedrive/i },
  ];
  function serviceOf(name) {
    for (var i = 0; i < SERVICES.length; i++) if (SERVICES[i].re.test(name || "")) return SERVICES[i];
    return null;
  }
  // The app never suggests spending less on needs, food shopping or health.
  var CARE = /pharm|drug ?store|\bcvs\b|walgreen|rite ?aid|clinic|medical|hospital|dental|dentist|doctor|health|therap|grocer|supermarket|\baldi\b|kroger|safeway|walmart|trader joe/i;
  // Meals, food shopping and fuel can land on the same day twice by chance, so
  // there only a known membership counts as a subscription.
  var MEMBER = /dash ?pass|uber ?one|instacart ?(plus|\+)|\bprime\b|member|subscri/i, FUEL = /\bfuel|\bgas\b|petrol|chevron|exxon|\bshell\b|\bmobil\b|\bbp\b/i;
  function byChance(cat, name) {
    return (!!cat && (cat.id === "dine" || cat.id === "gro")) || CARE.test(name || "") || FUEL.test(name || "");
  }
  function canTrim(cat, name) { return !!cat && kindOf(cat) === "spend" && !CARE.test(name || ""); }

  var near = function (a, b) { return Math.abs(a - b) <= Math.max(25, Math.max(a, b) * 0.02); };
  // the i-th charge after `iso`, on the same day of the month when there is one
  function step(iso, every, i) {
    var m = addMonths(iso.slice(0, 7), (every === "year" ? 12 : 1) * i), d = Math.min(+iso.slice(8, 10), C.daysInMonth(m));
    return m + "-" + (d < 10 ? "0" : "") + d;
  }
  // Charges from one place, on a monthly or yearly beat, for about the same
  // amount. A place can hold several (two apps billed by one store), so each
  // charge joins the run whose last amount is closest.
  function runs(list, every, slack, byId) {
    var out = [];
    list.forEach(function (t) {
      var best = null;
      out.forEach(function (r) {
        var last = r[r.length - 1], late = dayDiff(step(last.date, every, 1), t.date), k = t.amount / last.amount;
        // a winter power bill can be double the fall one
        var wide = kindOf(byId[t.categoryId]) === "bill";
        if (Math.abs(late) > slack || k < (wide ? 0.4 : 0.65) || k > (wide ? 2.5 : 1.5)) return;
        if (!best || Math.abs(last.amount - t.amount) < Math.abs(best[best.length - 1].amount - t.amount)) best = r;
      });
      if (best) best.push(t); else out.push([t]);
    });
    return out;
  }
  function series(p) {
    var byId = indexCats(p.categories), settings = p.settings || {}, today = p.today, places = {}, first = null, out = [];
    (p.txns || []).forEach(function (t) {
      if (!counts(t) || !(t.amount > 0) || t.date > today || String(t.id || "").indexOf("rec") === 0) return;
      if (first == null || t.date < first) first = t.date;
      if (kindOf(byId[t.categoryId]) === "stash") return;
      var key = placeKey(t.merchant);
      if (key) (places[key] || (places[key] = [])).push(t);
    });
    Object.keys(places).forEach(function (key) {
      var list = places[key].sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
      if (list.length < 2) return;
      var every = "month", rs = runs(list, "month", 4, byId).filter(function (r) { return r.length > 1; });
      if (!rs.length && list.length < 4) {
        every = "year";
        rs = runs(list, "year", 10, byId).filter(function (r) { return r.length === list.length; });
      }
      var used = {}, live = rs.filter(function (r) { return dayDiff(r[r.length - 1].date, today) < 40; });
      rs.forEach(function (r) { r.forEach(function (t) { used[t.id] = 1; }); });
      // Four or more monthly runs in one place is someone who shops there weekly.
      if (live.length > 3) return;
      rs.forEach(function (r) {
        var last = r[r.length - 1], cat = byId[last.categoryId], kind = kindOf(cat), service = serviceOf(last.merchant), len = r.length, moves = 0, at = 0;
        for (var i = 1; i < len; i++) if (!near(r[i].amount, r[i - 1].amount)) { moves++; at = i; }
        var amounts = r.map(function (t) { return t.amount; });
        // everything else bought there while this was running
        var rest = list.filter(function (t) { return !used[t.id] && t.date >= r[0].date; });
        var twin = rs.some(function (x) { return x !== r && near(x[x.length - 1].amount, last.amount) && x[x.length - 1].date >= r[0].date && x[0].date <= last.date; });
        var steady = moves <= Math.max(1, Math.floor(len / 6));
        if (every === "year") { if (moves) return; }
        else if (twin) return;
        else if (rest.length) {
          if (len < 3 || moves > (len > 3 ? 1 : 0) || rest.some(function (t) { return amounts.some(function (a) { return near(a, t.amount); }); })) return;
        } else if (len === 2) {
          var gap = dayDiff(r[0].date, r[1].date);
          // two $15 cinema trips are not a plan, two $15.49 charges are
          if (r[0].amount !== r[1].amount || gap < 27 || gap > 33 || (last.amount % 100 === 0 && !service && kind !== "bill")) return;
        } else if (kind !== "bill" && (!steady || (moves && len < 4 && !service))) return;
        // the same round price a few times at a place you visit is chance too
        if (kind !== "bill" && !service && moves && len < 5 && last.amount % 100 === 0) return;
        if (kind !== "bill" && !service && !MEMBER.test(last.merchant) && byChance(cat, last.merchant)) return;
        var tail = amounts.slice(-3), id = key + "@" + amounts[0], next = step(last.date, every, 1);
        var bill = (settings.commitments || []).filter(function (c) {
          var name = placeKey(c.name), off = Math.abs(+last.date.slice(8, 10) - (c.dueDay || 1));
          return (name && (key.indexOf(name) >= 0 || name.indexOf(key) >= 0)) || (near(c.amount, last.amount) && Math.min(off, 30 - off) <= 3);
        })[0];
        // power and water move with the weather, which is not a price rise
        var up = steady && moves && last.categoryId !== "util" && last.amount > amounts[at - 1] && dayDiff(r[at].date, today) <= 70 ? last.amount - amounts[at - 1] : 0;
        out.push({
          id: id, name: cleanName(last.merchant), q: shared(r), key: last.categoryId, kind: kind, every: every, service: service && service.id,
          group: kind === "bill" && !service ? "bill" : "sub", easy: !cat || canTrim(cat, last.merchant),
          cents: steady ? last.amount : Math.round(tail.reduce(function (a, b) { return a + b; }, 0) / tail.length), about: !steady,
          charges: r, first: r[0].date, last: last.date, next: next,
          up: up, was: up ? amounts[at - 1] : 0,
          fresh: every === "month" && dayDiff(r[0].date, today) <= 65 && dayDiff(first, r[0].date) >= 35,
          ended: dayDiff(next, today) > (every === "year" ? 15 : 6),
          off: !!(settings.repeatsOff || {})[id], bill: bill ? bill.id : null,
        });
      });
    });
    // one entry per id: the latest run wins when a service stopped and came back
    var seen = {};
    return out.sort(function (a, b) { return a.last < b.last ? 1 : -1; }).filter(function (c) {
      if (seen[c.id]) return false;
      return (seen[c.id] = 1);
    });
  }
  // Everything that repeats, in the three groups the Repeats screen shows.
  // `monthly` turns every group into one comparable number.
  function repeating(p, n) {
    var perMonth = function (c) { return c.every === "year" ? Math.round(c.cents / 12) : c.cents; };
    var live = n.series.filter(function (c) { return !c.ended && !c.off && !c.bill; });
    var ask = function (c) { var o = Object.assign({}, c); o.monthly = perMonth(c); if (o.next < n.today) o.next = n.today; return o; };
    var bills = ((p.settings || {}).commitments || []).filter(function (c) { return c.amount > 0; }).map(function (c) {
      var d = dues([c], n.today, addMonths(n.month, 2) + "-01")[0];
      return { id: c.id, name: cleanName(c.name), cents: c.amount, monthly: c.amount, every: "month", next: d && d.date, typed: true, group: "bill" };
    }).concat(live.filter(function (c) { return c.group === "bill"; }).map(ask));
    var subs = live.filter(function (c) { return c.group === "sub"; }).map(ask);
    var hab = habits(p, n).map(function (h) { return Object.assign({ group: "habit", monthly: h.cents }, h); });
    var big = function (a, b) { return b.monthly - a.monthly; }, sum = function (l) { return l.reduce(function (s, c) { return s + c.monthly; }, 0); };
    return {
      bills: bills.sort(big), subs: subs.sort(big), habits: hab,
      sums: { bills: sum(bills), subs: sum(subs), habits: sum(hab) }, monthly: sum(bills) + sum(subs) + sum(hab),
    };
  }

  /* ---------- ways to save ---------- */
  // How a weekly cap on one habit is going. The result waits three days after
  // the four weeks end so late bank charges are counted.
  function goalNow(p, n, place, g) {
    var hits = (p.txns || []).filter(function (t) {
      return counts(t) && t.amount > 0 && t.date >= g.start && t.date < g.end && t.date <= n.today && placeKey(t.merchant) === place;
    });
    var from = addDays(g.start, Math.floor(dayDiff(g.start, n.today) / 7) * 7);
    return {
      week: hits.filter(function (t) { return t.date >= from; }).length, over: n.today >= g.end,
      done: n.today >= addDays(g.end, 3),
      kept: Math.max(0, g.was - hits.reduce(function (s, t) { return s + t.amount; }, 0)),
    };
  }
  // Follow-ups on things the person already tried come first, then new ideas
  // by how much a month they are worth. Every one names a real charge.
  function tips(p, n) {
    var set = p.settings || {}, rep = repeating(p, n), out = [], ideas = [];
    var hidden = function (id) { return ((set.tipsOff || {})[id] || "") > n.today; };
    var latest = (p.txns || []).reduce(function (m, t) { return t.date <= n.today && String(t.id || "").indexOf("rec") !== 0 && t.date > m ? t.date : m; }, "");
    Object.keys(set.cancels || {}).forEach(function (id) {
      var c = set.cancels[id], s = n.series.filter(function (x) { return x.id === id; })[0];
      if (s && s.last > c.at) out.push({ type: "again", id: id, name: cleanName(c.name), cents: s.charges[s.charges.length - 1].amount, date: s.last, item: s });
      // Silence only means "cancelled" if other purchases kept arriving.
      else if (n.today > addDays(c.next, 6) && latest > c.next) out.push({ type: "stopped", id: id, name: cleanName(c.name), cents: c.cents, every: c.every });
    });
    Object.keys(set.habitCaps || {}).forEach(function (place) {
      var g = set.habitCaps[place], r = goalNow(p, n, place, g);
      if (r.done) out.push({ type: "result", id: place, name: cleanName(g.name), cents: Math.floor(r.kept / 100) * 100 });
    });
    rep.subs.concat(rep.bills).forEach(function (c) {
      var id = "up:" + c.id + ":" + c.cents;
      if (c.up >= 50 && !hidden(id) && !(set.cancels || {})[c.id])
        ideas.push({ type: "up", id: id, name: c.name, cents: c.up, every: c.every, was: c.was, now: c.cents, item: c, worth: c.every === "year" ? c.up / 12 : c.up });
    });
    SERVICES.forEach(function (v) {
      var same = rep.subs.filter(function (c) { return c.service === v.id && !(set.cancels || {})[c.id]; });
      if (same.length < v.many || hidden("same:" + v.id)) return;
      ideas.push({
        type: "same", id: "same:" + v.id, word: v.word, count: same.length, names: same.map(function (c) { return c.name; }),
        cents: same.reduce(function (s, c) { return s + c.monthly; }, 0), worth: same[same.length - 1].monthly,
      });
    });
    rep.habits.forEach(function (h) {
      var week = Math.round((h.times * 7) / 30), fewer = week >= 4 ? 2 : 1, save = Math.floor((fewer * h.each * 30) / 700) * 100;
      if (!h.easy || week < 2 || save < 500 || hidden(h.id) || (set.habitCaps || {})[h.place]) return;
      ideas.push({ type: "habit", id: h.id, name: h.name, fewer: fewer, week: week - fewer, cents: save, item: h, worth: save, was: Math.round((h.cents * 28) / 30) });
    });
    return out.concat(ideas.sort(function (a, b) { return b.worth - a.worth; }));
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
  // Same place, small amounts, three times or more in 30 days, biggest first.
  function habits(p, n) {
    var byId = indexCats(p.categories), from = addDays(n.today, -29), groups = {};
    var off = (p.settings || {}).repeatsOff || {};
    (p.txns || []).forEach(function (t) {
      if (t.date < from || t.date > n.today || !isEveryday(t, byId) || !(t.amount > 0) || t.amount > 2500) return;
      var key = placeKey(t.merchant);
      if (!key || n.subIds[t.id] || off["habit:" + key]) return;
      var g = groups[key] || (groups[key] = { id: "habit:" + key, place: key, name: cleanName(t.merchant), raw: t.merchant, key: t.categoryId, times: 0, cents: 0, charges: [] });
      g.times++; g.cents += t.amount; g.charges.push(t);
    });
    return Object.keys(groups).map(function (k) { return groups[k]; }).filter(function (g) { return g.times >= 3; })
      .map(function (g) {
        g.each = Math.round(g.cents / g.times); g.q = shared(g.charges);
        g.easy = canTrim(byId[g.key], g.raw);
        return g;
      })
      .sort(function (a, b) { return b.cents - a.cents; });
  }
  function repeats(p, n) { return habits(p, n)[0] || null; }
  // Days of normal spending the stash alone would pay for.
  function covers(saved, burn) {
    return burn > 0 ? Math.max(0, Math.floor(saved / (burn / 30))) : null;
  }
  // The stash over the last six months, walked back from today's total through
  // the entries that built it, so the line always ends at the number on screen.
  function stashLine(p) {
    var byId = indexCats(p.categories), from = addDays(p.today, -180), sums = {}, pts = [], v = p.savedTotal || 0;
    (p.txns || []).forEach(function (t) {
      if (t.isTransfer || t.old || t.date <= from || kindOf(byId[t.categoryId]) !== "stash") return;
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
    blocks: blocks, days: days, above: above, series: series, repeating: repeating, habits: habits, repeats: repeats, goalNow: goalNow, tips: tips, canTrim: canTrim, cleanName: cleanName,
    covers: covers, stashLine: stashLine, cap: cap, spentToday: spentToday,
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
