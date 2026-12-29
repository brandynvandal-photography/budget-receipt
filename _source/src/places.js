/* =====================================================================
   PLACES: money sent to savings and investment companies.
   The bank only shows "Fid Bkg Svc Llc $200". Once the person says that
   place is savings, every transfer there counts as stashed and money
   coming back lowers the stash.

   Nothing here is stored on an entry. `view` works out how entries are
   SHOWN from settings.savePlaces, so an answer covers past and future
   transfers, undo is one settings write and sync stays simple.

     settings.savePlaces = { key: { as, name, at, from? } }
       key   "fidelity" (known place), "l:<label>" or "r:<entry id>"
       as    a savings category id, "later" for retirement money, or "no"
       from  entries before this date are already in the starting amount
   "Transfer from Savings" lowers the stash without being asked about. Its
   key is "savings" and an answer of "no" turns that off.
   Pure functions, no DOM. Money is integer cents.
   ===================================================================== */
(function (root) {
  "use strict";
  var INVEST = { id: "inv", name: "Investments", class: "SAVING", carryover: "ACCUMULATE", icon: "📈" };
  // key, name, how banks write it, look-alikes to leave alone
  var KNOWN = [
    ["fidelity", "Fidelity", /\bfidelity\b|\bfid bkg\b/i, /fidelity (national|bank|life|title|security|guaranty)/i],
    ["vanguard", "Vanguard", /\bvanguard\b/i, /vanguard (cleaning|rental|car|security)/i],
    ["schwab", "Schwab", /\bschwab\b/i],
    ["robinhood", "Robinhood", /\brobinhood\b/i],
    ["etrade", "E*TRADE", /\be\W?trade\b/i],
    ["merrill", "Merrill", /\bmerrill\b/i],
    ["betterment", "Betterment", /\bbetterment\b/i],
    ["wealthfront", "Wealthfront", /\bwealthfront\b/i],
    ["acorns", "Acorns", /\bacorns\b/i],
    ["webull", "Webull", /\bwebull\b/i],
    ["m1", "M1 Finance", /\bm1 finance\b/i],
    ["trowe", "T. Rowe Price", /\bt\.? ?rowe\b/i],
    ["ibkr", "Interactive Brokers", /\binteractive brokers\b|\bibkr\b/i],
    ["treasury", "TreasuryDirect", /\btreasury ?direct\b/i],
    ["tiaa", "TIAA", /\btiaa\b/i],
    ["sofi", "SoFi Invest", /\bsofi (invest|securities)\b/i],
    ["ally", "Ally Invest", /\bally invest\b/i],
    ["coinbase", "Coinbase", /\bcoinbase\b/i, /coinbase one\b/i],
  ];
  // Charges and pay from those companies are not money being saved.
  var OTHER = /\b(fees?|subscription|card|visa|mastercard|rewards?|gold|premium|loan|mortgage|insurance|payroll|salary|paycheck|bonus|direct dep\w*|dir dep\w*)\b/i;
  // Labels shared by unrelated payments: an answer covers that entry only.
  var SHARED = /\b(zelle|venmo|cash ?app|paypal|apple cash|pay anyone|western union|moneygram|atm|withdrawal|cash out|check|bill ?pay)\b/i;
  var PLAIN = /^((online|internet|mobile|ach|web|bank|external|internal|electronic|transfer|xfer|to|from|deposit|debit|credit|payment|pmt|wire|withdraw) ?)+$/;
  var SAVE_ACCOUNT = /fidelity|vanguard|schwab|robinhood|e\W?trade|merrill|betterment|wealthfront|acorns|webull|coinbase|invest|brokerage|\b40[13]\s?\(?[kb]?\)?\b|\bira\b|roth|\bhsa\b|retire/i;

  // Money moved out of a savings account and back into checking.
  var BACK = /\b(?:transfer|xfer|trnsfr|trsf|withdraw\w*|moved?)\b.*\bfrom\b.*\bsav(?:ings?)?\b|\bfrom (?:\w+ ){0,3}sav(?:ings?)?\b|\bsav(?:ings?)? (?:to|2) (?:checking|chk)\b|\bsavings withdrawal\b/i;

  function norm(s) { return String(s || "").toLowerCase().replace(/[^a-z ]+/g, " ").replace(/\s+/g, " ").trim(); }
  var seen = {};
  function known(label) {
    var s = String(label || "");
    if (seen[s] !== undefined) return seen[s];
    var hit = null;
    if (!OTHER.test(s)) for (var i = 0; i < KNOWN.length && !hit; i++) {
      var k = KNOWN[i];
      if (k[2].test(s) && !(k[3] && k[3].test(s))) hit = { key: k[0], name: k[1], known: true };
    }
    return (seen[s] = hit);
  }
  // What an answer about this entry covers.
  function keyOf(label, id) {
    var k = known(label), n = norm(label);
    if (k) return k;
    return n.length < 3 || SHARED.test(label) || PLAIN.test(n) ? { key: "r:" + id, one: true } : { key: "l:" + n };
  }
  function withInvest(categories) {
    var list = categories || [];
    return list.some(function (c) { return c.id === INVEST.id; }) ? list : list.concat([INVEST]);
  }
  function savingIds(categories) {
    var m = {};
    (categories || []).forEach(function (c) { if (c.class === "SAVING") m[c.id] = 1; });
    return m;
  }
  // Entries as the app should count them. Returns the same arrays when no
  // entry is affected so nothing downstream recalculates.
  function view(p) {
    var V = p.places || {}, keep = p.xferMap || {}, save = savingIds(p.categories), first = Object.keys(save).filter(function (k) { return k !== INVEST.id; })[0], touched = false, back = [];
    var answer = function (label, id) {
      var k = known(label), key = V["r:" + id] ? "r:" + id : k ? k.key : "l:" + norm(label), v = V[key];
      return { key: key, known: !!k, v: v && v.as !== "no" ? v : null };
    };
    var as = function (v) { return save[v.as] ? v.as : INVEST.id; };
    var old = function (v, date) { return v.from && date < v.from ? 1 : 0; };
    var txns = (p.txns || []).map(function (t) {
      if (!t || !t.account || t.billCovered) return t;
      var a = answer(t.merchant, t.id);
      if (a.v && a.v.as === "later") {
        touched = true;
        return Object.assign({}, t, { isTransfer: 1, categoryId: null, later: 1 });
      }
      if (a.v) {
        touched = true;
        return Object.assign({}, t, { isTransfer: 0, categoryId: as(a.v), place: a.key, old: old(a.v, t.date) });
      }
      // Nobody has said yet, so it is neither spending nor savings.
      if (a.known && !t.isTransfer && keep[norm(t.merchant)] !== "keep" && (t.categoryId == null || t.categoryId === "gen")) {
        touched = true;
        return Object.assign({}, t, { isTransfer: 1, categoryId: null });
      }
      return t;
    });
    var income = (p.income || []).filter(function (e) {
      if (!e || !e.account) return true;
      var a = answer(e.source, e.id);
      if (a.v && a.v.as === "later") return true;
      if (!a.v) {
        if (a.known || !first || (V.savings || {}).as === "no" || e.xferExempt || keep[norm(e.source)] === "keep" || !BACK.test(e.source || "")) return true;
        touched = true;
        back.push(Object.assign({}, e, { merchant: e.source, amount: -e.amount, isTransfer: 0, categoryId: first, place: "savings", back: 1 }));
        return false;
      }
      touched = true;
      back.push(Object.assign({}, e, {
        merchant: e.source, amount: -e.amount, isTransfer: 0, categoryId: as(a.v), place: a.key, old: old(a.v, e.date), back: 1,
      }));
      return false;
    }).map(function (e) {
      var a = e && e.account && answer(e.source, e.id);
      if (a && a.v && a.v.as === "later") { touched = true; return Object.assign({}, e, { isTransfer: 1, later: 1 }); }
      if (!e || !e.account || e.isTransfer || keep[norm(e.source)] === "keep" || !known(e.source)) return e;
      touched = true;
      return Object.assign({}, e, { isTransfer: 1 });
    });
    return touched ? { txns: txns.concat(back), income: income } : { txns: p.txns || [], income: p.income || [] };
  }
  // The place worth asking about: recent money out, not answered yet.
  function ask(p) {
    var V = p.places || {}, keep = p.xferMap || {}, save = savingIds(p.categories), sums = {};
    (p.txns || []).forEach(function (t) {
      if (!t || !t.account || t.billCovered || !(t.amount > 0) || save[t.categoryId]) return;
      var k = known(t.merchant);
      if (!k || V[k.key] || V["r:" + t.id] || keep[norm(t.merchant)] === "keep") return;
      var g = sums[k.key] || (sums[k.key] = { key: k.key, name: k.name, cents: 0, times: 0, last: t.date });
      g.cents += t.amount; g.times++;
      if (t.date > g.last) g.last = t.date;
    });
    // Money that already came back is part of the same history.
    (p.income || []).forEach(function (e) {
      var k = e && e.account && known(e.source), g = k && sums[k.key];
      if (g && (!g.end || e.date > g.end)) g.end = e.date;
    });
    return Object.keys(sums).map(function (k) { return sums[k]; })
      .filter(function (g) { return g.last >= p.since; })
      .map(function (g) { return Object.assign(g, { end: g.end > g.last ? g.end : g.last }); })
      .sort(function (a, b) { return b.cents - a.cents; })[0] || null;
  }
  // Savings accounts already connected: their balance includes the transfers.
  function connected(links, roles) {
    var m = {};
    (links || []).forEach(function (l) {
      var bank = (l.institution && l.institution.name) || "";
      (l.accounts || []).forEach(function (a) {
        var k = a && (roles || {})[a.name] === "save" && (known(a.name) || known(bank));
        if (k) m[k.key] = 1;
      });
    });
    return m;
  }
  // What is set aside right now, and how much of it is invested. Best source first:
  //   settings.savingsAnchor  the balance of the connected savings accounts
  //   settings.savedNow       what the person said is there, moved by newer entries
  //   neither                 counted: the starting amount plus every entry
  // `after(t)` says a hand written entry is newer than either of the first two.
  function saved(p) {
    var s = p.settings || {}, save = savingIds(p.categories), anchor = s.savingsAnchor, live = !!(anchor && anchor.cents != null);
    var typed = !live && s.savedNow && s.savedNow.cents != null ? s.savedNow : null, flow = [];
    var cash = 0, inv = 0, places = {};
    if (typed) { inv = Math.min(typed.inv || 0, Math.max(0, typed.cents)); cash = typed.cents - inv; }
    else if (live) { inv = Math.min(anchor.inv || 0, Math.max(0, anchor.cents)); cash = anchor.cents - inv; }
    else cash = s.savedStart || 0;
    var add = function (cat, cents) { if (cat === INVEST.id) inv += cents; else cash += cents; };
    (p.txns || []).forEach(function (t) {
      if (t.isTransfer || !save[t.categoryId]) return;
      if (live && t.place === "savings") return; // the balance already fell
      if (typed && !(t.date > typed.asOf || p.after(t))) return; // already in the amount they gave
      if (typed || !t.place || t.place === "savings") {
        if (live && !p.after(t)) return;
        if (t.categoryId === INVEST.id) inv += t.amount;
        else flow.push(t);
        return;
      }
      // Behind a synced balance only a named place that is not connected is new money.
      if (live && (/^[lr]:/.test(t.place) || (p.connected || {})[t.place])) return;
      if (t.old) {
        // Already inside the starting amount, so it only moves between the two.
        if (!live && t.categoryId === INVEST.id) { inv += t.amount; cash -= t.amount; }
        return;
      }
      var g = places[t.place] || (places[t.place] = { cat: t.categoryId, sum: 0 });
      g.sum += t.amount;
    });
    // Taking out more than we saw go in means it was there before: not a debt.
    Object.keys(places).forEach(function (k) {
      var g = places[k], v = (p.places || {})[k];
      add(g.cat, v && v.from ? g.sum : Math.max(0, g.sum));
    });
    // In date order, so money that came out before we saw it go in is not a debt.
    flow.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : b.amount - a.amount; })
      .forEach(function (t) { cash += t.amount; if (t.amount < 0 && cash < 0) cash = 0; });
    if (inv < 0) { cash += inv; inv = 0; }
    if (cash < 0 && inv > 0) { inv += cash; cash = 0; if (inv < 0) { cash = inv; inv = 0; } }
    return { total: cash + inv, ready: cash, invested: inv };
  }

  root.BudgetPlaces = {
    INVEST: INVEST, known: known, keyOf: keyOf, norm: norm, withInvest: withInvest, view: view, ask: ask,
    connected: connected, saved: saved, investAccount: function (name) { return SAVE_ACCOUNT.test(name || ""); },
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
