/* linking devices: the code, the locked package and what joining keeps (async, node only) */
(function (root) {
  "use strict";
  root.runLinkTests = function (L, S) {
    var pass = 0, fail = 0, log = [];
    function ok(name, cond, detail) {
      if (cond) { pass++; log.push(["ok", name]); }
      else { fail++; log.push(["fail", name + (detail !== undefined ? "  [" + JSON.stringify(detail) + "]" : "")]); }
    }
    var KEYS = { userSecret: "s".repeat(43), vaultKey: "v".repeat(44) }, NOW = 1.8e12;
    function store(over) {
      return Object.assign({ schemaVersion: 13, updatedAt: 50, settingsTs: 40, settings: {}, categories: [{ id: "gro", name: "Groceries" }],
        deleted: { txns: [], income: [] }, txns: [], income: [] }, over);
    }
    var e = function (id, amount, merchant, over) { return Object.assign({ id: id, date: "2026-07-05", amount: amount, merchant: merchant, categoryId: "gro", _m: 5, _c: 5 }, over); };
    var ids = function (l) { return l.map(function (x) { return x.id; }).sort().join(); };
    var bank = function (n) { return { connectionId: "c" + n, provider: "plaid", institution: { name: n } }; };

    /* the code */
    var c = L.newCode();
    ok("code is 16 letters and valid", c.length === 16 && L.valid(c), c);
    ok("code survives being shown and typed back", L.clean(L.pretty(c).toLowerCase()) === c);
    ok("look-alike letters are corrected", L.clean("o0iIlL") === "001111");
    var slips = 0, tries = 0;
    for (var n = 0; n < 200; n++) {
      var x = L.newCode(), at = n % 15, r = x.charAt(at) === "7" ? "8" : "7";
      tries++; if (L.valid(x.slice(0, at) + r + x.slice(at + 1))) slips++;
    }
    ok("one wrong letter is caught", slips === 0, slips + "/" + tries);
    ok("codes don't repeat", (function () { var s = {}; for (var i = 0; i < 500; i++) s[L.newCode()] = 1; return Object.keys(s).length === 500; })());

    /* joining */
    var theirs = store({ settings: { balanceFloor: 20000, bankLinks: [bank("Alpha")], lock: { enabled: true, hash: "theirs" } },
      txns: [e("t1", 500, "Cafe"), e("sf-a1", 900, "Store")], deleted: { txns: ["t9@123"], income: [] } });
    var mine = store({ settings: { balanceFloor: 0, bankLinks: [bank("Alpha"), bank("Beta")], lock: { enabled: true, hash: "mine" } },
      categories: [{ id: "gro", name: "Groceries" }, { id: "pet", name: "Pets" }, { id: "g2", name: "groceries" }],
      txns: [e("sf-b1", 900, "Store"), e("t2", 700, "Stall"), e("t3", 500, " cafe "), e("t9", 100, "Gone"), e("recbill-1", 65, "Phone"),
        e("t4", 300, "Vet", { categoryId: "pet" }), e("t5", 200, "Deli", { categoryId: "g2" })],
      income: [{ id: "recinc-2026-07", date: "2026-07-01", amount: 1 }, { id: "i1", date: "2026-07-02", amount: 4000, source: "Tips" }] });
    var before = JSON.stringify([theirs, mine]), j = L.join(theirs, mine, KEYS, NOW), d = j.data;
    ok("keeps their entries and only what was typed here", ids(d.txns) === "sf-a1,t1,t2,t4,t5", ids(d.txns));
    ok("typed income comes along and the scheduled one doesn't", ids(d.income) === "i1");
    ok("counts what came along", j.kept === 4, j.kept);
    ok("a category made here comes along", d.categories.some(function (k) { return k.id === "pet"; }));
    ok("a category with the same name is matched", d.txns.filter(function (t) { return t.id === "t5"; })[0].categoryId === "gro");
    ok("their floor wins", d.settings.balanceFloor === 20000);
    ok("the PIN here stays", d.settings.lock.hash === "mine");
    ok("the PIN there isn't copied", !("lock" in L.join(theirs, store(), KEYS, NOW).data.settings));
    ok("their keys are installed", d.settings.relayKeys.userSecret === KEYS.userSecret && d.settings.linked === 1);
    ok("names the banks", j.banks.join() === "Alpha" && j.dropped.join() === "Alpha,Beta" && j.missing.join() === "Beta");
    ok("inputs are untouched", JSON.stringify([theirs, mine]) === before);
    ok("joining from a brand new install works", L.join(theirs, { txns: [], income: [], categories: [], settings: {} }, KEYS, NOW).kept === 0);
    ok("joining twice changes nothing more", L.join(d, mine, KEYS, NOW).kept === 0);

    /* after joining, ordinary sync */
    var later = S.mergeData(Object.assign({}, theirs, { settingsTs: 41 + 5, updatedAt: 60, settings: Object.assign({}, theirs.settings, { balanceFloor: 5000 }) }), d);
    ok("a later change on the first device wins", later.settings.balanceFloor === 5000);
    ok("both stay marked as linked", later.settings.linked === 1);
    ok("entries from both are there", ids(later.txns) === ids(d.txns));
    var w = L.withLock(theirs, null);
    ok("withLock hides the PIN without touching the original", !("lock" in w.settings) && theirs.settings.lock.hash === "theirs");

    /* the locked package */
    return L.seal(c, KEYS, NOW).then(function (p) {
      ok("the package doesn't contain the keys or the code", (p.bearer + p.blob).indexOf(c) < 0 && (p.bearer + p.blob).indexOf("ssss") < 0 && atob(p.blob.split(".")[1]).indexOf("ssss") < 0);
      ok("the address is long enough for the relay", p.bearer.length >= 40);
      return L.derive(c).then(function (k) {
        ok("both devices work out the same address", k.bearer === p.bearer);
        return L.open(k, p.blob, NOW + 6e4).then(function (keys) {
          ok("the right code opens it", JSON.stringify(keys) === JSON.stringify(KEYS));
          return L.open(k, p.blob, NOW + 36e5).then(function () { ok("an old package is refused", false); }, function (er) { ok("an old package is refused", er.message === "link_expired", er.message); });
        });
      }).then(function () { return L.derive(L.newCode()); }).then(function (k2) {
        ok("another code points somewhere else", k2.bearer !== p.bearer);
        return L.open(k2, p.blob, NOW).then(function () { ok("another code can't open it", false); }, function (er) { ok("another code can't open it", er.message === "link_unreadable"); });
      });
    }).then(function () { return { pass: pass, fail: fail, log: log }; });
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
