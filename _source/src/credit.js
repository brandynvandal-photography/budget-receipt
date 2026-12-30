/* =====================================================================
   CREDIT (`StashCredit`): credit cards, pay advances and duplicate banks.

   A purchase on a card counts the day it is made. The payment from checking
   is then a transfer, so nothing counts twice.

   How a card row is stored: { id:"sf-…", card:"Rewards Visa", isTransfer:1 }
   and no `account`. Builds before .63 delete rows whose account is a card, and
   ignore transfers, so on an older device these rows are kept and not counted.
   view() turns them into ordinary spending. `pay` marks a payment the card
   received and `skip` a purchase the person said not to count.

   Secured cards (Chime, Credit Builder) stay as they were: the money leaves
   checking first, so that transfer is the spending and the swipe is not.
   ===================================================================== */
(function (root) {
  "use strict";
  var DAY = 864e5;
  var CARD = /\b(visa|master ?card|amex|american express|credit ?card|charge card|store card|rewards card|discover (?:it|card|credit)|sapphire|freedom (?:unlimited|flex)|quicksilver|savor ?one|venture (?:x|one|card|rewards)|double cash|custom cash|active cash|apple card)\b/i;
  var NOT_CARD = /\b(debit|checking|prepaid|savings?|gift)\b/i;
  var SECURED = /\bsecured\b|credit ?builder|\bbuilder\b|\bchime\b|\bvaro\b|cred\.ai|\bstep\b/i;
  var LOAN = /\b(loan|mortgage|heloc|student|lease)\b/i;
  var PAID = /\b(payment|autopay|auto ?pay|thank you|pymt|pmt|epay|e-pay|ach|transfer)\b/i;
  var PAYS = /\b(payment|autopay|auto ?pay|pymt|pmt|epay|e-pay|bill ?pay|online pmt|crd|card|credit|visa|mastercard|amex|american express|discover|chase|citi|capital one|barclays|synchrony|wells fargo|bank of america)\b/i;

  function isCard(name) { return CARD.test(name || "") && !NOT_CARD.test(name || ""); }
  function secured(name, bank) { return SECURED.test((name || "") + " " + (bank || "")); }
  function norm(s) { return String(s || "").toLowerCase().replace(/[^a-z ]+/g, " ").replace(/\s+/g, " ").trim(); }
  function gap(a, b) { return Math.abs(new Date(a + "T12:00") - new Date(b + "T12:00")) / DAY; }
  function add(iso, n) { var d = new Date(iso + "T12:00"); d.setDate(d.getDate() + n); return ymd(d); }
  function ymd(d) { var p = function (n) { return (n < 10 ? "0" : "") + n; }; return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()); }

  /* ---------------- which accounts are cards ---------------- */
  // The connected credit cards whose purchases count: [{ name, bank, owed }]
  // owed is cents, or null when the bank has not said.
  function cards(links, roles, owed) {
    var out = [], seen = {};
    (links || []).forEach(function (l) {
      var bank = (l && l.institution && l.institution.name) || "";
      ((l && l.accounts) || []).forEach(function (a) {
        if (!a || !a.name || seen[a.name] || (roles || {})[a.name] !== "credit") return;
        if (a.type === "loan" || LOAN.test(a.name) || secured(a.name, bank)) return;
        seen[a.name] = 1;
        var o = (owed || {})[a.name];
        out.push({ name: a.name, bank: bank, owed: o && o.cents != null ? o.cents : null });
      });
    });
    return out;
  }
  // What a balance report says is owed. A positive balance alone could be the
  // credit still available, so it is never read as debt.
  function owedIn(b, cents) {
    if (b && b.owed != null && isFinite(+b.owed)) return Math.max(0, Math.round(+b.owed));
    return cents != null && cents < 0 ? -cents : null;
  }
  // A bank account that is probably a card: [name] to ask about.
  function ask(links, roles, no) {
    var out = [];
    (links || []).forEach(function (l) {
      ((l && l.accounts) || []).forEach(function (a) {
        if (a && a.name && (roles || {})[a.name] === "bank" && isCard(a.name) && !(no || {})[a.name] && out.indexOf(a.name) < 0) out.push(a.name);
      });
    });
    return out;
  }

  /* ---------------- rows ---------------- */
  // A feed row from a card, as stored.
  function row(r, categoryId, now) {
    var back = r.kind === "income" || r.kind === "refund";
    var pay = back && (/^(LOAN_PAYMENTS|TRANSFER_IN)/.test(r.pfc || "") || PAID.test(r.label || ""));
    var t = { id: "sf-" + r.id, date: r.date, amount: back ? -r.cents : r.cents, categoryId: pay ? null : categoryId || "gen", merchant: r.label || "", card: r.account, isTransfer: 1, _m: now };
    if (pay) t.pay = 1;
    return t;
  }
  // The ledger every screen reads. p = { txns, cards, xferMap }
  function view(p) {
    var on = {}, list = p.txns || [], keep = p.xferMap || {}, any = false;
    (p.cards || []).forEach(function (c) { on[c.name] = 1; });
    if (!list.some(function (t) { return t && t.card && on[t.card]; })) return list;
    // the checking side of each payment a card received
    var back = list.filter(function (t) { return t && t.card && on[t.card] && t.pay; }), paid = {};
    back.forEach(function (c) {
      var best = null, near = 6;
      list.forEach(function (t) {
        if (!t || !t.account || t.isTransfer || t.xferExempt || paid[t.id] || t.amount !== -c.amount || !t.date) return;
        if (keep[norm(t.merchant)] === "keep" || !(PAYS.test(t.merchant || "") || t.categoryId === "bills" || t.categoryId == null)) return;
        var g = gap(t.date, c.date);
        if (g < near) { near = g; best = t; }
      });
      if (best) { paid[best.id] = c.card; any = true; }
    });
    return list.map(function (t) {
      if (!t) return t;
      if (paid[t.id]) return Object.assign({}, t, { isTransfer: 1, cardPay: paid[t.id] });
      if (!t.card || !on[t.card] || t.pay) return t;
      return Object.assign({}, t, { account: t.card, onCard: 1, isTransfer: t.skip ? 1 : 0 });
    });
  }

  /* ---------------- what is owed ---------------- */
  function month(iso, n) { var y = +iso.slice(0, 4), m = +iso.slice(5, 7) - 1 + n; y += Math.floor(m / 12); m = ((m % 12) + 12) % 12; return y + "-" + (m < 9 ? "0" : "") + (m + 1); }
  function middle(l) { var a = l.slice().sort(function (x, y) { return x - y; }); return a[(a.length - 1) >> 1]; }
  // The next payment on each card, when at least two of the last three months
  // or this one had one. Never more than is owed. [{ card, cents, date, was }]
  function payments(p, until) {
    var today = p.today, cur = today.slice(0, 7), out = [];
    (p.cards || []).forEach(function (c) {
      var by = {}, months = [month(cur + "-01", -3), month(cur + "-01", -2), month(cur + "-01", -1)];
      (p.txns || []).forEach(function (t) {
        if (!t || t.card !== c.name || !t.pay || t.date > today) return;
        var m = t.date.slice(0, 7), b = by[m] = by[m] || { sum: 0, top: 0, day: 1 };
        b.sum -= t.amount;
        if (-t.amount > b.top) { b.top = -t.amount; b.day = +t.date.slice(8, 10); }
      });
      var had = months.concat(cur).filter(function (m) { return by[m]; }).slice(-3);
      if (had.length < 2 || c.owed === 0) return;
      var last = by[had[had.length - 1]], usual = middle(had.map(function (m) { return by[m].sum; }));
      [cur, month(cur + "-01", 1)].forEach(function (m) {
        if (by[m]) return;
        var dim = new Date(+m.slice(0, 4), +m.slice(5, 7), 0).getDate(), d = Math.min(last.day, dim), was = m + "-" + (d < 10 ? "0" : "") + d;
        if (was >= until || was < add(today, -7) || out.some(function (x) { return x.card === c.name; })) return;
        out.push({ card: c.name, cents: c.owed == null ? usual : Math.min(usual, c.owed), date: was < today ? today : was, was: was });
      });
    });
    return out.filter(function (x) { return x.cents > 0; });
  }
  // Card purchases since `start` that have not been paid off. held[card] is a
  // payment already held as a bill, so the two never add up to more than is owed.
  function fresh(p, start, held) {
    var out = { cents: 0, by: {} };
    (p.cards || []).forEach(function (c) {
      var sum = 0;
      (p.txns || []).filter(function (t) { return t && t.card === c.name && !t.skip && t.date >= start && t.date <= p.today; })
        .sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : b.amount - a.amount; })
        .forEach(function (t) { sum = Math.max(0, sum + t.amount); });
      if (c.owed != null) sum = Math.min(sum, Math.max(0, c.owed - ((held || {})[c.name] || 0)));
      if (sum > 0) { out.by[c.name] = sum; out.cents += sum; }
    });
    return out;
  }
  function owed(list) {
    var known = (list || []).filter(function (c) { return c.owed != null; });
    return known.length ? known.reduce(function (s, c) { return s + c.owed; }, 0) : null;
  }

  /* ---------------- not using credit ---------------- */
  // settings.noCredit = { on: ISO date, seen: { rowId: 1 } }. Everything else is
  // worked out from the card rows, so there is no streak to store or to lose.
  // p.txns is the ledger view() returns. read = the day the bank last synced.
  var CHARGE = /\b(interest|finance charge|late (?:fee|charge|payment)|annual (?:fee|membership)|membership fee|foreign transaction fee|over ?limit|returned payment)\b/i;
  var MARKS = [365, 180, 90, 60, 30, 14, 7];
  function quit(p, set, read) {
    if (!set || !set.on || !(p.cards || []).length) return null;
    var on = {}, net = 0, buys = [], seen = set.seen || {};
    p.cards.forEach(function (c) { on[c.name] = 1; });
    (p.txns || []).forEach(function (t) {
      if (!t || !t.card || !on[t.card] || t.date > p.today) return;
      if (t.date > set.on) net -= t.amount;
      if (t.amount > 0 && !t.pay && !t.skip && !CHARGE.test(t.merchant || "")) buys.push(t);
    });
    buys.sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; });
    var last = buys[0] || null, upto = read && read < p.today ? read : p.today, from = last ? last.date : set.on;
    var days = from < upto ? Math.round(gap(from, upto)) : 0, old = !!read && gap(read, p.today) > 3;
    var fresh = buys.filter(function (t) { return t.date > set.on && t.date >= add(p.today, -14) && !seen[t.id]; });
    // how long the run was before the oldest purchase nobody has seen yet
    var first = fresh[fresh.length - 1], before = first && buys.filter(function (t) { return t.date < first.date; })[0];
    var due = owed(p.cards);
    var mark = old || fresh.length ? 0 : MARKS.filter(function (m) { return days >= m && days < m + 7; })[0] || 0;
    return {
      since: set.on, days: days, last: last, old: old, read: read || null, fresh: fresh, ran: before ? Math.round(gap(before.date, first.date)) : 0,
      mark: mark, id: "off:" + mark + ":" + from,
      down: net, owed: due, start: due != null ? Math.max(0, due + net) : null,
    };
  }
  // A card payment that leaves bills, basics and the floor alone. n = now().
  // Purchases since payday are held back already. On top of those it uses half
  // of what is safe to set aside, and never more than is owed.
  function canPay(p, n) {
    var cards = p.cards || [];
    if (!cards.length || !n || n.horizon === "month" || !n.makesIt) return null;
    if ((p.txns || []).some(function (t) { return t && t.card && t.pay && t.date >= n.period.start && t.date <= p.today; })) return null;
    var planned = 0;
    (n.due || []).forEach(function (d) { if (d.card) planned += d.cents; });
    var due = owed(cards), extra = due == null ? 0 : Math.max(0, Math.min(Math.floor((n.safe || 0) / 2), due - planned - n.onCards));
    var cents = n.onCards + extra;
    if (due == null || cents < due - planned) cents = Math.floor(cents / 500) * 500;
    return cents >= 500 ? { cents: cents, all: due != null && cents + planned >= due, planned: planned, card: cards.length === 1 ? cards[0].name : null } : null;
  }

  /* ---------------- pay advances ---------------- */
  // Money taken early that comes out of the next check. { cents, name, date }
  var APPS = [[/\bmypay\b/i, "MyPay"], [/\bdave\b/i, "Dave"], [/\bearn ?in\b/i, "EarnIn"], [/\bbrigit\b/i, "Brigit"], [/\bcleo\b/i, "Cleo"], [/\bklover\b/i, "Klover"], [/\bfloat ?me\b/i, "FloatMe"]];
  function advance(p) {
    var today = p.today, from = add(today, -35), best = null;
    APPS.forEach(function (a) {
      var ev = [];
      (p.income || []).forEach(function (e) {
        if (e && e.date >= from && e.date <= today && e.amount >= 1000 && a[0].test(e.source || "")) ev.push([e.date, 0, e.amount]);
      });
      if (!ev.length) return;
      (p.txns || []).forEach(function (t) {
        if (!t || t.card || !(t.amount > 0) || t.date < from || t.date > today || !a[0].test(t.merchant || "") || /\bfee\b|\btip\b/i.test(t.merchant || "")) return;
        ev.push([t.date, 1, t.amount]);
      });
      ev.sort(function (x, y) { return x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : x[1] - y[1]; });
      var open = 0, since = null;
      ev.forEach(function (x) {
        if (!x[1]) { open += x[2]; since = x[0]; }
        else if (x[2] >= open * 0.3) open = Math.max(0, open - x[2]);
      });
      // a check that has already come in without a visible repayment settled it
      if (since && (p.income || []).some(function (e) { return e && !e.isTransfer && e.date > since && gap(e.date, today) >= 3 && e.amount >= (p.check || Infinity) * 0.5 && !a[0].test(e.source || ""); })) open = 0;
      if (open >= 1000 && (!best || open > best.cents)) best = { cents: open, name: a[1], date: since };
    });
    return best;
  }

  /* ---------------- changing what an account is ---------------- */
  // d is the whole store. Rows already here move with the account.
  function setRole(d, name, role, now) {
    var bank = "", stone = function (id) { return id + "@" + now; };
    (((d.settings || {}).bankLinks) || []).forEach(function (l) { ((l && l.accounts) || []).forEach(function (a) { if (a && a.name === name) bank = (l.institution && l.institution.name) || ""; }); });
    var counts = role === "credit" && !secured(name, bank) && !LOAN.test(name), goT = [], goI = [], moved = [], seen = Object.assign({}, d.sfSeen);
    var txns = (d.txns || []).map(function (t) {
      if (!t) return t;
      var x;
      if (counts && t.account === name) {
        x = Object.assign({}, t, { card: name, isTransfer: 1, _m: now });
        delete x.account;
        if (t.isTransfer) x.skip = 1;
        return x;
      }
      if (t.card === name && !counts) {
        if (role === "bank" && !t.pay) {
          x = Object.assign({}, t, { account: name, isTransfer: t.skip ? 1 : 0, _m: now });
          delete x.card; delete x.skip;
          return x;
        }
        goT.push(t.id);
        delete seen[t.id];
        return null;
      }
      return t;
    }).filter(Boolean);
    var income = (d.income || []).filter(function (e) {
      if (!counts || !e || e.account !== name) return true;
      goI.push(e.id);
      moved.push(row({ id: String(e.id).replace(/^sf-/, ""), date: e.date, cents: e.amount, label: e.source, kind: "income", account: name }, null, now));
      return false;
    });
    var del = d.deleted || {}, map = {};
    map[name] = role;
    return Object.assign({}, d, {
      txns: txns.concat(moved), income: income, sfSeen: seen, sfMap: Object.assign({}, d.sfMap, map),
      deleted: { txns: (del.txns || []).concat(goT.map(stone)).slice(-1000), income: (del.income || []).concat(goI.map(stone)).slice(-1000) },
    });
  }

  /* ---------------- the same bank connected twice ---------------- */
  function key(l) {
    return (l.provider || "") + "|" + norm((l.institution || {}).name) + "|" + ((l.accounts || []).map(function (a) { return a.name + "~" + (a.mask || ""); }).sort().join(","));
  }
  // The newer copies of a bank that is already connected.
  function twins(links) {
    var first = {}, out = [];
    (links || []).slice().sort(function (a, b) { return (a.connectedAt || 0) - (b.connectedAt || 0); }).forEach(function (l) {
      if (!l || !(l.accounts || []).length) return;
      var k = key(l);
      if (!first[k]) first[k] = l;
      else if (first[k].connectionId !== l.connectionId) out.push(l);
    });
    return out;
  }
  // Account names only this connection has. Anything another connection still
  // covers keeps its entries when this one is removed.
  function only(links, cid) {
    var mine = {}, other = {};
    (links || []).forEach(function (l) {
      ((l && l.accounts) || []).forEach(function (a) { if (a && a.name) (l.connectionId === cid ? mine : other)[a.name] = 1; });
    });
    Object.keys(other).forEach(function (n) { delete mine[n]; });
    return mine;
  }

  /* ---------------- entries an older build lost ---------------- */
  // Removing one of two identical connections used to erase what both had
  // brought in, and half of those rows were marked as copies, so they never
  // came back. A purge leaves many deletions with one timestamp; deletions a
  // person made after it are left alone.
  function purgeTime(d) {
    var n = {}, last = 0, del = (d || {}).deleted || {};
    (del.txns || []).concat(del.income || []).forEach(function (s) {
      var a = String(s).split("@");
      if (a[0].indexOf("sf-") !== 0 || !+a[1]) return;
      // one purge can straddle a millisecond or two
      var t = Math.floor(+a[1] / 50);
      n[t] = (n[t] || 0) + 1;
      if (n[t] >= 10) last = Math.max(last, +a[1]);
    });
    return last;
  }
  // -> { feedRowId: 1 } for feed rows marked as imported that are not here
  function lost(d, feed) {
    var T = purgeTime(d), out = {};
    if (!T || !(feed || []).length) return out;
    var have = {}, at = {}, del = d.deleted || {}, seen = d.sfSeen || {}, by = {};
    var note = function (e, label) {
      have[e.id] = 1;
      var k = (e.account || e.card) + "|" + Math.abs(e.amount) + "|" + norm(label);
      (by[k] = by[k] || []).push(e.date);
    };
    (d.txns || []).forEach(function (t) { if (t && (t.account || t.card)) note(t, t.merchant); });
    (d.income || []).forEach(function (e) { if (e && e.account) note(e, e.source); });
    (del.txns || []).concat(del.income || []).forEach(function (s) { var a = String(s).split("@"); at[a[0]] = Math.max(at[a[0]] || 0, +a[1] || 0); });
    feed.forEach(function (r) {
      var id = "sf-" + (r && r.id);
      if (!r || !r.id || !r.date || r.pending || !seen[id] || have[id] || (at[id] || 0) > T + 50) return;
      var twin = (by[r.account + "|" + r.cents + "|" + norm(r.label)] || []).some(function (x) { return gap(x, r.date) <= 2; });
      if (!twin) out[r.id] = 1;
    });
    return out;
  }

  root.StashCredit = {
    isCard: isCard, secured: secured, cards: cards, owedIn: owedIn, ask: ask, row: row, view: view, payments: payments, fresh: fresh, owed: owed, quit: quit, canPay: canPay,
    advance: advance, setRole: setRole, twins: twins, only: only, purgeTime: purgeTime, lost: lost,
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
