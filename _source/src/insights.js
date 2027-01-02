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
  var C = root.BudgetCore, CR = root.StashCredit;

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
  // The latest payday on or before `iso`: the day payNext() lands on itself.
  function lastPay(pay, iso) {
    if (!pay.payDate) return null;
    for (var i = 0, d = iso; i < 37; i++, d = addDays(d, -1))
      if (C.payNext(pay, d) === d) return d;
    return null;
  }
  function lastPayday(anchor, schedule, iso) { return lastPay({ payDate: anchor, schedule: schedule }, iso); }
  // A check that landed up to four days ahead of its date has already arrived,
  // so the wait is for the one after it. Null when nothing came early.
  function earlyPay(pay, today) {
    if (!pay.paid || pay.paid > today) return null;
    var d = C.payNext(Object.assign({}, pay, { more: null }), today);
    var gap = d ? dayDiff(pay.paid, d) : 9;
    return gap >= 0 && gap <= (pay.schedule === "weekly" ? 2 : 4) ? { start: pay.paid, end: C.payNext(pay, addDays(d, 1)) } : null;
  }
  // The period `today` sits in: payday to payday when one is set, else the month.
  function periodAt(settings, today, cycle) {
    var pay = settings.paycheck || {};
    if (cycle && pay.payDate) {
      var early = earlyPay(pay, today);
      if (early) return { mode: "cycle", start: early.start, end: early.end };
      var start = lastPay(pay, today);
      var end = C.payNext(pay, addDays(today, 1));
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
        date: at < today ? today : at, late: at < today, was: at, guess: true, skip: id + "@" + at,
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

  // Everything known to be on its way before `until`, in date order: typed
  // bills, subscriptions and bills the past months say to expect.
  function upcoming(p, all, until) {
    var today = p.today, settings = p.settings || {}, due = dues(settings.commitments, today, until);
    all.forEach(function (c) {
      if (c.kind === "bill" || c.off || c.bill || c.ended) return;
      for (var i = 1, d = c.next; d < until; d = step(c.last, c.every, ++i))
        if (!skipped(settings, c.id, d)) due.push({ id: c.id, name: c.name, cents: c.cents, date: d < today ? today : d, sub: true, skip: c.id + "@" + d });
    });
    // The next payment on a connected card, unless it was typed in as a bill.
    if (CR && p.cards && p.cards.length && p.availableNow != null) CR.payments(p, until).forEach(function (x) {
      var id = "card:" + x.card, name = cleanName(x.card) || x.card, key = placeKey(x.card);
      var mine = (settings.commitments || []).some(function (c) {
        var n = placeKey(c.name), off = Math.abs((c.dueDay || 1) - +x.was.slice(8, 10));
        return (n && key && (key.indexOf(n) >= 0 || n.indexOf(key) >= 0)) || (Math.min(off, 30 - off) <= 5 && Math.abs(c.amount - x.cents) <= Math.max(500, x.cents * 0.2));
      });
      if (!mine && !skipped(settings, id, x.was)) due.push({ id: id, name: name + " payment", cents: x.cents, date: x.date, late: x.was < today, was: x.was, guess: true, skip: id + "@" + x.was, card: x.card });
    });
    return due.concat(expected(p, all, until)).sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
  }

  /* ---------- replaying the past ---------- */
  // How much a stretch of `len` days has really cost, read from every stretch
  // of that length in the last twelve weeks. Fixed bills and known
  // subscriptions are left out because now() holds those by name.
  //   basics: usual food, gas and other everyday needs for the days ahead.
  //   sums:   what each past stretch cost, smallest first.
  // Null until there are eight weeks to look at.
  var BACK = 84, ENOUGH = 56, QUIET = 10;
  // Medicine and care often land in General, so the name decides for those.
  var HEALTH = /pharm|drug ?store|\bcvs\b|walgreen|rite ?aid|clinic|medical|hospital|dental|dentist|doctor|therap/i;
  function replay(p, everyday, byId, len) {
    var today = p.today, first = null, seen = {}, dark = {}, real = function (t) { return String(t.id || "").indexOf("rec") !== 0 && t.date < today; };
    (p.txns || []).concat(p.income || []).forEach(function (t) {
      if (!real(t)) return;
      seen[t.date] = 1;
      // History starts with everyday spending. Rent and pay alone say nothing.
      if (t.categoryId !== undefined && everyday(t) && (first == null || t.date < first)) first = t.date;
    });
    if (first == null || len < 1) return null;
    var from = addDays(today, -BACK); if (first > from) from = first;
    var total = dayDiff(from, today), i, d, lit = 0;
    if (total < ENOUGH) return null;
    // A long silence is a bank that was not syncing and not a cheap week.
    for (i = 0; i < total;) {
      for (d = i; d < total && !seen[addDays(from, d)];) d++;
      if (d - i >= QUIET) for (; i < d; i++) dark[i] = 1;
      else lit += d - i + (d < total ? 1 : 0);
      i = d + 1;
    }
    if (lit < ENOUGH) return null;
    var wants = [], needs = {}, at = {};
    for (i = 0; i < total; i++) { wants.push(0); at[addDays(from, i)] = i; }
    (p.txns || []).forEach(function (t) {
      if (!everyday(t)) return;
      var k = kindOf(byId[t.categoryId]) === "need" ? t.categoryId : HEALTH.test(t.merchant || "") ? "_care" : null, need = k != null;
      if (at[t.date] == null) return;
      if (!need) { wants[at[t.date]] += t.amount; return; }
      if (!needs[k]) needs[k] = wants.map(function () { return 0; });
      needs[k][at[t.date]] += t.amount;
    });
    // Usual per day for each need: the middle one of the four-week blocks, so
    // one car repair is not mistaken for every month.
    var parts = [];
    Object.keys(needs).forEach(function (k) {
      var blocks = [];
      for (var e = total; e >= 28; e -= 28) {
        var sum = 0, days = 0;
        for (var j = e - 28; j < e; j++) if (!dark[j]) { sum += needs[k][j]; days++; }
        if (days >= 14) blocks.push(sum / days);
      }
      blocks.sort(function (a, b) { return a - b; });
      var rate = blocks.length ? Math.max(0, blocks[Math.floor((blocks.length - 1) / 2)]) : 0;
      parts.push({ key: k, name: k === "_care" ? "Health" : byId[k].name, cents: Math.round(rate * len) });
    });
    parts.sort(function (a, b) { return b.cents - a.cents; });
    var rows = [];
    for (i = 0; i + len <= total; i++) {
      var row = { want: 0, need: {}, sum: 0 }, ok = true;
      for (d = i; d < i + len; d++) { if (dark[d]) { ok = false; break; } row.want += wants[d]; }
      if (!ok) continue;
      row.sum = row.want;
      parts.forEach(function (c) {
        var n = 0;
        for (var j = i; j < i + len; j++) n += needs[c.key][j];
        row.need[c.key] = n;
        row.sum += n;
      });
      rows.push(row);
    }
    if (rows.length < 14) return null;
    var sums = rows.map(function (x) { return x.sum; }).sort(function (a, b) { return a - b; });
    return {
      parts: parts.filter(function (c) { return c.cents >= 100; }), rows: rows, sums: sums,
      basics: parts.reduce(function (s, c) { return s + (c.cents >= 100 ? c.cents : 0); }, 0),
    };
  }
  // The amount that was enough in this share of past stretches.
  function enough(sums, share) { return sums[Math.max(0, Math.ceil(sums.length * share) - 1)]; }
  // Share of past stretches this money would have covered. Money for a need
  // counts toward the usual spend on that need first.
  function odds(re, pot, cents, key) {
    var hit = 0;
    re.rows.forEach(function (x) {
      var usual = key ? Math.max(0, x.need[key] || 0) : 0;
      if (x.sum - usual + Math.max(usual, cents || 0) <= pot) hit++;
    });
    return hit / re.rows.length;
  }
  // The leanest of the last six full months. Null with fewer than three.
  function lowMonth(p, months) {
    var firstDay = null;
    (p.income || []).concat(p.txns || []).forEach(function (t) {
      if (String(t.id || "").indexOf("rec") !== 0 && (firstDay == null || t.date < firstDay)) firstDay = t.date;
    });
    var full = months.filter(function (m) { return firstDay && firstDay <= m + "-04"; }).slice(-6);
    if (full.length < 3) return null;
    return Math.min.apply(null, full.map(function (m) { return C.monthIncome(p.income || [], m); }));
  }

  // What bills and subscriptions take in a usual month.
  function fixedMonth(p, byId, subIds, months) {
    if (!months.length) return 0;
    return months.reduce(function (s, m) {
      return s + sumBetween(p.txns || [], m + "-01", addMonths(m, 1) + "-01", function (t) {
        return counts(t) && (kindOf(byId[t.categoryId]) === "bill" || subIds[t.id]);
      });
    }, 0) / months.length;
  }

  // What the checks landing on this day add up to.
  function landing(pay, day) {
    if (!pay.more) return pay.amount || 0;
    return [Object.assign({}, pay, { more: null })].concat(pay.more).reduce(function (s, x) { return C.payNext(x, day) === day ? s + (x.amount || 0) : s; }, 0);
  }

  // Bills after payday come out of later checks. When those checks will not
  // cover them, the gap has to be kept from this one: rent on the 1st with half
  // of it due from each check. Walks 30 days past payday at the usual daily
  // spend and returns the deepest gap as one row, named after the biggest bill.
  function setAside(p, all, payEnd, nextMonth, rate, onCards) {
    var pay = (p.settings || {}).paycheck || {}, known = landing(pay, payEnd) > 0;
    // Without a check amount the rest of the month is all there is to go on.
    var end = known ? addDays(payEnd, 30) : nextMonth, bal = 0, low = 0, big = null, best = null;
    if (end <= payEnd) return null;
    var list = upcoming(p, all, end).filter(function (x) { return x.date >= payEnd; });
    for (var d = payEnd; d < end; d = addDays(d, 1)) {
      if (known && C.payNext(pay, d) === d) bal += landing(pay, d);
      list.forEach(function (x) {
        if (x.date !== d) return;
        bal -= Math.max(0, x.cents - (x.card ? onCards[x.card] || 0 : 0));
        if (!big || x.cents > big.cents) big = x;
      });
      if (big && bal < low) { low = bal; best = big; }
      if (known) bal -= rate;
    }
    return best ? Object.assign({}, best, { cents: Math.round(-low), of: best.cents, later: true }) : null;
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
    var pay = settings.paycheck || {};
    var freelance = (settings.incomeMode || "paycheck") === "freelance";
    var early = freelance ? null : earlyPay(pay, today);
    var nextPay = freelance ? null : early ? early.end : C.payNext(pay, today);
    var payEnd = nextPay === today ? C.payNext(pay, addDays(today, 1)) : nextPay;
    var horizon = bank == null ? "month" : payEnd ? "pay" : "free";
    var toPay = payEnd ? dayDiff(today, payEnd) : null;
    var days = horizon === "pay" ? toPay : dim - dayNum + 1; // counting today
    var paceDays = horizon === "pay" ? toPay : dim - dayNum;

    // Bills: dated ones due before payday, plus the rent, utilities and other
    // bills recent months say are still coming. Without a payday it is the
    // rest of the month. Bills after payday are left to setAside below. Holding
    // all of them made this jump on the 1st.
    var until = horizon === "pay" ? payEnd : nextMonth;
    // Subscriptions with a known next charge are held like a bill, and leave the
    // daily pace so the same charge is never counted twice.
    var all = series(p), subIds = {}, due = upcoming(p, all, until);
    all.forEach(function (c) {
      if (c.kind !== "bill" && !c.off && !c.bill && !c.ended) c.charges.forEach(function (t) { subIds[t.id] = 1; });
    });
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

    var period = periodAt(settings, today, horizon === "pay");
    // Card purchases from this pay cycle still have to be paid from the bank.
    // Without a bank the month's own sum already has them.
    var paying = {}, onCards = { cents: 0, by: {} };
    due.forEach(function (d) { if (d.card) paying[d.card] = (paying[d.card] || 0) + d.cents; });
    if (CR && horizon !== "month" && p.cards && p.cards.length) onCards = CR.fresh(p, period.start, paying);
    var ahead = CR && horizon === "pay" ? CR.advance({ txns: txns, income: income, today: today, check: landing(pay, nextPay) }) : null;
    var check = landing(pay, nextPay);
    var base = horizon === "month" ? net : bank - floor - onCards.cents;
    // `pot` is what is left for every day until the horizon. With enough
    // history the usual basics come out of it before anything is called free,
    // and the forecast is a replay of past stretches. Without it the daily
    // pace is used, as before.
    var pot = base - held, re = replay(p, everyday, byId, days);
    var later = horizon === "pay" ? setAside(p, all, payEnd, nextMonth, re ? enough(re.sums, 0.5) / days : pace || 0, onCards.by) : null;
    if (later) {
      // It only takes what is left over, so a later bill never says "short by".
      later.cents = Math.min(later.cents, Math.max(0, pot - (re ? re.basics : 0)));
      if (later.cents >= 100) { due.push(later); held += later.cents; pot -= later.cents; }
    }
    var basics = re ? Math.min(re.basics, Math.max(0, pot)) : 0, basicsShort = re ? re.basics - basics : 0;
    if (pot < 0) basicsShort = 0;
    var free = pot - basics, end, lasts, spare;
    if (re) {
      var typicalRun = enough(re.sums, 0.5), perDayRun = Math.max(typicalRun, re.basics) / days;
      pace = Math.max(0, typicalRun / days);
      end = pot - typicalRun;
      lasts = pot <= 0 ? 0 : perDayRun > 0 ? pot / perDayRun : Infinity;
      spare = Math.max(0, Math.min(free, pot - enough(re.sums, 0.8)));
    } else {
      end = pace == null ? free : Math.round(free - pace * paceDays);
      lasts = pace > 0 ? Math.max(0, free) / pace : free > 0 ? Infinity : 0;
      spare = Math.max(0, pace == null ? free * 0.25 : end * 0.75);
    }
    var makesIt = free >= 0 && end >= 0 && !basicsShort;
    // Uneven pay: would the leanest recent month still cover the stretch after
    // this one? If not, `slow` is the gap a want should leave alone.
    var uneven = freelance || settings.incomeMode === "hourly", low = re && uneven ? lowMonth(p, monthsAll) : null, slow = 0;
    if (low != null && horizon !== "month") {
      var next = Math.min(30, dayDiff(period.start, period.end));
      slow = Math.max(0, Math.round((fixedMonth(p, byId, subIds, recent) + re.basics / days * 30 - low) * next / 30));
    }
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
      nextPay: nextPay, payEnd: payEnd, payAmount: ahead ? Math.max(0, check - ahead.cents) : check, advance: ahead,
      onCards: onCards.cents, cardParts: onCards.by, owed: CR ? CR.owed(p.cards) : null, cards: p.cards || [],
      series: all, subIds: subIds,
      days: days, due: due, held: held,
      free: free, perDay: days > 0 ? Math.floor(Math.max(0, free) / days) : 0,
      pot: pot, basics: basics, basicsShort: basicsShort, basicsParts: re ? re.parts : [], replay: re,
      odds: re ? odds(re, pot, 0) : null, slow: slow, low: low,
      holdDay: days > 0 ? Math.floor(Math.max(0, pot) / days) : 0,
      pace: pace, end: end, lasts: lasts, makesIt: makesIt,
      runsOut: makesIt ? null : addDays(today, Math.min(Math.floor(lasts), Math.max(0, days - 1))),
      safe: safe, empty: bank == null && monthIn === 0 && monthOut === 0,
      period: period,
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

  /* ---------- stash or spend ---------- */
  // The answer when there is history to replay. A want needs money that lasted
  // in 8 of 10 past stretches for a yes and 5 of 10 for a maybe. A need is
  // never refused for the odds. Hard limits come first and never bend.
  var YES = 0.8, MAYBE = 0.5;
  function decide(n, cents, kind, key) { // kind: want | need | emergency
    var re = n.replay, x = n.engine.ctx, out = { after: n.free - cents, odds: null };
    var plan = 0;
    if (kind !== "want" && key) re.parts.forEach(function (c) { if (c.key === key) plan = Math.min(c.cents, n.basics, cents); });
    out.after = n.free - (cents - plan);
    out.left = n.pot - cents;
    out.odds = odds(re, n.pot, cents, plan ? key : null);
    var say = function (v, why) { out.verdict = v; out.reason = why; return out; };
    var want = kind === "want", low = n.bank != null && n.bank - cents < n.floor;
    if (kind === "emergency" && x.cushion != null && (low || out.after < 0 || out.odds < MAYBE)) {
      if (cents > x.cushion) return say("RED", "cushion");
      out.netAfter = x.cushion - cents;
      return say("AMBER", "net");
    }
    if (low) return say("RED", "bank");
    if (out.left < 0) return say(want ? "RED" : "AMBER", n.pot < 0 ? "already" : "bills");
    if (want && out.after < 0) return say("RED", "basics");
    if (out.odds < MAYBE) return say(want ? "RED" : "AMBER", n.odds < MAYBE ? "already" : "odds");
    if (want && x.cushion != null && x.burn > 0 && x.targetRunway > 0 &&
        x.cushion / x.burn >= x.targetRunway && (x.cushion - cents) / x.burn < x.targetRunway) return say("AMBER", "dent");
    if (out.odds < YES) return say(want ? "AMBER" : "GREEN", want ? "odds" : "heads");
    if (want && n.slow > 0 && n.free >= n.slow && out.after < n.slow) return say("AMBER", "slow");
    return say("GREEN", "ok");
  }
  // The most that still gets a plain yes. Every check only tightens as cents grow.
  function mostYes(n, kind, key) {
    var yes = function (a) { var d = decide(n, a, kind, key); return d.verdict === "GREEN" && d.reason === "ok"; };
    var lo = 0, hi = Math.max(0, n.pot);
    if (hi < 1 || !yes(1)) return 0;
    while (lo < hi) { var mid = Math.ceil((lo + hi) / 2); if (yes(mid)) lo = mid; else hi = mid - 1; }
    return lo;
  }

  /* ---------- a plan that fits ---------- */
  // What this person could set, worked out from the same past stretches. These
  // are only suggestions and nothing changes until one is accepted.
  //   floor: the gap between a normal pay cycle and a rough one (9 in 10).
  //          `step` is how much of it fits now and still lasts 8 times in 10.
  //   save:  half of what the leanest recent month leaves after bills and a
  //          rough month, per payday. Taking all of it ran tight budgets dry.
  //          Null when income is unknown. `each` is 0 when nothing is spare.
  //   steps: the safety net: a month of basics, a full month, then as many as
  //          settings.targetRunway asks for. `met` of them are saved and `goal`
  //          is the next one, so it moves up by itself.
  var CHECKS = { weekly: 4, biweekly: 2, semimonthly: 2, monthly: 1 }; // in the leanest month
  function plan(p, n) {
    if (!n.replay || n.bank == null) return null;
    var settings = p.settings || {}, byId = indexCats(p.categories), cycle = n.period.mode === "cycle";
    var pay = settings.paycheck || {};
    var everyday = function (t) { return isEveryday(t, byId) && !n.subIds[t.id]; };
    var run = replay(p, everyday, byId, Math.min(28, dayDiff(n.period.start, n.period.end))), month = replay(p, everyday, byId, 28);
    if (!run || !month) return null;
    var up = function (c, to) { return Math.ceil(c / to) * to; }, down = function (c, to) { return Math.floor(c / to) * to; };

    var have = settings.balanceFloor || 0;
    var target = Math.max(2500, up(enough(run.sums, 0.9) - enough(run.sums, 0.5), 2500));
    var step = Math.min(Math.max(0, target - have), down(n.safe, 2500));
    var floor = { target: target, have: have, to: have + step, step: step, covered: have >= target, freeAfter: n.free - step };

    var months = C.monthsWithData(p.income || [], p.txns || []).filter(function (m) { return m < n.month; });
    var low = lowMonth(p, months), checks = cycle ? [pay].concat(pay.more || []).reduce(function (s, x) { return s + (CHECKS[x.schedule] || 2); }, 0) : 1, save = null;
    var typed = (settings.commitments || []).reduce(function (s, c) { return s + (c.amount || 0); }, 0);
    var bills = Math.max(typed, fixedMonth(p, byId, n.subIds, months.slice(-3)));
    if (low > 0) {
      var spare = low - bills - enough(month.sums, 0.8) * 30 / 28;
      var each = Math.max(0, down(Math.min(spare / 2, low * 0.2) / checks, 500));
      save = { each: each, month: each * checks };
    }

    var basics = month.basics * 30 / 28, all = bills + enough(month.sums, 0.5) * 30 / 28;
    // The safety net grows in steps. Invested money does not count toward it.
    var saved = p.savedReady != null ? p.savedReady : p.savedTotal || 0, T = settings.targetRunway > 0 ? settings.targetRunway : 3, steps = [], met = 0;
    [[basics, 0], [all, 1], [all * T, T]].forEach(function (g) {
      var cents = up(g[0], g[0] >= 100000 ? 10000 : 5000), prev = steps[steps.length - 1];
      if (cents >= 5000 && !(prev && cents <= prev.cents)) steps.push({ cents: cents, months: g[1] });
    });
    while (met < steps.length && saved >= steps[met].cents) met++;
    return { floor: floor, save: save, steps: steps, met: met, goal: steps[met] || null, saved: saved, unit: cycle ? "payday" : "month", checks: checks };
  }
  // The month a goal is reached at this much a month. Null past five years.
  function reach(today, goal, saved, perMonth) {
    if (!(perMonth > 0) || !(goal > 0)) return null;
    var m = Math.max(0, Math.ceil((goal - (saved || 0)) / perMonth));
    return m > 60 ? null : addMonths(today.slice(0, 7), m);
  }
  // The savings reminder for this pay cycle: what was planned or what fits.
  function planDue(settings, n) {
    var s = (settings || {}).savePlan;
    if (!s || !(s.cents > 0) || n.bank == null || n.period.start < s.from || (s.done && dayDiff(s.done, n.period.start) <= 4)) return null;
    var cents = Math.min(s.cents, n.safe);
    return cents >= 500 ? { cents: cents, less: cents < s.cents } : null;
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
      // money that was stashed was kept, so it never makes a month go over
      short = Math.max(0, -left - cats.reduce(function (s, c) { return c.kind === "stash" ? s + c.cents : s; }, 0));
    } else {
      // Only real money gets a tile: when free is negative the bank itself
      // is split between the bills and the floor, and the gap is reported.
      var have = n.horizon === "month" ? Math.max(0, n.net) : Math.max(0, n.bank);
      if (n.free > 0) parts.push({ key: "free", kind: "free", name: "Free to spend", cents: n.free });
      var held = Math.min(n.held, have);
      if (held > 0) parts.push({ key: "held", kind: "bill", name: "Bills coming up", cents: held });
      if (n.basics > 0) parts.push({ key: "basics", kind: "need", name: "Basics to come", cents: n.basics });
      var floor = n.horizon === "month" ? 0 : Math.min(n.floor, have - held - n.basics);
      if (floor > 0) parts.push({ key: "floor", kind: "floor", name: "Your floor", cents: floor });
      short = Math.max(0, -n.free);
    }
    parts = parts.concat(cats);
    return {
      period: period, past: !!past, parts: parts, spent: spent, short: short,
      total: parts.reduce(function (s, c) { return s + c.cents; }, 0),
    };
  }
  // What is inside one part: its stores, bills or basics, biggest first, with
  // every purchase in `list`. The rows add up to the part. Rows past `max` are
  // joined into one. A part that is a single amount (free, floor) has none.
  function leaves(p, n, m, part, max) {
    var rows = [], key = part.key, by = {};
    if (key === "held") {
      rows = n.due.map(function (d) { return { name: d.name, cents: d.cents, list: [{ cents: d.cents, date: d.date }] }; });
      // bills the bank cannot cover yet
      if (n.held > part.cents) rows.push({ name: "Still short", cents: part.cents - n.held, list: [], gap: true });
    } else if (key === "basics") {
      if (!n.basicsShort) rows = n.basicsParts.map(function (c) { return { name: c.name, cents: c.cents, list: [{ cents: c.cents }] }; });
    } else if (key !== "free" && key !== "floor") {
      var byId = indexCats(p.categories), stop = m.past ? m.period.end : addDays(n.today, 1);
      if (stop > m.period.end) stop = m.period.end;
      (p.txns || []).forEach(function (t) {
        if (!counts(t) || t.date < m.period.start || t.date >= stop) return;
        var k = kindOf(byId[t.categoryId]) === "stash" ? "_stash" : t.categoryId && byId[t.categoryId] ? t.categoryId : "_un";
        if (k !== key) return;
        var name = cleanName(t.merchant) || part.name, id = name.toLowerCase();
        if (!by[id]) rows.push(by[id] = { name: name, cents: 0, list: [] });
        by[id].cents += t.amount;
        by[id].list.push({ cents: t.amount, date: t.date });
      });
    }
    rows.sort(function (a, b) { return b.cents - a.cents; });
    if (rows.length > max) {
      var rest = rows.splice(max - 1);
      rows.push({ name: rest.length + " more", more: true, cents: rest.reduce(function (s, r) { return s + r.cents; }, 0), list: [].concat.apply([], rest.map(function (r) { return r.list; })) });
    }
    return rows;
  }
  // What a month kept: everything that came in and was not spent. Stashed money
  // counts as kept. stashed is the part of it that was put away.
  function kept(p, month) {
    var byId = indexCats(p.categories), inn = C.monthIncome(p.income || [], month), stashed = 0;
    (p.txns || []).forEach(function (t) { if (counts(t) && t.date.slice(0, 7) === month && kindOf(byId[t.categoryId]) === "stash") stashed += t.amount; });
    var spent = C.monthSpend(p.txns || [], month) - stashed;
    return { in: inn, spent: spent, stashed: stashed, kept: inn - spent };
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
  // Some banks leave raw data after the name, like Tinder {"Shopper Statement".
  var DATA = /\s*(?:[{[]\s*)+(?:\\?["'“”]|&quot;|\w+\s*:|$)[\s\S]*$/;
  function noData(s) { s = String(s || ""); return s.replace(DATA, "") || s; }
  // "COFFEE BAR #12" and "Coffee Bar" are one place.
  function placeKey(name) {
    if (/^asked ·/i.test(name || "")) return "";
    var key = noData(name).toLowerCase().replace(/[^a-z& ]+/g, " ").replace(/\s+/g, " ").trim();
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
    var raw = noData(name).trim(), i;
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
    var said = (p.settings || {}).savedNow, byId = indexCats(p.categories), from = addDays(p.today, -180), sums = {}, pts = [], v = p.savedTotal || 0;
    (p.txns || []).forEach(function (t) {
      if (t.isTransfer || t.old || t.date <= from || kindOf(byId[t.categoryId]) !== "stash") return;
      var d = t.date > p.today ? p.today : t.date; // later ones are already in the total
      sums[d] = (sums[d] || 0) + t.amount;
    });
    // Before the day they gave us the amount, the entries can't explain it.
    var days = Object.keys(sums).filter(function (d) { return !said || d > said.asOf; }).sort();
    // A synced savings balance moves for reasons the entries can't show.
    if (days.length < 2 || (p.settings || {}).savingsAnchor) return [];
    if (days[days.length - 1] !== p.today) pts.push({ d: p.today, v: v });
    for (var i = days.length - 1; i >= 0; i--) { pts.push({ d: days[i], v: Math.max(0, v) }); v -= sums[days[i]]; }
    pts.push({ d: addDays(days[0], -1), v: Math.max(0, v) });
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
    upcoming: upcoming, landing: landing, isEveryday: isEveryday, counts: counts, placeKey: placeKey,
    addDays: addDays, dayDiff: dayDiff, addMonths: addMonths, kindOf: kindOf, lastPayday: lastPayday,
    periodAt: periodAt, earlier: earlier, dues: dues, now: now, decide: decide, mostYes: mostYes, plan: plan, planDue: planDue, reach: reach, byCategory: byCategory, map: map, leaves: leaves, kept: kept,
    blocks: blocks, days: days, above: above, series: series, repeating: repeating, habits: habits, repeats: repeats, goalNow: goalNow, tips: tips, canTrim: canTrim, cleanName: cleanName,
    covers: covers, stashLine: stashLine, cap: cap, spentToday: spentToday,
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
