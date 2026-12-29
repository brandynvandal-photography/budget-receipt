/* Paychecks found in bank deposits. */
(function (root) {
  root.runPaydayTests = function (P, C, I) {
    var log = [], pass = 0, fail = 0;
    var eq = function (name, got, want) {
      var ok = JSON.stringify(got) === JSON.stringify(want);
      ok ? pass++ : fail++;
      log.push([ok ? "pass" : "fail", name + (ok ? "" : " got " + JSON.stringify(got) + " want " + JSON.stringify(want))]);
    };
    var id = 0, ACME = "ACME FOODS INC DES:PAYROLL ID:88123 INDN:SAM";
    var row = function (date, dollars, source, more) { return Object.assign({ id: "i" + ++id, date: date, amount: dollars * 100, source: source || ACME, account: "Checking" }, more); };
    var rows = function (dates, dollars, source) { return dates.map(function (d, i) { return row(d, Array.isArray(dollars) ? dollars[i] : dollars, source); }); };
    var find = function (income, today) { return P.find({ today: today || "2026-11-14", income: income }); };
    var pay = function (f) { return f && [f.main.pay.schedule, f.main.pay.payDate, f.main.pay.amount / 100]; };
    var next = function (f, d) { return C.payNext(f.main.pay, d); };
    var TWO = ["2026-09-25", "2026-10-09", "2026-10-23", "2026-11-06"];

    var acme = find(rows(TWO, 1500));
    eq("every 2 weeks", pay(acme), ["biweekly", "2026-11-06", 1500]);
    eq("names the employer", [acme.main.key, acme.main.name, acme.main.steady], ["acme foods", "Acme Foods", true]);
    eq("every week", pay(find(rows(["2026-10-23", "2026-10-30", "2026-11-06", "2026-11-13"], 400)))[0], "weekly");
    // Aug 15 and Nov 1 fall on weekends so those checks land on the Friday
    var semi = find(rows(["2026-08-14", "2026-09-01", "2026-09-15", "2026-10-01", "2026-10-15", "2026-10-30"], 1500));
    eq("the 1st and 15th", [semi.main.pay.schedule, semi.main.pay.days, next(semi, "2026-11-14"), next(semi, "2026-11-16")], ["semimonthly", [1, 15], "2026-11-15", "2026-12-01"]);
    var end = find(rows(["2026-08-31", "2026-09-15", "2026-09-30", "2026-10-15", "2026-10-30"], 1500), "2026-11-10");
    eq("the 15th and last day", [end.main.pay.days, next(end, "2026-11-16"), next(end, "2027-02-16")], [[15, 31], "2026-11-30", "2027-02-28"]);
    var ssa = find(rows(["2026-08-12", "2026-09-09", "2026-10-14", "2026-11-10"], 1300, "SSA TREAS 310 XXSOC SEC"));
    eq("the second Wednesday with a holiday early", [ssa.main.pay.nth, next(ssa, "2026-11-14"), next(ssa, "2026-12-10")], [[2, 3], "2026-12-09", "2027-01-13"]);
    eq("two are not enough", find(rows(TWO.slice(2), 1500)), null);
    eq("a job that ended goes quiet", find(rows(TWO, 1500), "2026-12-20"), null);
    eq("a split deposit is one check", pay(find(rows(TWO, 1200).concat(rows(TWO, 300)))), ["biweekly", "2026-11-06", 1500]);
    eq("a bonus changes nothing", pay(find(rows(TWO, 1500).concat(row("2026-10-20", 700)))), ["biweekly", "2026-11-06", 1500]);
    eq("a raise counts once it repeats", [pay(find(rows(TWO, [1500, 1500, 1500, 1700])))[2], pay(find(rows(TWO, [1500, 1500, 1700, 1700])))[2]], [1500, 1700]);
    var hourly = find(rows(TWO, [900, 1100, 1000, 1250]));
    eq("hours that vary", [hourly.main.steady, hourly.main.pay.amount / 100], [false, 1000]);
    ["Zelle from Pat", "Online Transfer from SAV", "Amazon Refund", "Dave advance", "MyPay Advance", "Mobile Deposit", "Interest Paid"].forEach(function (s) {
      eq("not pay: " + s, find(rows(TWO, 1500, s)), null);
    });
    eq("not pay: marked as a transfer", find(rows(TWO, 1500).map(function (e) { return Object.assign(e, { isTransfer: 1 }); })), null);
    eq("typed deposits are left alone", find(rows(TWO, 1500).map(function (e) { delete e.account; return e; })), null);
    eq("side work that varies needs longer", find(rows(TWO, [90, 310, 150, 220], "Side Gig")), null);

    /* laid over the settings */
    var yes = { payAuto: { on: 1, key: "acme foods", amount: C.c(1500) }, balanceFloor: 5 };
    var over = P.apply(yes, acme);
    eq("the found check is used", [over.paycheck.payDate, over.monthlyIncome, over.balanceFloor], ["2026-11-06", 325000, 5]);
    eq("nothing is used until a yes", [P.apply({ a: 1 }, acme), P.apply(Object.assign({}, yes, { payAuto: { on: 0, key: "acme foods" } }), acme).paycheck], [{ a: 1 }, undefined]);
    eq("freelance is never switched", [P.ask({ incomeMode: "freelance" }, acme), P.apply(Object.assign({ incomeMode: "freelance" }, yes), acme).paycheck], [null, undefined]);
    eq("asks once", [!!P.ask({}, acme), P.ask({ payAuto: { no: { "acme foods": 1 } } }, acme), P.ask(yes, acme)], [true, null, null]);
    eq("no question when it already matches", P.ask({ paycheck: { payDate: "2026-11-20", schedule: "biweekly", amount: C.c(1500) } }, acme), null);
    eq("a different typed payday is asked about", !!P.ask({ paycheck: { payDate: "2026-11-13", schedule: "biweekly", amount: C.c(1500) } }, acme), true);
    eq("a new job is asked about", !!P.ask(yes, find(rows(TWO, 1500, "Bistro Payroll"))), true);
    eq("says when pay changes", [P.changed(yes, acme), P.changed(yes, find(rows(TWO, [1500, 1500, 1700, 1700])))], [null, { from: 150000, to: 170000 }]);

    /* a second job */
    var both = find(rows(TWO, 1500).concat(rows(["2026-10-30", "2026-10-16", "2026-11-13"], 500, "Bistro Payroll")));
    var two = P.apply(yes, both);
    eq("the next check from either job", [C.payNext(two.paycheck, "2026-11-14"), C.payNext(two.paycheck, "2026-11-21")], ["2026-11-20", "2026-11-27"]);
    eq("both jobs count as income", two.monthlyIncome, 325000 + 108333);
    eq("a side job can be left out", P.apply({ payAuto: { on: 1, key: "acme foods", no: { bistro: 1 } } }, both).paycheck.more, undefined);
    var n = I.now({ today: "2026-11-14", txns: [], income: [], categories: [], availableNow: C.c(500), settings: Object.assign({ targetRunway: 3 }, two) });
    eq("Home paces to it", [n.payEnd, n.payAmount, n.period.start], ["2026-11-20", C.c(1500), "2026-11-13"]);

    /* typed twice a month paydays */
    eq("twice a month never drifts", ["2026-11-02", "2026-11-16", "2027-02-20"].map(function (d) { return C.nextPayday("2026-01-15", "semimonthly", d); }), ["2026-11-15", "2026-12-01", "2027-03-01"]);
    return { pass: pass, fail: fail, log: log };
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
