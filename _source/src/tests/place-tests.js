/* Money sent to savings and investment places. */
(function (root) {
  root.runPlaceTests = function (P, I) {
    var log = [], pass = 0, fail = 0;
    var eq = function (name, got, want) {
      var ok = JSON.stringify(got) === JSON.stringify(want);
      ok ? pass++ : fail++;
      log.push([ok ? "pass" : "fail", name + (ok ? "" : " got " + JSON.stringify(got) + " want " + JSON.stringify(want))]);
    };
    var cats = P.withInvest([{ id: "gro", class: "NEED" }, { id: "gen", class: "WANT" }, { id: "emg", class: "SAVING" }]);
    var id = 0;
    var out = function (label, dollars, more) { return Object.assign({ id: "sf-" + ++id, date: "2026-11-10", amount: dollars * 100, categoryId: "gen", merchant: label, account: "Checking" }, more); };
    var inn = function (label, dollars, more) { return Object.assign({ id: "sf-" + ++id, date: "2026-11-12", amount: dollars * 100, source: label, account: "Checking" }, more); };
    var yes = { fidelity: { as: "inv", name: "Fidelity" } };
    var run = function (o) {
      var v = P.view(Object.assign({ categories: cats, income: [], txns: [] }, o));
      v.saved = P.saved({ txns: v.txns, categories: cats, settings: o.settings, places: o.places, connected: o.connected, after: o.after || function () { return true; } });
      return v;
    };
    var short = function (s) { return [s.total / 100, s.ready / 100, s.invested / 100]; };

    [["Fidelity Investments Transfer", "fidelity"], ["FID BKG SVC LLC MONEYLINE", "fidelity"], ["Fid Bkg Svc Llc", "fidelity"], ["SCHWAB BROKERAGE MONEYLINK", "schwab"], ["VANGUARD BUY INVESTMENT", "vanguard"], ["Robinhood Funds", "robinhood"], ["E*TRADE ACH", "etrade"], ["Coinbase.com", "coinbase"], ["ACH Debit Fidelity", "fidelity"],
      // look-alikes, charges and pay
      ["Fidelity National Title", null], ["Fidelity Bank Mortgage", null], ["Robinhood Gold", null], ["Robinhood Card Payment", null], ["Acorns Subscription", null], ["Coinbase One", null], ["Fidelity Investments Payroll", null], ["Corner Market", null], ["Trade Joes", null], ["", null], [null, null],
    ].forEach(function (x) { var k = P.known(x[0]); eq("place " + x[0], k ? k.key : null, x[1]); });
    eq("a shared label covers one entry", [P.keyOf("Venmo", "a").key, P.keyOf("Online Transfer 12", "b").key, P.keyOf("Zelle To Sam", "c").key], ["r:a", "r:b", "r:c"]);
    eq("a named label covers every entry", P.keyOf("Harbor Credit Union 881", "a").key, "l:harbor credit union");
    eq("investments is added once", P.withInvest(cats).length, cats.length);
    eq("emergency fund stays the first savings category", cats.find(function (c) { return c.class === "SAVING"; }).id, "emg");

    var none = { txns: [out("Corner Market", 20, { categoryId: "gro" })], income: [inn("Payroll", 900)] };
    var same = run(none);
    eq("nothing to do returns the same lists", [same.txns === none.txns, same.income === none.income], [true, true]);

    var a = run({ txns: [out("Fid Bkg Svc Llc Moneyline", 200)], income: [inn("Fid Bkg Svc Llc Moneyline", 50)] });
    eq("before an answer it is not spending", a.txns[0].isTransfer, 1);
    eq("before an answer it is not income", a.income[0].isTransfer, 1);
    eq("before an answer nothing is saved", a.saved.total, 0);
    eq("a transfer the person already counted is left alone", run({ txns: [out("Fidelity Transfer", 20)], xferMap: { "fidelity transfer": "keep" } }).txns[0].isTransfer, undefined);
    eq("a transfer already filed as savings still counts", short(run({ txns: [out("Fidelity Transfer", 20, { categoryId: "emg" })] }).saved), [20, 20, 0]);

    var raw = { txns: [out("Fid Bkg Svc Llc", 200), out("Fidelity Transfer", 100, { isTransfer: 1, categoryId: null })], income: [inn("Fidelity Transfer", 50)], places: yes };
    var before = JSON.stringify(raw), b = run(raw);
    eq("yes counts every label for the place", b.txns.map(function (t) { return [t.categoryId, t.isTransfer, t.amount]; }), [["inv", 0, 20000], ["inv", 0, 10000], ["inv", 0, -5000]]);
    eq("money coming back is not income", b.income.length, 0);
    eq("money coming back lowers savings", short(b.saved), [250, 0, 250]);
    eq("saved entries are never changed", JSON.stringify(raw), before);
    eq("no leaves it out", run({ txns: [out("Fidelity Transfer", 20)], places: { fidelity: { as: "no" } } }).txns[0].isTransfer, 1);
    eq("one entry can be marked alone", run({ txns: [out("Venmo", 20, { id: "x1" }), out("Venmo", 30, { id: "x2" })], places: { "r:x1": { as: "emg" } } }).txns.map(function (t) { return t.categoryId; }), ["emg", "gen"]);
    eq("a category that is gone falls back to investments", run({ txns: [out("Fidelity", 20)], places: { fidelity: { as: "zzz" } } }).txns[0].categoryId, "inv");
    eq("a covered bill is left alone", run({ txns: [out("Fidelity", 20, { billCovered: 1 })], places: yes }).txns[0].categoryId, "gen");
    eq("a hand written entry is left alone", run({ txns: [out("Fidelity", 20, { account: undefined })], places: yes }).txns[0].categoryId, "gen");

    // money back out of an ordinary savings account
    var toSav = function (d, date) { return out("Transfer to Savings", d, { categoryId: "emg", date: date }); }, fromSav = function (d, date, more) { return inn("Transfer from Savings", d, Object.assign({ date: date, isTransfer: 1 }, more)); };
    var rt = run({ txns: [toSav(500, "2026-10-01"), toSav(300, "2026-10-20")], income: [fromSav(600, "2026-10-25")] });
    eq("money back out of savings lowers the stash", [short(rt.saved), rt.income.length], [[200, 200, 0], 0]);
    eq("money that was there before is not a debt", short(run({ txns: [toSav(300, "2026-10-20")], income: [fromSav(600, "2026-10-01")] }).saved), [300, 300, 0]);
    eq("a starting amount can be drawn down", short(run({ settings: { savedStart: 100000 }, income: [fromSav(600, "2026-10-01")] }).saved), [400, 400, 0]);
    eq("no turns it off", short(run({ txns: [toSav(500, "2026-10-01")], income: [fromSav(100, "2026-10-25")], places: { savings: { as: "no" } } }).saved), [500, 500, 0]);
    eq("a deposit counted as income stays income", run({ income: [fromSav(100, "2026-10-25", { isTransfer: 0, xferExempt: 1 })] }).income.length, 1);
    [["Transfer from Chime Savings Account", 1], ["Online Transfer From SAV ...1234", 1], ["Savings to Checking", 1], ["Transfer from Checking", 0], ["Payroll", 0], ["Savings Interest", 0], ["Refund from Save Mart", 0], ["Transfer to Savings", 0]].forEach(function (x) { eq("back out " + x[0], run({ income: [inn(x[0], 10)] }).txns.length, x[1]); });
    var bal = { savingsAnchor: { cents: 90000, inv: 0, asOf: "2026-11-01", _ts: 1 } };
    eq("a synced balance already fell", short(run({ settings: bal, after: function () { return false; }, txns: [toSav(500, "2026-10-01")], income: [fromSav(600, "2026-10-25")] }).saved), [900, 900, 0]);
    // the amount they gave is what is there now
    var now = { savedStart: 500000, savedNow: { cents: 90000, inv: 0, asOf: "2026-10-20", _ts: 1 } }, not = function () { return false; };
    eq("older entries are inside the amount they gave", short(run({ settings: now, after: not, txns: [toSav(500, "2026-10-01"), toSav(40, "2026-10-20")] }).saved), [900, 900, 0]);
    eq("newer entries move it both ways", short(run({ settings: now, after: not, txns: [toSav(50, "2026-10-25")], income: [fromSav(200, "2026-10-28")] }).saved), [750, 750, 0]);
    eq("places count from that day too", short(run({ settings: now, after: not, places: yes, txns: [out("Fidelity", 30, { date: "2026-10-01" }), out("Fidelity", 20, { date: "2026-10-28" })] }).saved), [920, 900, 20]);
    eq("a synced balance beats it", short(run({ settings: Object.assign({}, now, { savingsAnchor: { cents: 1000, asOf: "2026-11-01" } }), after: not }).saved), [10, 10, 0]);
    // a place that is for retirement
    var ret = run({ txns: [out("Fidelity", 200)], income: [inn("Fidelity", 50)], places: { fidelity: { as: "later", name: "Fidelity" } } });
    eq("retirement money is not spending or income or stash", [ret.txns[0].isTransfer, ret.txns[0].later, ret.income[0].isTransfer, ret.income[0].later, ret.saved.total], [1, 1, 1, 1, 0]);

    var start = { savedStart: 100000 };
    eq("added on top of the starting amount", short(run({ txns: [out("Fidelity", 200)], places: yes, settings: start }).saved), [1200, 1000, 200]);
    var inside = { fidelity: { as: "inv", from: "2026-11-11" } };
    eq("already in the starting amount", short(run({ txns: [out("Fidelity", 200), out("Fidelity", 40, { date: "2026-11-20" })], places: inside, settings: start }).saved), [1040, 800, 240]);
    eq("a withdrawal from the starting amount counts", short(run({ income: [inn("Fidelity", 300)], places: inside, settings: start }).saved), [700, 700, 0]);
    eq("taking out more than we saw is not a debt", short(run({ txns: [out("Fidelity", 100)], income: [inn("Fidelity", 500)], places: yes, settings: start }).saved), [1000, 1000, 0]);

    var bal = { savingsAnchor: { cents: 500000, inv: 300000 } };
    eq("a connected place is counted once", short(run({ txns: [out("Fidelity", 200)], places: yes, settings: bal, connected: { fidelity: 1 } }).saved), [5000, 2000, 3000]);
    eq("a place that is not connected adds to a synced balance", short(run({ txns: [out("Fidelity", 200)], places: yes, settings: bal, connected: {} }).saved), [5200, 2000, 3200]);
    eq("an unknown savings label waits for the balance", short(run({ txns: [out("Harbor Savings", 200)], places: { "l:harbor savings": { as: "emg" } }, settings: bal }).saved), [5000, 2000, 3000]);
    eq("an older hand entry is inside the balance", short(run({ txns: [out("Stashed", 25, { account: undefined, categoryId: "emg" })], settings: bal, after: function () { return false; } }).saved), [5000, 2000, 3000]);
    eq("connected reads account and bank names", P.connected([{ institution: { name: "Fidelity" }, accounts: [{ name: "Individual" }, { name: "Cash" }] }, { institution: { name: "Chime" }, accounts: [{ name: "Chime Savings" }] }], { "Individual": "save", "Cash": "bank", "Chime Savings": "save" }), { fidelity: 1 });
    eq("investment accounts by name", ["Fidelity Brokerage", "Roth IRA", "401(k)", "HSA", "Chime Savings", "High Yield Savings", "CD"].map(P.investAccount), [true, true, true, true, false, false, false]);

    var q = { categories: cats, since: "2026-10-01", txns: [out("Fidelity", 200), out("Fid Bkg Svc", 100), out("Robinhood", 50), out("Schwab", 900, { date: "2026-01-01" })] };
    var g = P.ask(q);
    eq("asks about the biggest recent place", [g.key, g.cents, g.times], ["fidelity", 30000, 2]);
    eq("knows when money last moved either way", P.ask(Object.assign({}, q, { income: [inn("Fidelity", 5)] })).end, "2026-11-12");
    eq("asks about the next one after an answer", P.ask(Object.assign({}, q, { places: yes })).key, "robinhood");
    eq("does not ask twice", P.ask(Object.assign({}, q, { places: { fidelity: { as: "no" }, robinhood: { as: "no" } } })), null);

    // the numbers people see
    var counted = run({ txns: [out("Fidelity", 200, { date: "2026-10-10" }), out("Fidelity", 200, { date: "2026-11-10" }), out("Fidelity", 200, { date: "2026-09-10" })], places: yes });
    eq("a savings transfer is never a subscription", I.series({ txns: counted.txns, categories: cats, today: "2026-11-14", settings: {} }).length, 0);
    return { pass: pass, fail: fail, log: log };
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
