/* =====================================================================
   WATCH: the things worth telling someone before they go looking.
     low(p, n)      a bill or a day that would take the bank under the floor
     late(n)        an expected bill that has not come out
     high(p, n)     a bill that came in well above its usual
     refunds(p)     returns the person asked us to track
     recap(p, n)    last week next to a usual week
   p is the app's `src` and n is BudgetInsights.now(p). Nothing is stored here.
   ===================================================================== */
(function (root) {
  "use strict";
  var make = function (I, C) {
    var middle = function (list) { var a = list.slice().sort(function (x, y) { return x - y; }); return a[(a.length - 1) >> 1]; };

    // The share of everyday spending that leaves the bank the same day. What
    // goes on a card leaves later, with the card payment.
    function cash(p, n) {
      if (!n.cards.length) return 1;
      var byId = {}, all = 0, card = 0, from = I.addDays(n.today, -84);
      (p.categories || []).forEach(function (c) { byId[c.id] = c; });
      (p.txns || []).forEach(function (t) {
        if (t.date < from || t.date >= n.today || !I.isEveryday(t, byId)) return;
        all += t.amount;
        if (t.onCard) card += t.amount;
      });
      return all > 0 ? Math.max(0, Math.min(1, 1 - card / all)) : 1;
    }

    // Walk the days ahead: checks land, bills go out and a usual day is spent.
    // With a known check this looks past payday, which Home's number does not.
    function low(p, n) {
      if (n.bank == null || n.horizon === "month") return null;
      var pay = (p.settings || {}).paycheck || {}, known = n.horizon === "pay" && I.landing(pay, n.nextPay) > 0;
      var end = I.addDays(n.today, known ? 32 : 10), due = I.upcoming(p, n.series, end), rate = (n.pace || 0) * cash(p, n), bal = n.bank, spent = 0, early = n.advance ? n.advance.cents : 0;
      for (var d = n.today, i = 0; d < end; d = I.addDays(d, 1), i++) {
        if (known && d >= n.nextPay && C.payNext(pay, d) === d && !(d === n.today && pay.paid === d)) { bal += I.landing(pay, d) - early; early = 0; }
        var bills = due.filter(function (x) { return x.date === d; }).sort(function (a, b) { return b.cents - a.cents; });
        bills.forEach(function (x) { bal -= x.cents; });
        if (bal < n.floor - 500) {
          // running out on everyday spending before payday is Home's "Lasts to"
          if (!bills.length && (!known || d < n.payEnd)) return null;
          var short = n.floor - bal, day = i > 0 ? Math.floor((spent - short) / i / 100) * 100 : 0;
          return {
            id: "low:" + (bills.length ? bills[0].id : "") + "@" + d, date: d, name: bills.length ? bills[0].name : null, bill: bills.length ? bills[0].cents : 0,
            short: short, broke: bal < 0, floor: n.floor, days: i,
            // spending this much a day avoids it, when that is a fair ask
            perDay: day >= rate * 0.5 && day >= 500 ? day : 0,
          };
        }
        bal -= rate; spent += rate;
      }
      return null;
    }

    function late(n) {
      return n.due.filter(function (d) { return d.late && d.skip && I.dayDiff(d.was, n.today) >= 4; })[0] || null;
    }

    // Needs three earlier months at one bill a month to know what usual is.
    function high(p, n) {
      var byId = {}, groups = {}, best = null, up = {};
      (p.categories || []).forEach(function (c) { byId[c.id] = c; });
      n.series.forEach(function (c) { if (c.up) c.charges.forEach(function (t) { up[t.id] = 1; }); });
      (p.txns || []).forEach(function (t) {
        if (!I.counts(t) || !(t.amount > 0) || t.date > n.today || String(t.id || "").indexOf("rec") === 0 || I.kindOf(byId[t.categoryId]) !== "bill") return;
        var k = I.placeKey(t.merchant);
        if (k) (groups[k] = groups[k] || []).push(t);
      });
      Object.keys(groups).forEach(function (k) {
        var list = groups[k].sort(function (a, b) { return a.date < b.date ? -1 : 1; }), last = list[list.length - 1], was = list.slice(0, -1).slice(-6), months = {};
        if (was.length < 3 || up[last.id] || I.dayDiff(last.date, n.today) > 10) return;
        list.slice(-7).forEach(function (t) { months[t.date.slice(0, 7)] = 1; });
        if (Object.keys(months).length < Math.min(7, list.length) - 1) return;
        var usual = middle(was.map(function (t) { return t.amount; })), more = last.amount - usual;
        if (more >= 2500 && more > usual * 0.3 && (!best || more > best.more))
          best = { id: "high:" + last.id, name: I.cleanName(last.merchant), cents: last.amount, usual: usual, more: more, key: last.categoryId, q: last.merchant, first: was[0].date };
      });
      return best;
    }

    // settings.refunds = { entryId: { name, place, cents, at, on, ask } }
    function samePlace(a, b) {
      if (!a || !b) return false;
      var x = a.split(" ")[0], y = b.split(" ")[0];
      return a === b || (x.length >= 4 && x === y) || (Math.min(a.length, b.length) >= 4 && (a.indexOf(b) >= 0 || b.indexOf(a) >= 0));
    }
    function refunds(p) {
      var R = (p.settings || {}).refunds || {}, used = {}, back = [];
      (p.txns || []).forEach(function (t) { if (t.amount < 0 && !t.back) back.push({ id: t.id, date: t.date, cents: -t.amount, place: I.placeKey(t.merchant) }); });
      (p.income || []).forEach(function (e) { if (e.amount > 0 && !e.isTransfer) back.push({ id: e.id, date: e.date, cents: e.amount, place: I.placeKey(e.source) }); });
      return Object.keys(R).sort(function (a, b) { return R[a].at < R[b].at ? -1 : 1; }).map(function (id) {
        var r = R[id], got = null;
        back.forEach(function (b) {
          if (used[b.id] || b.date < r.at || b.cents > r.cents * 1.02 + 100 || b.cents < r.cents * 0.1 || !samePlace(b.place, r.place)) return;
          if (!got || Math.abs(b.cents - r.cents) < Math.abs(got.cents - r.cents)) got = b;
        });
        if (got) used[got.id] = 1;
        return { id: id, name: r.name, cents: r.cents, on: r.on, days: I.dayDiff(r.on, p.today), got: got && { cents: got.cents, date: got.date }, ask: !got && p.today >= r.ask };
      });
    }

    // Monday to Sunday, shown Monday to Wednesday. Bills are left out because
    // a rent week is not a spending week.
    function recap(p, n) {
      var dow = new Date(n.today + "T12:00").getDay();
      if (n.empty || dow < 1 || dow > 3) return null;
      var start = I.addDays(n.today, -dow - 6), byId = {}, first = null, weeks = [];
      (p.categories || []).forEach(function (c) { byId[c.id] = c; });
      for (var i = 0; i < 9; i++) weeks.push({ sum: 0, n: 0, by: {}, days: [0, 0, 0, 0, 0, 0, 0] });
      (p.txns || []).forEach(function (t) {
        if (String(t.id || "").indexOf("rec") === 0 || !I.isEveryday(t, byId) || n.subIds[t.id]) return;
        if (first == null || t.date < first) first = t.date;
        var back = I.dayDiff(t.date, I.addDays(start, 6)), w = weeks[Math.floor(back / 7)];
        if (back < 0 || !w) return;
        var k = byId[t.categoryId] ? t.categoryId : "_un";
        w.sum += t.amount; w.n++; w.by[k] = (w.by[k] || 0) + t.amount; w.days[6 - (back % 7)] += t.amount;
      });
      var was = weeks.slice(1).filter(function (w, i) { return w.n && first <= I.addDays(start, -7 * (i + 1)); }), it = weeks[0];
      if (it.n < 2 || it.sum <= 0 || was.length < 4) return null;
      var usual = middle(was.map(function (w) { return w.sum; })), moved = null;
      Object.keys(it.by).forEach(function (k) {
        var d = it.by[k] - was.reduce(function (s, w) { return s + (w.by[k] || 0); }, 0) / was.length;
        if (k !== "_un" && d > 0 && (!moved || d > moved.more)) moved = { key: k, name: byId[k].name, more: d };
      });
      return { id: "week:" + start, start: start, end: I.addDays(start, 7), cents: it.sum, usual: usual, diff: it.sum - usual, moved: moved, days: it.days };
    }
    return { low: low, late: late, high: high, refunds: refunds, recap: recap, samePlace: samePlace };
  };
  root.makeStashWatch = make;
})(typeof globalThis !== "undefined" ? globalThis : this);
