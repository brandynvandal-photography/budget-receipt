/* Heads up cards: low balance, payday, bills, refunds and the week. */
(function (root) {
  root.runWatchTests = function (W, PD, C, I) {
    var log = [], pass = 0, fail = 0;
    var eq = function (name, got, want) {
      var ok = JSON.stringify(got) === JSON.stringify(want);
      ok ? pass++ : fail++;
      log.push([ok ? "pass" : "fail", name + (ok ? "" : " got " + JSON.stringify(got) + " want " + JSON.stringify(want))]);
    };
    var id = 0, cats = [{ id: "gro", class: "NEED", name: "Groceries" }, { id: "dine", class: "WANT", name: "Food out" }, { id: "rent", class: "NEED", name: "Rent" }, { id: "util", class: "NEED", name: "Utilities" }];
    var tx = function (date, dollars, cat, name, more) { return Object.assign({ id: "s" + ++id, date: date, amount: Math.round(dollars * 100), categoryId: cat, merchant: name, account: "Checking" }, more); };
    // $20 a day for twelve weeks
    var daily = function (to, skip) { var l = []; for (var i = 90; i >= 1; i--) { var d = I.addDays(to, -i); if (!skip || d < skip) l.push(tx(d, 20, "dine", "Stall " + String.fromCharCode(97 + i % 26) + String.fromCharCode(97 + i % 7) + "x")); } return l; };
    var src = function (o) {
      o = o || {}; var today = o.today || "2026-11-14";
      return { today: today, txns: daily(today).concat(o.txns || []), income: o.income || [], categories: cats, availableNow: o.bank == null ? C.c(1000) : o.bank === "none" ? null : C.c(o.bank),
        totalCushion: 0, burn: 0, savedTotal: 0, settings: Object.assign({ balanceFloor: 0, targetRunway: 0, paycheck: { payDate: "2026-11-20", schedule: "biweekly", amount: C.c(800) } }, o.set) };
    };
    var rent = function (dollars, day) { return { commitments: [{ id: "r", name: "Rent", amount: C.c(dollars), dueDay: day }] }; };
    var low = function (o) { var p = src(o); return W.low(p, I.now(p)); };

    /* low balance: Nov 14, $800 on Nov 20 and every 2 weeks after */
    eq("plenty is quiet", low({ bank: 1000, set: rent(500, 25) }), null);
    // 1000 - 6 days + 800 - 11 more days = 1460 on Dec 1
    var w = low({ bank: 1000, set: rent(1600, 1) });
    eq("names the bill after payday", [w.name, w.date, w.short / 100, w.broke], ["Rent", "2026-12-01", 140, true]);
    eq("a fair daily amount that avoids it", w.perDay / 100, 11);
    eq("no daily amount when it would not be fair", low({ bank: 1000, set: rent(1900, 1) }).perDay, 0);
    eq("warns above the floor too", [low({ bank: 1000, set: Object.assign(rent(1300, 1), { balanceFloor: C.c(300) }) })].map(function (x) { return [x.short / 100, x.broke]; })[0], [140, false]);
    eq("everyday spending before payday is Home's job", low({ bank: 60 }), null);
    eq("a bill before payday is named", low({ bank: 300, set: rent(250, 18) }).name, "Rent");
    eq("without a payday it only looks ten days out", [low({ bank: 1000, set: Object.assign(rent(1600, 1), { paycheck: {} }) }), (low({ bank: 1000, set: Object.assign(rent(1600, 20), { paycheck: {} }) }) || {}).name], [null, "Rent"]);
    eq("no bank no warning", low({ bank: "none", set: rent(1600, 1) }), null);
    eq("a check due the same day covers the bill", low({ bank: 600, set: rent(900, 20) }), null);

    /* a check that came early */
    var pay = { payDate: "2026-11-20", schedule: "biweekly", amount: C.c(800), paid: "2026-11-18" };
    var e = I.now(src({ today: "2026-11-18", set: { paycheck: pay } }));
    eq("an early check starts the next cycle", [e.nextPay, e.days, e.period.start], ["2026-12-04", 16, "2026-11-18"]);
    eq("and it stays that way on the day it was due", I.now(src({ today: "2026-11-20", set: { paycheck: pay } })).payEnd, "2026-12-04");
    eq("last cycle's check is not early for this one", I.now(src({ today: "2026-11-14", set: { paycheck: Object.assign({}, pay, { paid: "2026-11-06" }) } })).payEnd, "2026-11-20");
    var plan = { cents: C.c(40), from: "2026-11-06", done: "2026-11-18" };
    eq("a stash made on an early check is not asked for twice", I.planDue({ savePlan: plan }, I.now(src({ today: "2026-11-21", set: { paycheck: pay } }))), null);
    var inc = [{ id: "p", date: "2026-11-19", amount: C.c(790), source: "Acme Payroll", account: "Checking" }, { id: "z", date: "2026-11-20", amount: C.c(800), source: "Zelle from Pat", account: "Checking" }];
    var landed = function (today, more) { return PD.landed({ today: today, income: inc, settings: Object.assign({ paycheck: pay }, more) }); };
    eq("a check in the last three days", landed("2026-11-21"), { date: "2026-11-19", cents: C.c(790), name: "Acme" });
    eq("not after that and not for freelance", [landed("2026-11-24"), landed("2026-11-21", { incomeMode: "freelance" })], [null, null]);

    /* bills */
    var power = function (list) { return list.map(function (x, i) { return tx(["2026-08", "2026-09", "2026-10", "2026-11"][i] + "-12", x, "util", "City Power 00" + i); }); };
    var high = function (list) { var p = src({ txns: power(list) }); return W.high(p, I.now(p)); };
    var h = high([90, 95, 100, 142]);
    eq("a bill well above usual", [h.name, h.usual / 100, h.more / 100], ["City Power 003", 95, 47]);
    eq("a small rise is quiet", high([90, 95, 100, 110]), null);
    eq("needs three to compare", high([90, 95]), null);
    var lateAt = function (today) { var p = src({ today: today, txns: ["2026-08-04", "2026-09-04", "2026-10-04"].map(function (d) { return tx(d, 700, "rent", "Oak Apartments"); }), set: { paycheck: {} } }); return W.late(I.now(p)); };
    eq("a bill that never came out", [lateAt("2026-11-06"), lateAt("2026-11-09").name, lateAt("2026-11-09").was], [null, "Oak Apartments", "2026-11-04"]);

    /* refunds */
    var R = { a: { name: "Target", place: "target", cents: 5400, at: "2026-11-01", on: "2026-11-02", ask: "2026-11-16" } };
    var ref = function (today, txns, income, more) { return W.refunds({ today: today, txns: txns || [], income: income || [], settings: { refunds: Object.assign({}, R, more) } }); };
    eq("still waiting", ref("2026-11-10").map(function (r) { return [r.days, r.got, r.ask]; }), [[8, null, false]]);
    eq("asks after two weeks", ref("2026-11-16")[0].ask, true);
    eq("lands on a card", ref("2026-11-10", [tx("2026-11-08", -54, "gen", "TARGET 00012")])[0].got, { cents: 5400, date: "2026-11-08" });
    eq("lands as a deposit", ref("2026-11-10", [], [{ id: "d", date: "2026-11-08", amount: 5400, source: "Target Refund" }])[0].got.cents, 5400);
    eq("part of it counts", ref("2026-11-10", [tx("2026-11-08", -20, "gen", "Target")])[0].got.cents, 2000);
    eq("not another store or a bigger amount or an older one", [tx("2026-11-08", -54, "gen", "Walmart"), tx("2026-11-08", -80, "gen", "Target"), tx("2026-10-20", -54, "gen", "Target")].map(function (t) { return ref("2026-11-10", [t])[0].got; }), [null, null, null]);
    eq("one refund answers one return", ref("2026-11-10", [tx("2026-11-08", -54, "gen", "Target")], [], { b: Object.assign({}, R.a, { at: "2026-11-03" }) }).filter(function (r) { return r.got; }).length, 1);

    /* the week of Nov 9 seen on Monday Nov 16 */
    var week = function (o) { var p = src(o); return W.recap(p, I.now(p)); };
    var r = week({ today: "2026-11-16" });
    eq("last week next to usual", [r.start, r.cents / 100, r.usual / 100, r.diff, r.days.length], ["2026-11-09", 140, 140, 0, 7]);
    var big = week({ today: "2026-11-17", txns: [tx("2026-11-11", 60, "gro", "Corner Shop")] });
    eq("says what grew", [big.diff / 100, big.moved.name, big.days[2] / 100], [60, "Groceries", 80]);
    eq("bills are not a spending week", week({ today: "2026-11-16", txns: [tx("2026-11-10", 900, "rent", "Oak")] }).diff, 0);
    eq("only early in the week", [week({ today: "2026-11-19" }), week({ today: "2026-11-15" })], [null, null]);
    var quiet = src({ today: "2026-11-16" }); quiet.txns = quiet.txns.filter(function (t) { return t.date < "2026-11-09"; });
    eq("a week with nothing synced says nothing", W.recap(quiet, I.now(quiet)), null);
    return { pass: pass, fail: fail, log: log };
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
