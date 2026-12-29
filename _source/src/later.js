/* =====================================================================
   LATER: 401(k), IRA and pension money. It belongs to the person but it is
   not money to live on, so it never counts in Set aside, Stash covers, a goal
   or Free to spend.
     isLater(name, over)        is this account retirement money?
     anchor(a)                  a synced savings balance without that part
     readStub(text, today)      pay before tax, what they put in, what the job
                                put in and take-home, read from pay stub text
     view(p)                    everything the For later card shows
   settings.later = { gross, mine, job, pay, on, upTo, safe, rate, status, bal, accts, seen }
   accts is what the person said about an account: 0 savings, 2 retirement. A 1
   comes from an older, unclear question, so `doubt` asks about it again.
   pay is the usual deposit when the stub was read. A raise moves gross, mine
   and job with it, so a new stub is only needed once in a while.
   Money is per check in cents. Nothing here is advice: the rules of a plan
   are asked for and never guessed.
   ===================================================================== */
(function (root) {
  "use strict";
  var CHECKS = { weekly: 52, biweekly: 26, semimonthly: 24, monthly: 12 };
  // "Simple Checking" and "Savings 4571" are ordinary accounts.
  var NAMES = /\b401\s?\(?[ak]\b|\b403\s?\(?b\b|\b457\s?\(?b\b|\b(?:401|403|457) plan\b|\btsp\b|thrift savings|\broth\b|\brollover\b|\bira\b|retire|pension|\bdeferred comp|\bprofit.sharing|^(?!.*\b(?:529|college|education)\b).*\b(?:savings|investment|ownership) plan\b/i;
  function isLater(name, over) {
    if (over && over[name] != null) return !!over[name];
    return NAMES.test(name || "");
  }
  // Accounts filed as later that do not look like retirement money.
  function doubt(names, over) {
    return (names || []).filter(function (n) { return over && over[n] === 1 && !NAMES.test(n || ""); });
  }
  // a.cents and a.inv keep their old meaning (every savings account), so an
  // older copy of the app on another device does not fight over them.
  function anchor(a) {
    if (!a || a.cents == null || !(a.later > 0 || a.only)) return a;
    if (a.only) return undefined; // no ordinary savings account is connected
    return Object.assign({}, a, { cents: a.cents - a.later, inv: Math.max(0, (a.inv || 0) - (a.laterInv || 0)) }, a.list ? { list: a.list.filter(function (x) { return (a.names || []).indexOf(x[0]) < 0; }) } : {});
  }

  /* ---------- pay stubs ---------- */
  var AMOUNT = /\(?-?\$?\s?(\d{1,3}(?:[,. ]\d{3})+|\d{1,7})[.,]\s?(\d{2})(?!\d)/g;
  function amounts(line) {
    var out = [], m; AMOUNT.lastIndex = 0;
    while ((m = AMOUNT.exec(line))) out.push(parseInt(m[1].replace(/\D/g, ""), 10) * 100 + parseInt(m[2], 10));
    return out;
  }
  // 401(k) is easy to misread: 4O1(k), 40l(k), 401{k)
  var PLAN = /\b4\s?[0o]\s?[1il|!3]\s?[({\[]?\s?[kb]\b|\b4[0o][1il|3][({\[][^\s]{0,2}|\b401\s?k|\b403\s?b|\b457\s?\(?b|\btsp\b|thrift sav|retirement|safe.?harbor|\bdef(?:erred)? comp|\bret(?:ire)? ?plan|\broth\b/i;
  var NOT = /\bloan|\blimit|\bwages|\btaxable|\bmed(?:icare|ical)|\bimputed|\bgtl\b|\bfund\b/i;
  var JOB = /\bemployer\b|\bemplr\b|\ber\b|\bmatch(?:ing)?\b|\bcompany\b|\bco\.? (?:match|contrib|paid)|\bnon.?elective|safe.?harbor|\bprofit shar/i;
  var JOB_HEAD = /\b(?:employer|company)[ -]*(?:paid|contrib\w*|benefits?|match\w*|provided)|\bother benefits/i;
  var OWN_HEAD = /\b(?:employee )?(?:deductions?|before.?tax|pre.?tax|after.?tax|earnings|taxes|statutory)\b/i;
  function date(y, m, d) { y = +y < 100 ? 2000 + +y : +y; return m >= 1 && m <= 12 && d >= 1 && d <= 31 ? y + "-" + ("0" + +m).slice(-2) + "-" + ("0" + +d).slice(-2) : null; }
  function readStub(text, today) {
    // two columns side by side read as one line, so a label after a number starts a new one
    var lines = String(text || "").replace(/([.,]\d{2}\)?\*?)[ \t|]+(?=[A-Za-z]{2}|4[0O][1Il3]\s?[({\[k])/g, "$1\n").split(/\r?\n/).map(function (l) { return l.replace(/\s+/g, " ").trim(); }).filter(Boolean);
    var gross = null, net = null, mine = 0, job = 0, sawMine = false, on = null, inJob = false;
    lines.forEach(function (l, i) {
      var a = amounts(l);
      var dm = l.match(/(?:pay|check|advice|deposit)\s*(?:day|date)\D{0,12}(\d{1,2})[\/-](\d{1,2})[\/-](\d{2,4})/i);
      if (dm && !on) on = date(dm[3], dm[1], dm[2]);
      if (!a.length) { if (JOB_HEAD.test(l)) inJob = true; else if (OWN_HEAD.test(l)) inJob = false; }
      // some stubs put the numbers on the line under the label
      var next = lines[i + 1] || "", under = !a.length && /^[\d$.,() *-]+$/.test(next) ? amounts(next) : [];
      var v = a.length ? a : under;
      if (!v.length) return;
      if (gross == null && /\bgross\b|\btotal earnings\b|\bcurrent earnings\b/i.test(l) && !/taxable|ytd gross|year.to.date/i.test(l)) gross = v[0];
      else if (net == null && /\bnet (?:pay|check|amount|earnings)\b|\btake.?home\b|\btotal net\b/i.test(l)) net = v[0];
      else if (PLAN.test(l) && !NOT.test(l)) {
        // the first amount is this check and the second is the year so far
        var now = v.length > 1 && v[0] > v[v.length - 1] ? 0 : v[0];
        if (JOB.test(l) || inJob) job += now;
        else { mine += now; sawMine = true; }
      }
    });
    if (gross != null && net != null && net > gross) { var s = gross; gross = net; net = s; }
    if (gross == null || gross < 5000) return null;
    if (mine > gross * 0.75) { mine = 0; sawMine = false; }
    if (job > gross * 0.5) job = 0;
    return { gross: gross, mine: mine, job: job, net: net, on: on && on <= today ? on : today, found: sawMine };
  }

  /* ---------- what it means ---------- */
  // Federal amounts for 2026 tax returns: standard deduction, top of 10%, top of 12%.
  var TAX = { single: [16100, 12400, 50400], couple: [32200, 24800, 100800], head: [24150, 17700, 67450] };
  function rate(year, status) {
    if (!(year > 0)) return 0.12;
    var t = TAX[status] || TAX.single, x = year / 100 - t[0];
    return x <= 0 ? 0 : x <= t[1] ? 0.1 : x <= t[2] ? 0.12 : 0.22;
  }
  // The Saver's Match for 2027: 50% of up to $2,000 below the first number,
  // then shrinking a whole percent at a time to nothing at the second.
  var SAVERS = { single: [20500, 35500], couple: [41000, 71000], head: [30750, 53250] };
  function savers(year, mineYear, status) {
    var s = SAVERS[status], x = year / 100;
    if (!s || !(year > 0) || x >= s[1]) return null;
    var pct = x <= s[0] ? 50 : Math.ceil(50 * (1 - (x - s[0]) / (s[1] - s[0])) - 1e-9);
    return { pct: pct, now: Math.round(Math.min(200000, mineYear) * pct / 100), most: 200000 * pct / 100 };
  }
  // What is left of an early withdrawal after the 10% tax and income tax.
  function early(cents, r) { return Math.round(cents * (1 - 0.1 - r)); }
  // The usual safe harbor match: all of the first 3% and half of the next 2%.
  // Someone who puts in 5% gets 4%. (26 CFR 1.401(k)-3)
  function safeHarbor(pct) { return Math.min(pct, 3) + Math.max(0, Math.min(pct, 5) - 3) / 2; }
  var pct1 = function (part, whole) { return whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0; };

  // p = { today, settings, paydays(from, to), days(a, b), sent(after) }
  function view(p) {
    var s = p.settings || {}, L = s.later || {}, pay = s.paycheck || {}, a = s.laterAnchor;
    var checks = CHECKS[pay.schedule] || 0, out = { has: false, checks: checks };
    var moved = L.pay > 0 && pay.amount > 0 ? pay.amount / L.pay : 1, by = Math.abs(moved - 1) > 0.02 && moved > 0.67 && moved < 1.5 ? moved : 1;
    var gross = Math.round((L.gross || 0) * by), mine = Math.round((L.mine || 0) * by), job = Math.round((L.job || 0) * by);
    // the balance: synced, or typed once and carried forward by each check
    if (a && a.cents > 0) out.bal = { cents: a.cents, live: true, asOf: a.asOf };
    else if (L.bal && L.bal.cents > 0) {
      var n = 0, per = mine + job;
      if (per > 0 && checks && p.paydays) n = p.paydays(L.bal.at, p.today);
      var since = p.sent ? p.sent(L.bal.at) : 0; // transfers to a retirement place
      out.bal = { cents: Math.max(0, L.bal.cents + n * per + since), live: false, est: n > 0 || since !== 0, asOf: L.bal.at };
    }
    else if (p.sent && p.sent("") > 0) out.bal = { cents: p.sent(""), live: false, est: true };
    if (out.bal) out.has = true;
    if (L.gross > 0) {
      out.has = true;
      out.gross = gross; out.mine = mine; out.job = job; out.moved = by !== 1;
      out.pct = pct1(L.mine || 0, L.gross); out.jobPct = pct1(L.job || 0, L.gross);
      var year = gross * checks, r = rate(year, L.status);
      out.year = year; out.rate = r;
      // the stub is old, or pay moved so much that it could be a new job
      out.stale = (p.days ? p.days(L.on, p.today) : 0) > 200 || moved <= 0.67 || moved >= 1.5;
      // how much the job adds per dollar: seen on the stub, else what they said
      var base = L.upTo > 0 ? Math.min(out.pct, L.upTo) : out.pct;
      var per1 = out.job > 0 && base > 0 ? Math.min(1, Math.round((out.jobPct / base) * 20) / 20) : L.rate;
      if (L.upTo === -1) out.match = { state: "unsure" };
      else if (L.upTo === 0 || per1 === 0) out.match = { state: "none" };
      else if (per1 == null && !L.safe) out.match = { state: "ask-rate" };
      else if (!(L.upTo > 0)) out.match = { state: "ask-top" };
      else {
        var gap = Math.round((L.upTo - out.pct) * 10) / 10;
        if (gap < 0.3) out.match = { state: "full", upTo: L.upTo };
        else {
          var more = Math.round(gross * gap / 100), adds = L.safe ? Math.round(gross * (safeHarbor(L.upTo) - safeHarbor(out.pct)) / 100) : Math.round(more * per1);
          out.match = { state: "gap", upTo: L.upTo, gap: gap, more: more, cost: Math.round(more * (1 - r)), adds: adds, year: adds * checks };
          if (L.safe) out.match.safe = true;
        }
      }
      if (L.status && checks) out.savers = savers(year, out.mine * checks, L.status);
    }
    return out;
  }
  root.StashLater = { isLater: isLater, doubt: doubt, anchor: anchor, readStub: readStub, view: view, rate: rate, savers: savers, early: early, SAVERS: SAVERS };
})(typeof globalThis !== "undefined" ? globalThis : this);
