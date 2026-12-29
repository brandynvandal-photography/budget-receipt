/* insights tests: pay cycles, the shared money basis, the map and the KPIs.
   All data is invented. Runs in node and in the in-app self-check. */
(function (root) {
  "use strict";
  function runInsightTests(I, C) {
    var pass = 0, fail = 0, log = [];
    function ok(name, cond, detail) {
      if (cond) { pass++; log.push(["ok", name]); }
      else { fail++; log.push(["fail", name + (detail ? "  [" + detail + "]" : "")]); }
    }
    function eq(name, got, want) { ok(name, JSON.stringify(got) === JSON.stringify(want), "got " + JSON.stringify(got) + " want " + JSON.stringify(want)); }
    var cats = [
      { id: "rent", name: "Rent", class: "NEED" }, { id: "gro", name: "Groceries", class: "NEED" },
      { id: "dine", name: "Food & drinks", class: "WANT" }, { id: "bills", name: "Bills", class: "BILL" },
      { id: "emg", name: "Emergency fund", class: "SAVING" },
    ];
    var n = 0;
    function tx(date, dollars, cat, merchant) { return { id: "t" + ++n, date: date, amount: C.c(dollars), categoryId: cat, merchant: merchant || "Shop" }; }
    function base(over) {
      var p = {
        today: "2026-11-14", categories: cats, income: [{ id: "i1", date: "2026-11-07", amount: C.c(1680) }],
        txns: [], availableNow: C.c(1000), savedTotal: C.c(500), totalCushion: C.c(1500), burn: C.c(900),
        settings: { balanceFloor: C.c(200), targetRunway: 3, paycheck: { payDate: "2026-11-07", schedule: "biweekly" },
          commitments: [{ id: "a", name: "Phone", amount: C.c(65), dueDay: 18 }, { id: "b", name: "Rent", amount: C.c(300), dueDay: 3 }] },
      };
      Object.keys(over || {}).forEach(function (k) { p[k] = over[k]; });
      return p;
    }

    /* paydays */
    eq("payday survives a clock change", C.nextPayday("2026-10-17", "biweekly", "2026-11-03"), "2026-11-14");
    eq("payday survives a spring clock change", C.nextPayday("2026-02-27", "biweekly", "2026-03-14"), "2026-03-27");
    eq("payday today is today", C.nextPayday("2026-11-07", "biweekly", "2026-11-21"), "2026-11-21");
    eq("an anchor in the future steps back", C.nextPayday("2026-12-05", "biweekly", "2026-11-10"), "2026-11-21");
    eq("paid on the 31st means the 28th in February", C.nextPayday("2026-01-31", "monthly", "2026-02-10"), "2026-02-28");
    eq("last payday", I.lastPayday("2026-11-07", "biweekly", "2026-11-14"), "2026-11-07");
    eq("last payday on payday", I.lastPayday("2026-11-07", "biweekly", "2026-11-21"), "2026-11-21");
    eq("cycle around today", I.periodAt(base().settings, "2026-11-14", true), { mode: "cycle", start: "2026-11-07", end: "2026-11-21" });
    eq("month without a payday", I.periodAt({}, "2026-12-14", true), { mode: "month", start: "2026-12-01", end: "2027-01-01" });

    /* bills */
    eq("a bill due today is still held", I.dues([{ id: "x", name: "X", amount: 100, dueDay: 14 }], "2026-11-14", "2026-12-01").length, 1);
    eq("day 31 lands on the 30th in November", I.dues([{ id: "x", name: "X", amount: 100, dueDay: 31 }], "2026-11-14", "2026-12-01")[0].date, "2026-11-30");

    /* the one basis */
    var a = I.now(base());
    eq("paces to payday", [a.horizon, a.days, a.payEnd], ["pay", 7, "2026-11-21"]);
    eq("free = bank - floor - bills due", a.free, C.c(1000 - 200 - 65));
    eq("per day", a.perDay, Math.floor(C.c(735) / 7));
    var late = I.now(base({ today: "2026-11-28", settings: Object.assign({}, base().settings, { paycheck: { payDate: "2026-11-21", schedule: "biweekly" } }) }));
    eq("rent due next month but before payday is held", late.held, C.c(300));
    var payday = I.now(base({ today: "2026-11-21" }));
    eq("on payday the horizon is the next payday", [payday.horizon, payday.days, payday.period.start], ["pay", 14, "2026-11-21"]);
    var nobank = I.now(base({ availableNow: null, txns: [tx("2026-11-10", 100, "gro")] }));
    eq("no bank falls back to the month", [nobank.horizon, nobank.free], ["month", C.c(1680 - 100 - 65)]);
    var free = I.now(base({ settings: { incomeMode: "freelance", balanceFloor: 0 } }));
    eq("freelance paces the month", [free.horizon, free.days, free.nextPay], ["free", 17, null]);
    var nopay = I.now(base({ availableNow: C.c(100), income: [{ id: "i", date: "2026-11-02", amount: C.c(3000) }], txns: [tx("2026-11-03", 300, "gro")], settings: {} }));
    eq("a bank without a payday still means the bank", [nopay.horizon, nopay.free, nopay.safe], ["free", C.c(100), 0]);

    /* fixed costs seen before are held until they are paid */
    var rentAt = function (day, more) {
      var t = [];
      ["2026-08", "2026-09", "2026-10"].forEach(function (m) { t.push(tx(m + "-" + day, 1500, "rent", "Rent"), tx(m + "-09", 60, "bills", "Power")); });
      return t.concat(more || []);
    };
    var plain = { balanceFloor: 0, paycheck: { payDate: "2026-11-07", schedule: "biweekly" } };
    var h = function (over) { return I.now(base(Object.assign({ settings: plain }, over))).held; };
    eq("late rent is held before it lands", h({ txns: rentAt("28", [tx("2026-11-09", 60, "bills")]) }), C.c(1500));
    eq("paid rent is not held again", h({ txns: rentAt("01", [tx("2026-11-01", 1500, "rent"), tx("2026-11-09", 55, "bills")]) }), 0);
    eq("rent on the 1st is held when payday is after it", h({ today: "2026-11-28", txns: rentAt("01", [tx("2026-11-01", 1500, "rent"), tx("2026-11-09", 60, "bills")]) }), C.c(1500));
    eq("rent typed in by hand counts once", h({ txns: rentAt("28", [tx("2026-11-09", 60, "bills")]), settings: Object.assign({ commitments: [{ id: "r", name: "Rent", amount: C.c(1500), dueDay: 28 }] }, plain) }), C.c(1500));
    ok("nothing logged reads as empty", I.now(base({ availableNow: null, income: [], txns: [] })).empty);

    /* pace */
    var paced = I.now(base({ txns: [tx("2026-11-03", 1500, "rent"), tx("2026-11-08", 140, "gro"), tx("2026-11-09", 140, "dine")] }));
    eq("rent is not a daily pace", Math.round(paced.pace), C.c(20));
    eq("end = free - pace to payday", paced.end, C.c(735 - 140));
    ok("money that lasts has no run-out day", paced.makesIt && paced.runsOut === null);
    ok("safe to stash stays inside what is left over", paced.safe > 0 && paced.safe <= paced.end && paced.safe % 2500 === 0);
    var tight = I.now(base({ availableNow: C.c(325), txns: [tx("2026-11-08", 280, "gro")] }));
    eq("tight week runs out on a real day", [tight.makesIt, tight.runsOut, tight.safe], [false, "2026-11-17", 0]);
    var asked = C.simpleVerdict(500, tight.engine.left, tight.engine.projected, tight.engine.perDay, 0.7, tight.engine.ctx);
    ok("no green for a want when the money runs out", asked.verdict !== "GREEN", asked.verdict + " " + asked.reason);
    var fine = C.simpleVerdict(2000, paced.engine.left, paced.engine.projected, paced.engine.perDay, 0.9, paced.engine.ctx);
    eq("a small want is green in a steady cycle", fine.verdict, "GREEN");
    var under = I.now(base({ availableNow: C.c(240) }));
    eq("below the floor and bills is negative", under.free, C.c(-25));
    eq("negative free runs out today", under.runsOut, "2026-11-14");
    eq("nothing is safe to stash when short", under.safe, 0);

    /* map */
    var p1 = base({ txns: [tx("2026-11-06", 999, "gro"), tx("2026-11-08", 140, "gro"), tx("2026-11-09", 40, "dine"), tx("2026-11-10", 100, "emg"), tx("2026-11-10", 30, "zzz"), tx("2026-11-12", 25, "gro"), tx("2026-11-13", -5, "bills")] });
    var m1 = I.map(p1, I.now(p1));
    eq("map covers this cycle only", m1.spent, C.c(140 + 25 + 40 + 100 + 30));
    eq("map adds up to the bank plus what went out", m1.total, C.c(1000 + 335));
    eq("map names its parts", m1.parts.map(function (x) { return x.key; }), ["free", "held", "floor", "gro", "_stash", "dine", "_un"]);
    var m2 = I.map(base({ availableNow: C.c(240) }), under);
    eq("a short bank shows only money that exists", [m2.total, m2.short], [C.c(240), C.c(25)]);
    var m3 = I.map(p1, I.now(p1), "2026-10");
    eq("a past month stands alone", [m3.past, m3.total], [true, 0]);
    var r = I.blocks(m1.parts, 300, 400);
    eq("every part gets a block", r.length, m1.parts.length);
    ok("blocks fill the box", Math.abs(r.reduce(function (s, b) { return s + b.w * b.h; }, 0) - 120000) < 1);
    ok("blocks stay inside the box", r.every(function (b) { return b.x > -0.01 && b.y > -0.01 && b.x + b.w < 300.01 && b.y + b.h < 400.01; }));
    ok("a bigger amount is a bigger block", r.every(function (b, i) { return !i || r[i - 1].w * r[i - 1].h >= b.w * b.h - 0.01; }));
    eq("no parts means no blocks", I.blocks([], 300, 400), []);

    /* usual: three past cycles at the same point */
    var hist = [tx("2026-09-20", 1, "gro")];
    ["2026-09-26", "2026-10-10", "2026-10-24"].forEach(function (s) {
      hist.push(tx(I.addDays(s, 2), 50, "dine"), tx(I.addDays(s, 11), 400, "dine")); // the day-11 one is later than today's point
    });
    var p2 = base({ txns: hist.concat([tx("2026-11-08", 73, "dine")]) }), up = I.above(p2, I.now(p2));
    eq("usual compares the same point in the cycle", [up.usual, up.over], [C.c(50), C.c(23)]);
    var p3 = base({ txns: [tx("2026-11-01", 20, "dine"), tx("2026-11-08", 73, "dine")] });
    eq("no usual without two past cycles", I.byCategory(p3, I.now(p3).period, "2026-11-15")[0].usual, null);
    eq("nothing above usual without history", I.above(p3, I.now(p3)), null);

    /* repeats, covers, caps, days */
    var cof = [1, 3, 5, 8].map(function (d) { return tx("2026-11-0" + d, 6, "dine", "Coffee Bar #" + d); });
    var p4 = base({ txns: cof.concat([tx("2026-11-04", 90, "gro", "Market"), tx("2026-11-05", 90, "gro", "Market"), tx("2026-11-06", 90, "gro", "Market")]) });
    var rep = I.repeats(p4, I.now(p4));
    eq("small repeat stops add up", [rep.times, rep.cents, rep.each], [4, C.c(24), C.c(6)]);
    eq("two visits are not a habit", I.repeats(base({ txns: cof.slice(0, 2) }), a), null);
    var line = I.stashLine(base({ savedTotal: C.c(1499), txns: [tx("2026-10-01", 100, "emg"), tx("2026-11-01", 50, "emg"), tx("2026-11-20", 999, "emg"), tx("2026-11-02", 30, "gro")] }));
    eq("stash line ends at the total on screen", line.map(function (x) { return x.v; }), [C.c(350), C.c(450), C.c(500), C.c(1499)]);
    eq("stash line leaves transfers out", I.stashLine(base({ txns: [tx("2026-10-01", 100, "emg"), tx("2026-11-01", 50, "emg"), Object.assign(tx("2026-11-02", 900, "emg"), { isTransfer: true })] })).map(function (x) { return x.v; }), [C.c(350), C.c(450), C.c(500), C.c(500)]);
    eq("a synced savings balance has no walked-back line", I.stashLine(base({ settings: { savingsAnchor: { cents: 1 } }, txns: [tx("2026-10-01", 100, "emg"), tx("2026-11-01", 50, "emg")] })), []);
    eq("stash line needs two entries", I.stashLine(base({ txns: [tx("2026-11-01", 50, "emg")] })), []);
    eq("stash covers days of normal spending", [I.covers(C.c(500), C.c(900)), I.covers(100, 0)], [16, null]);
    var st = { caps: { dine: { cents: 1000, until: "2026-11-21" } } };
    eq("a cap lapses with its cycle", [I.cap(st, "dine", "2026-11-20"), I.cap(st, "dine", "2026-11-21"), I.cap({}, "dine", "2026-11-20")], [1000, null, null]);
    var ds = I.days(p1, I.now(p1));
    eq("a cycle has 14 days", [ds.length, ds[0].date, ds[13].date], [14, "2026-11-07", "2026-11-20"]);
    eq("bills show on the day they are due", ds[11].due.map(function (x) { return x.name; }), ["Phone"]);
    eq("stashing is not a spending day", ds[3].spent, C.c(30));
    return { pass: pass, fail: fail, log: log };
  }
  root.runInsightTests = runInsightTests;
})(typeof globalThis !== "undefined" ? globalThis : this);
