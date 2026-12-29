/* 401(k) money: accounts, pay stubs, the match and what taking it out costs. */
(function (root) {
  root.runLaterTests = function (L, PL) {
    var log = [], pass = 0, fail = 0;
    var eq = function (name, got, want) {
      var ok = JSON.stringify(got) === JSON.stringify(want);
      ok ? pass++ : fail++;
      log.push([ok ? "pass" : "fail", name + (ok ? "" : " got " + JSON.stringify(got) + " want " + JSON.stringify(want))]);
    };
    /* accounts */
    eq("retirement accounts", ["ACME 401(k) Plan", "ACME 401K", "Roth IRA", "Thrift Savings Plan", "TSP", "403(b)", "457b", "Company Savings Plan", "City Pension", "ACME SAVINGS AND INVESTMENT PLAN", "Profit Sharing", "Rollover", "Retirement Savings"].filter(function (n) { return !L.isLater(n); }), []);
    eq("money to use now", ["High Yield Savings", "Brokerage", "Vacation", "Savings ··4010", "Checking 4571", "Money Market", "HSA", "529 College Savings Plan", "Simple Checking", "Traditional Savings", "Savings 457", "Virginia Savings", "Savings Account"].filter(function (n) { return L.isLater(n); }), []);
    eq("the person can say so", [L.isLater("Roth IRA", { "Roth IRA": 0 }), L.isLater("Plan 7", { "Plan 7": 1 })], [false, true]);
    eq("later money leaves the savings balance", L.anchor({ cents: 1900000, inv: 1850000, later: 1840000, laterInv: 1840000, _ts: 1 }), { cents: 60000, inv: 10000, later: 1840000, laterInv: 1840000, _ts: 1 });
    eq("a 401(k) alone is not a savings account", L.anchor({ cents: 1840000, inv: 0, later: 1840000, only: 1 }), undefined);
    eq("the account list loses them too", L.anchor({ cents: 300, inv: 0, later: 200, laterInv: 0, names: ["Roth IRA"], list: [["Roth IRA", 200], ["Savings", 100]] }).list, [["Savings", 100]]);
    eq("an odd choice is asked about again", [L.doubt(["My Bank account"], { "My Bank account": 1 }), L.doubt(["My Bank account"], { "My Bank account": 2 }), L.doubt(["Roth IRA"], { "Roth IRA": 1 }), L.doubt(["Roth IRA"], {})], [["My Bank account"], [], [], []]);
    eq("transfers to a retirement place add to the typed balance", L.view({ today: "2026-11-14", settings: { later: { bal: { cents: 100000, at: "2026-11-01" } } }, sent: function (d) { return d ? 5000 : 9000; } }).bal, { cents: 105000, live: false, est: true, asOf: "2026-11-01" });
    eq("they show without a typed balance", L.view({ today: "2026-11-14", settings: {}, sent: function () { return 9000; } }).bal.cents, 9000);
    eq("others are untouched", L.anchor({ cents: 5, inv: 1 }), { cents: 5, inv: 1 });
    if (PL) {
      var sv = PL.saved({ txns: [], categories: [], settings: { savingsAnchor: L.anchor({ cents: 1845000, inv: 1840000, later: 1840000, laterInv: 1840000 }) } });
      eq("set aside leaves it out", [sv.total, sv.ready, sv.invested], [5000, 5000, 0]);
    }

    /* pay stubs: columns are this check then the year so far */
    var stub = function (t) { return L.readStub(t, "2026-11-14"); };
    var A = stub("ACME FOODS LLC   Earnings Statement\nPeriod Ending: 11/07/2026\nPay Date: 11/13/2026\nEarnings rate hours this period year to date\nRegular 26.25 80.00 2,100.00 46,200.00\nGross Pay $2,100.00 46,200.00\nDeductions Statutory\nFederal Income Tax -128.40 2,824.80\nSocial Security Tax -130.20 2,864.40\nOther\n401(K) -63.00* 1,386.00\nMedical -58.40* 1,284.80\nNet Pay $1,680.00\nOther Benefits and Information this period total to date\n401(K) Match 63.00 1,386.00\n* Excluded from federal taxable wages");
    eq("a common stub", A, { gross: 210000, mine: 6300, job: 6300, net: 168000, on: "2026-11-13", found: true });
    eq("a section for what the job pays", stub("Current YTD\nTotal Gross 1,850.00 40,700.00\nEmployee Deductions\n401k Pre-Tax 92.50 2,035.00\nRoth 401k 18.50 407.00\nEmployer Contributions\n401k 46.25 1,017.50\nNet Pay 1,402.11 30,846.42"), { gross: 185000, mine: 11100, job: 4625, net: 140211, on: "2026-11-14", found: true });
    eq("misread letters", stub("Gross Earnings 2,100.00\n4O1(k) 63.00 1,386.00\nER 40l(k) 31.50 693.00\nNet Pay 1,680.00").mine + stub("Gross Earnings 2,100.00\n4O1(k) 63.00 1,386.00\nER 40l(k) 31.50 693.00").job, 6300 + 3150);
    eq("loans and taxable wages are not savings", stub("Gross Pay 2,100.00\n401k Loan 45.00 990.00\nRetirement Taxable Wages 2,037.00\nNet Pay 1,700.00"), { gross: 210000, mine: 0, job: 0, net: 170000, on: "2026-11-14", found: false });
    eq("numbers on the next line", stub("Gross Pay\n$2,100.00\n401(k)\n63.00\nNet Pay\n$1,680.00"), { gross: 210000, mine: 6300, job: 0, net: 168000, on: "2026-11-14", found: true });
    eq("columns side by side", stub("Gross Pay 1,194.50 Medical 22.00\nHourly 980.00 Roth 401(k) 35.84\n401(k) 10.00 401(k) Match 20.00\nNet Pay $1,003.77"), { gross: 119450, mine: 4584, job: 2000, net: 100377, on: "2026-11-14", found: true });
    eq("nothing this check but some this year", stub("Gross Pay 2,100.00 4,200.00\n401(k) 0.00 63.00").mine, 0);
    eq("a receipt is not a pay stub", [stub("CORNER MARKET\nTotal 23.10"), stub("")], [null, null]);

    /* the match. $2,100 every two weeks is $54,600 a year */
    var view = function (l, more) { return L.view(Object.assign({ today: "2026-11-14", settings: { paycheck: { schedule: "biweekly", amount: 168000 }, later: l }, days: function () { return 1; } }, more)); };
    var base = { gross: 210000, mine: 6300, job: 6300, pay: 168000, on: "2026-11-13" };
    eq("nothing without a stub or a balance", view(undefined), { has: false, checks: 26 });
    eq("asks for the top of the match", [view(base).pct, view(base).match], [3, { state: "ask-top" }]);
    eq("one percent more", view(Object.assign({ upTo: 4 }, base)).match, { state: "gap", upTo: 4, gap: 1, more: 2100, cost: 1848, adds: 2100, year: 54600 });
    var sh = view(Object.assign({}, base, { gross: 200000, mine: 4000, job: 4000, upTo: 5, safe: 1 })).match;
    eq("safe harbor from 2% to 5% adds 2% more", [sh.gap, sh.more, sh.adds, sh.year, sh.safe], [3, 6000, 4000, 104000, true]);
    eq("safe harbor from 4% adds the last half", view(Object.assign({}, base, { gross: 200000, mine: 8000, job: 7000, upTo: 5, safe: 1 })).match.adds, 1000);
    eq("safe harbor from nothing", view(Object.assign({}, base, { gross: 200000, mine: 0, job: 0, upTo: 5, safe: 1 })).match.adds, 8000);
    eq("safe harbor at 5% is all of it", view(Object.assign({}, base, { gross: 200000, mine: 10000, job: 8000, upTo: 5, safe: 1 })).match.state, "full");
    eq("a stub can call it safe harbor", stub("Gross Pay 2,000.00\n401k 40.00 880.00\nSafe Harbor Match 40.00 880.00\nNet Pay 1,600.00").job, 4000);
    eq("half matches are seen on the stub", view(Object.assign({}, base, { job: 3150, upTo: 6 })).match.adds, 3150);
    eq("the whole match", view(Object.assign({ upTo: 3 }, base)).match, { state: "full", upTo: 3 });
    eq("past the match keeps its rate", view(Object.assign({}, base, { mine: 12600, job: 6300, upTo: 3 })).match.state, "full");
    eq("not in the plan yet", [view(Object.assign({}, base, { mine: 0, job: 0 })).match.state, view(Object.assign({}, base, { mine: 0, job: 0, rate: 0.5, upTo: 4 })).match.adds], ["ask-rate", 4200]);
    eq("no match and not sure", [view(Object.assign({ upTo: 0 }, base)).match.state, view(Object.assign({ upTo: -1 }, base)).match.state], ["none", "unsure"]);
    var raised = view(Object.assign({ upTo: 4 }, base, { pay: 160000 }));
    eq("a raise moves it all", [raised.gross, raised.mine, raised.pct, raised.moved, raised.stale, raised.match.adds], [220500, 6615, 3, true, false, 2205]);
    eq("a new stub is due after a big change or a long time", [view(base).stale, view(Object.assign({}, base, { pay: 90000 })).stale, view(base, { days: function () { return 220; } }).stale], [false, true, true]);
    eq("a typed balance grows by each check", view(Object.assign({ bal: { cents: 1000000, at: "2026-10-01" } }, base), { paydays: function () { return 3; } }).bal, { cents: 1037800, live: false, est: true, asOf: "2026-10-01" });
    eq("a synced balance wins", L.view({ today: "2026-11-14", settings: { laterAnchor: { cents: 5, asOf: "x" }, later: { bal: { cents: 9 } } } }).bal, { cents: 5, live: true, asOf: "x" });

    /* the Saver's Match. The IRS example: $63,000 together is 14% */
    eq("full match", L.savers(2000000, 200000, "single"), { pct: 50, now: 100000, most: 100000 });
    eq("the IRS example", [L.savers(6300000, 200000, "couple").now, L.savers(6300000, 100000, "couple").now], [28000, 14000]);
    eq("shrinks for one person", L.savers(3000000, 200000, "single").pct, 19);
    eq("ends", [L.savers(3550000, 1, "single"), L.savers(7100000, 1, "couple"), L.savers(2000000, 1)], [null, null, null]);

    /* tax and taking it out */
    eq("tax rates", [L.rate(1500000, "single"), L.rate(2500000, "single"), L.rate(5460000, "single"), L.rate(9000000, "single"), L.rate(9000000, "couple"), L.rate(0)], [0, 0.1, 0.12, 0.22, 0.12, 0.12]);
    eq("what $1,000 leaves", L.early(100000, 0.12), 78000);
    return { pass: pass, fail: fail, log: log };
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
