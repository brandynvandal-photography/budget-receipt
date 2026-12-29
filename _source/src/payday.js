/* =====================================================================
   PAYDAY: finds paychecks in bank deposits. Nothing here is stored. The app
   works it out from the deposits each time so every device agrees.
     find({ today, income })   -> { main, more } or null
     apply(settings, found)    -> settings with the live paycheck laid over
     ask(settings, found)      -> the paycheck to ask about or null
   A paycheck is three or more deposits from one place at a steady rhythm.
   settings.payAuto = { on, key, amount, no: { key: 1 } }
   ===================================================================== */
(function (root) {
  "use strict";
  var DAY = 86400000;
  var num = function (iso) { return Math.round(Date.parse(iso + "T00:00:00Z") / DAY); };
  var iso = function (n) { return new Date(n * DAY).toISOString().slice(0, 10); };
  var PER_MONTH = { weekly: 52 / 12, biweekly: 26 / 12, semimonthly: 2, monthly: 1 };
  var STEP = { weekly: 7, biweekly: 14, semimonthly: 15.2, monthly: 30.4 };

  // Money that comes in without being pay. A payroll label settles it.
  var NEVER = /\b(transfer|xfer|refund|return(ed)?|reversal|reversed|adjustment|cash ?back|cashback|interest|reward|rewards|dividend|loan|advance|mypay|tax ref|irs|rebate|settlement)\b/i;
  var PAYROLL = /\b(payroll|direct ?dep(osit)?|dir ?dep|salary|wages?|paycheck|gusto|adp|paychex|paylocity|workday|ssa treas|soc sec|ssi treas)\b/i;
  var PEOPLE = /\b(zelle|venmo|cash ?app|paypal|apple cash|from .* via|atm|mobile (check )?deposit|check deposit|remote deposit|cash deposit|counter|dave|earnin|brigit|cleo|klover|floatme|albert)\b/i;
  function isPay(e) {
    if (!e || !e.account || e.isTransfer || !(e.amount > 0) || !e.date) return false;
    var s = String(e.source || "");
    return !NEVER.test(s) && (PAYROLL.test(s) || !PEOPLE.test(s));
  }
  // Who paid: the bank's label without its codes and payroll words.
  var NOISE = /^(payroll|pay|ppd|id|des|indn|co|ach|credit|direct|directdep|deposit|dep|dir|web|ccd|inc|llc|corp|corporation|company|payment|the|salary|wages|wage|paycheck|from|orig|name|entry|descr|sec|trace|eed|ind|bank|electronic|of|and|xx*|[a-z])$/;
  function who(label) {
    var s = String(label || "").replace(/\bindn:.*$/i, " ").replace(/[a-z]*\d[a-z\d]*/gi, " ");
    var words = s.replace(/[^A-Za-z&' ]+/g, " ").split(/\s+/).filter(function (w) { return w && !NOISE.test(w.toLowerCase()); }).slice(0, 2);
    return { key: words.join(" ").toLowerCase() || "pay", name: words.length ? words.map(function (w) {
      return w.length > 3 && w === w.toUpperCase() ? w[0] + w.slice(1).toLowerCase() : w[0].toUpperCase() + w.slice(1); }).join(" ") : "" };
  }
  var middle = function (list) { var a = list.slice().sort(function (x, y) { return x - y; }); return a[(a.length - 1) >> 1]; };

  /* ---------- the rhythm ---------- */
  var dim = function (y, m) { return new Date(Date.UTC(y, m + 1, 0)).getUTCDate(); };
  // Day numbers for these days of the month, from..to. 31 means the last day.
  function monthly(days, from, to) {
    var out = [], d = new Date(from * DAY), y = d.getUTCFullYear(), m = d.getUTCMonth() - 1;
    for (;; m++) {
      var first = Math.round(Date.UTC(y, m, 1) / DAY);
      if (first > to) break;
      var at = new Date(first * DAY), len = dim(at.getUTCFullYear(), at.getUTCMonth());
      days.forEach(function (x) { var n = first + Math.min(x, len) - 1; if (n >= from && n <= to) out.push(n); });
    }
    return out.sort(function (a, b) { return a - b; });
  }
  // How far a deposit is from the day it was due. Weekend paydays land early.
  function off(got, due, dated) {
    var gap = Math.abs(got - due), wd = (due + 4) % 7; // 0 is Sunday
    if (dated && (wd === 0 || wd === 6)) gap = Math.min(gap, Math.abs(got - (due - (wd === 0 ? 2 : 1))), Math.abs(got - (due + (wd === 0 ? 1 : 2))) + 0.1);
    return gap;
  }
  // Null when too many deposits are off the rhythm or too many paydays are missing.
  function fit(dates, slots, near, dated) {
    var hit = {}, miss = 0, sum = 0;
    dates.forEach(function (d) {
      var best = null, at = null;
      slots.forEach(function (s) { var g = off(d, s, dated); if (best == null || g < best) { best = g; at = s; } });
      if (best == null || best > near || hit[at]) miss++; else { hit[at] = 1; sum += best; }
    });
    var n = Object.keys(hit).length, inside = slots.filter(function (s) { return s >= dates[0] - near && s <= dates[dates.length - 1] + near; }).length;
    if (n < 3 || miss > dates.length * 0.2 || n < Math.floor(inside * 0.8)) return null;
    return sum / n + miss / dates.length + (inside - n) / Math.max(1, inside);
  }
  var PAIRS = [[1, 15], [15, 31]];
  for (var i = 1; i <= 16; i++) PAIRS.push([i, i + 15]);
  function rhythm(dates) {
    var a = dates[0], z = dates[dates.length - 1], best = null;
    var offer = function (score, r) { if (score != null && (!best || score < best.score - 0.001)) best = Object.assign(r, { score: score }); };
    [["weekly", 7], ["biweekly", 14]].forEach(function (k) {
      for (var p = 0; p < k[1]; p++) {
        var slots = [];
        for (var s = z + 3 - ((z + 3 - p) % k[1]); s >= a - 3; s -= k[1]) slots.push(s);
        offer(fit(dates, slots, k[1] === 7 ? 2 : 3), { schedule: k[0], last: slots[0] });
      }
    });
    PAIRS.forEach(function (d, i) {
      var slots = monthly(d, a - 4, z + 4), f = fit(dates, slots, 3, true);
      offer(f == null ? null : f + 0.3 + (i > 1 ? 0.05 : 0), { schedule: "semimonthly", days: d, last: slots[slots.length - 1] });
    });
    for (var d = 31; d >= 1; d--) {
      var ms = monthly([d], a - 5, z + 5);
      offer(fit(dates, ms, 4, true), { schedule: "monthly", days: [d], last: ms[ms.length - 1] });
    }
    // Social Security lands on something like the second Wednesday.
    for (var w = 1; w <= 5; w++) for (var n = 1; n <= 4; n++) {
      var firsts = monthly([1], a - 40, z + 5), nth = firsts.map(function (f) { return f + (w - (f + 4) % 7 + 7) % 7 + (n - 1) * 7; }).filter(function (x) { return x >= a - 5 && x <= z + 5; });
      var g = fit(dates, nth, 1);
      offer(g == null ? null : g + 0.1, { schedule: "monthly", nth: [n, w], last: nth[nth.length - 1] });
    }
    return best;
  }

  /* ---------- the paychecks ---------- */
  function find(p) {
    var today = num(p.today), groups = {};
    (p.income || []).forEach(function (e) {
      if (!isPay(e) || e.date > p.today || num(e.date) < today - 200) return;
      var w = who(e.source), g = groups[w.key] || (groups[w.key] = { key: w.key, name: w.name, by: {} });
      g.by[num(e.date)] = (g.by[num(e.date)] || 0) + e.amount; // a split deposit is one check
      if (PAYROLL.test(e.source)) g.payroll = 1;
    });
    var list = Object.keys(groups).map(function (k) {
      var g = groups[k], all = Object.keys(g.by).map(Number).sort(function (a, b) { return a - b; });
      // small extras from the same employer are not checks
      var typical = middle(all.map(function (d) { return g.by[d]; }));
      var dates = all.filter(function (d) { 
        return g.by[d] >= typical * 0.35 && !all.some(function (o) { return o !== d && Math.abs(o - d) <= 5 && g.by[o] >= g.by[d] * 1.5; }); }).slice(-14), r = null;
      // a rhythm can change so the newest checks get the first say
      if (dates.length >= 3) r = rhythm(dates.slice(-8)) || rhythm(dates.slice(-4));
      if (!r || today - dates[dates.length - 1] > STEP[r.schedule] * 1.25 + 3) return null;
      var amounts = dates.map(function (d) { return g.by[d]; }), n = amounts.length, x = amounts[n - 1], y = amounts[n - 2];
      var close = function (a, b) { return Math.abs(a - b) <= Math.max(a, b) * 0.05; };
      // two alike in a row is the new normal, else the middle of the last few
      var amount = close(x, y) ? Math.min(x, y) : middle(amounts.slice(-4));
      var alike = amounts.filter(function (a, i) { return (i > 0 && close(a, amounts[i - 1])) || (i < n - 1 && close(a, amounts[i + 1])); }).length;
      var steady = alike >= n * 0.7;
      // deposits that vary and never say payroll need a longer record
      if (amount < 5000 || (!steady && !g.payroll && n < 6)) return null;
      var pay = { payDate: iso(r.last), schedule: r.schedule, amount: amount, paid: iso(dates[n - 1]) };
      if (r.days) pay.days = r.days;
      if (r.nth) pay.nth = r.nth;
      return { key: g.key, name: g.name, pay: pay, steady: steady, month: Math.round(amount * PER_MONTH[r.schedule]), times: n };
    }).filter(Boolean).sort(function (a, b) { return b.month - a.month; });
    if (!list.length) return null;
    return { main: list[0], more: list.slice(1).filter(function (x) { return x.month >= list[0].month * 0.2; }) };
  }

  /* ---------- laying it over the settings ---------- */
  function on(settings, found) {
    var a = (settings || {}).payAuto;
    return !!(a && a.on && found && found.main.key === a.key && settings.incomeMode !== "freelance");
  }
  function apply(settings, found) {
    if (!on(settings, found)) return settings;
    var pay = Object.assign({}, found.main.pay), no = settings.payAuto.no || {};
    var more = found.more.filter(function (x) { return !no[x.key]; }).map(function (x) { return x.pay; });
    if (more.length) pay.more = more;
    var month = found.main.month + more.reduce(function (s, x) { return s + Math.round(x.amount * PER_MONTH[x.schedule]); }, 0);
    return Object.assign({}, settings, { paycheck: pay, monthlyIncome: month });
  }
  // Quiet once answered, for freelancers, and when what was typed already agrees.
  function ask(settings, found) {
    var s = settings || {}, a = s.payAuto || {}, pay = s.paycheck || {}, m = found && found.main;
    if (!m || s.incomeMode === "freelance" || (a.no || {})[m.key] || on(s, found)) return null;
    if (pay.payDate && pay.schedule === m.pay.schedule && Math.abs((pay.amount || 0) - m.pay.amount) <= m.pay.amount * 0.1) {
      var step = STEP[pay.schedule], gap = Math.abs(num(pay.payDate) - num(m.pay.payDate)) % step;
      if (Math.min(gap, step - gap) <= 1.5) return null;
    }
    return m;
  }
  // A steady check that moved: { from, to } until it is acknowledged.
  function changed(settings, found) {
    if (!on(settings, found) || !found.main.steady) return null;
    var was = settings.payAuto.amount, is = found.main.pay.amount;
    return was > 0 && Math.abs(is - was) >= was * 0.025 ? { from: was, to: is } : null;
  }
  // A check that landed in the last few days: { date, cents, name } or null.
  function landed(p) {
    var s = p.settings || {}, pay = s.paycheck || {}, auto = on(s, p.found), out = null;
    if (s.incomeMode === "freelance" || !pay.payDate) return null;
    (p.income || []).forEach(function (e) {
      if (!isPay(e) || e.date > p.today || num(e.date) < num(p.today) - 3) return;
      var w = who(e.source);
      if (auto ? w.key !== p.found.main.key : !(pay.amount > 0) || Math.abs(e.amount - pay.amount) > pay.amount * 0.25) return;
      if (out && out.date === e.date) out.cents += e.amount;
      else if (!out || e.date > out.date) out = { date: e.date, cents: e.amount, name: w.name };
    });
    return out && out.cents >= (pay.amount || 0) * 0.5 ? out : null;
  }
  root.StashPayday = { landed: landed, find: find, apply: apply, ask: ask, on: on, changed: changed, who: who, isPay: isPay };
})(typeof globalThis !== "undefined" ? globalThis : this);
