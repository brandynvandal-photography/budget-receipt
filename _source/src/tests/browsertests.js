/* in-browser test harness */
/* In-browser mirror of tests.js (§7). Uses the SAME BudgetCore that the
   app renders with, so a green panel means the shipped app is doing the
   right math. Returns { pass, fail, log } instead of exiting. */
(function (root) {
  "use strict";
  function runTests(C, seed) {
    var pass = 0, fail = 0, log = [];
    function ok(name, cond, detail) {
      if (cond) { pass++; log.push(["ok", name]); }
      else { fail++; log.push(["fail", name + (detail ? "  [" + detail + "]" : "")]); }
    }
    function eq(name, got, want) { ok(name, got === want, "got " + got + " want " + want); }

    var txns = seed.txns, income = seed.income, cats = seed.categories;
    var allMonths = C.monthsWithData(income, txns);

    Object.keys(seed.expected.nets).forEach(function (m) {
      eq("net " + m + " = " + C.fmt(seed.expected.nets[m]),
        C.netForMonth(income, txns, m), seed.expected.nets[m]);
    });
    eq("May flagged red", C.monthIsRed(income, txns, "2026-05"), true);
    eq("June flagged red", C.monthIsRed(income, txns, "2026-06"), true);
    eq("Mar not red", C.monthIsRed(income, txns, "2026-03"), false);
    eq("Apr not red", C.monthIsRed(income, txns, "2026-04"), false);

    allMonths.forEach(function (m) {
      var viaCats = cats.reduce(function (s, cat) { return s + C.spentForEnvelope(txns, m, cat.id); }, 0)
        + C.spentForEnvelope(txns, m, null);
      eq("spend reconciles " + m, viaCats, C.monthSpend(txns, m));
    });

    ok("refund reduces Utilities spend (Jun)",
      C.spentForEnvelope(txns, "2026-06", "util") === seed.expected.utilJuneSpend,
      "got " + C.spentForEnvelope(txns, "2026-06", "util"));

    var deposits = allMonths.map(function (m) { return { month: m, cents: C.monthIncome(income, m) }; });
    var bl = C.baselineIncome(deposits, "DEFAULT");
    eq("baseline safe-to-budget = " + C.fmt(seed.expected.baselineSafe), bl.value, seed.expected.baselineSafe);
    ok("baseline = conservative of avg3 / trailing-low", bl.value === Math.min(bl.avg3, bl.low));

    var burn = C.coreMonthlyBurn(txns, cats, allMonths, "2026-06");
    var rw = C.runwayMonths(seed.settings.liquidCushion, burn);
    ok("runway is a real alarm (< 1 month)", rw > 0 && rw < 1, "runway=" + rw.toFixed(3));

    /* safety net: total-spend burn, earnings-aware, goal-aware (less lenient) */
    var sb = C.spendBurn(txns, cats, allMonths, "2026-06");
    ok("spendBurn counts more than needs-only burn", sb >= burn, "spendBurn=" + sb + " needBurn=" + burn);
    ok("plenty of cushion, healthy income => generous runway",
      C.safetyNetMonths(C.c(12000), C.c(2000), C.c(3000), 3) > 5.5);
    ok("outspending income trims the runway",
      C.safetyNetMonths(C.c(6000), C.c(3000), C.c(1500), 0) < C.safetyNetMonths(C.c(6000), C.c(3000), C.c(3000), 0));
    eq("no spend => infinite when there's a cushion",
      C.safetyNetMonths(C.c(5000), 0, C.c(2000), 3), Infinity);
    ok("a bigger goal reads stricter below target",
      C.safetyNetMonths(C.c(4000), C.c(2000), C.c(2500), 6) < C.safetyNetMonths(C.c(4000), C.c(2000), C.c(2500), 1));

    /* payday: next check on/after today, days until */
    eq("biweekly payday steps to the next cycle",
      C.nextPayday("2026-07-03", "biweekly", "2026-07-14"), "2026-07-17");
    eq("payday today counts as today",
      C.nextPayday("2026-07-14", "weekly", "2026-07-14"), "2026-07-14");
    eq("monthly payday keeps the day-of-month",
      C.nextPayday("2026-06-25", "monthly", "2026-07-14"), "2026-07-25");
    eq("days until a future payday", C.daysUntil("2026-07-17", "2026-07-14"), 3);
    eq("days until floors at zero for past dates", C.daysUntil("2026-07-01", "2026-07-14"), 0);
    /* balance floor: purchase that dips under the floor is RED/bank */
    eq("dropping under the balance floor => RED/bank",
      C.simpleVerdict(C.c(300), C.c(2000), C.c(1500), C.c(40), 1, { bank: C.c(500), floor: C.c(250) }).reason, "bank");
    ok("staying above the floor is fine",
      C.simpleVerdict(C.c(100), C.c(2000), C.c(1500), C.c(40), 1, { bank: C.c(500), floor: C.c(250) }).reason !== "bank");

    eq("projector guards daysElapsed==0", C.projectSpend(50000, 0, 30), 0);
    eq("projector pace correct", C.projectSpend(30000, 10, 30), 90000);

    var weights = {};
    var months3 = C.trailingMonths(allMonths, "2026-06", 3);
    cats.forEach(function (cat) {
      weights[cat.id] = Math.round(months3.reduce(function (s, m) {
        return s + C.spentForEnvelope(txns, m, cat.id);
      }, 0) / months3.length);
    });
    var alloc = C.allocate(bl.value, { need: 0.55, want: 0.25, save: 0.20 }, cats, weights);
    var allocSum = Object.keys(alloc).reduce(function (s, k) { return s + alloc[k]; }, 0);
    eq("allocator sums EXACTLY to baseline", allocSum, bl.value);
    ok("allocator all non-negative", Object.keys(alloc).every(function (k) { return alloc[k] >= 0; }));

    var clean = true;
    for (var i = 0; i < 100; i++) {
      var pool = Math.floor(Math.random() * 2000000);
      var n = 1 + Math.floor(Math.random() * 8), items = [];
      for (var j = 0; j < n; j++) items.push({ id: "x" + j, weight: 1 + Math.floor(Math.random() * 100) });
      var out = C.splitPool(pool, items);
      if (Object.keys(out).reduce(function (s, k) { return s + out[k]; }, 0) !== pool) clean = false;
    }
    ok("100 random splits conserve every penny", clean);

    var target = seed.settings.targetRunway;
    ok("affordable buy => not RED",
      C.canAfford(C.c(20), C.c(480), C.c(200), C.c(50000), C.c(1000), target).verdict !== "RED");
    eq("over-envelope buy => RED",
      C.canAfford(C.c(9999), C.c(480), C.c(200), seed.settings.liquidCushion, burn, target).verdict, "RED");
    eq("in-envelope buy under thin runway => AMBER (not red-out)",
      C.canAfford(C.c(40), C.c(866), C.c(480), seed.settings.liquidCushion, burn, target).verdict, "AMBER");
    eq("buy that crosses runway target => RED",
      C.canAfford(C.c(2000), C.c(200000), 0, C.c(13000), C.c(4000), 3).verdict, "RED");

    /* month-end projection: only variable spend gets paced */
    eq("projection paces variable spend", C.projectMonthEnd(C.c(1300), C.c(120), 12, 31),
      C.c(1300) - Math.round((C.c(120) / 12) * 19));
    eq("projection day 0 guard", C.projectMonthEnd(C.c(500), C.c(100), 0, 31), C.c(500));

    /* simple verdict: month + pace + per-day */
    eq("plenty left, on pace => GREEN",
      C.simpleVerdict(C.c(50), C.c(1000), C.c(800), C.c(40)).verdict, "GREEN");
    eq("more than left => RED/left",
      C.simpleVerdict(C.c(1200), C.c(1000), C.c(800), C.c(40)).reason, "left");
    eq("purchase tips projection negative => RED/pace",
      C.simpleVerdict(C.c(300), C.c(1000), C.c(200), C.c(40)).reason, "pace");
    eq("month already trending red => AMBER/trend not red-out",
      C.simpleVerdict(C.c(50), C.c(1000), C.c(-200), C.c(40)).reason, "trend");
    eq("eats most of what's left => AMBER/mostleft",
      C.simpleVerdict(C.c(900), C.c(1000), C.c(900), C.c(40)).reason, "mostleft");
    eq("costs > 3 days of budget => AMBER/bigday",
      C.simpleVerdict(C.c(150), C.c(1000), C.c(800), C.c(40)).reason, "bigday");
    eq("no pace data (past month) still works",
      C.simpleVerdict(C.c(50), C.c(1000), null, null).verdict, "GREEN");

    /* category leniency: essentials get more slack on soft warnings */
    eq("discretionary big-day warns (neutral leniency)",
      C.simpleVerdict(C.c(150), C.c(1000), C.c(800), C.c(40), 1).reason, "bigday");
    eq("same buy as food is fine (2x leniency)",
      C.simpleVerdict(C.c(150), C.c(1000), C.c(800), C.c(40), 2).verdict, "GREEN");
    eq("emergency clears an amber that fun would trip",
      C.simpleVerdict(C.c(150), C.c(1000), C.c(800), C.c(40), 3).verdict, "GREEN");
    eq("big fun buy vs bank => AMBER/want (600 on 1500)",
      C.simpleVerdict(C.c(600), C.c(3000), C.c(2500), C.c(80), 0.7, { bank: C.c(1500), floor: 0 }).reason, "want");
    eq("modest fun buy vs bank is not a want (100 on 1500)",
      C.simpleVerdict(C.c(100), C.c(3000), C.c(2500), C.c(80), 0.7, { bank: C.c(1500), floor: 0 }).reason !== "want", true);
    eq("a need (food) never trips the want nudge",
      C.simpleVerdict(C.c(600), C.c(3000), C.c(2500), C.c(80), 2, { bank: C.c(1500), floor: 0 }).reason !== "want", true);
    // Φ / stance: same purchase, different resilience → the verdict bends
    var survivalCtx = { bank: C.c(1000), floor: 0, cushion: C.c(300), burn: C.c(1200), targetRunway: 3, stability: 0.15, trajectory: -1 };
    var growthCtx = { bank: C.c(1000), floor: 0, cushion: C.c(12000), burn: C.c(1200), targetRunway: 3, stability: 0.95, trajectory: 1 };
    eq("thin cushion + volatile income => survival stance",
      C.simpleVerdict(C.c(50), C.c(3000), C.c(2500), C.c(300), 0.7, survivalCtx).stance, "survival");
    eq("fat cushion + stable income => growth stance",
      C.simpleVerdict(C.c(50), C.c(3000), C.c(2500), C.c(300), 0.7, growthCtx).stance, "growth");
    eq("survival stance TIGHTENS the want nudge (250 fun trips)",
      C.simpleVerdict(C.c(250), C.c(3000), C.c(2500), C.c(300), 0.7, survivalCtx).reason, "want");
    eq("growth stance LOOSENS it (same 250 fun passes)",
      C.simpleVerdict(C.c(250), C.c(3000), C.c(2500), C.c(300), 0.7, growthCtx).reason !== "want", true);
    eq("dipping into reserved bill money => AMBER/reserved (food 300 on 1000, 800 reserved)",
      C.simpleVerdict(C.c(300), C.c(3000), C.c(2500), C.c(80), 2, { bank: C.c(1000), floor: 0, reserved: C.c(800) }).reason, "reserved");
    eq("staying above floor+reserved is fine (food 100 on 1000, 800 reserved)",
      C.simpleVerdict(C.c(100), C.c(3000), C.c(2500), C.c(80), 2, { bank: C.c(1000), floor: 0, reserved: C.c(800) }).reason !== "reserved", true);
    eq("reserved never turns a hard RED soft (250 on 200 bank, 500 reserved)",
      C.simpleVerdict(C.c(250), C.c(3000), C.c(2500), C.c(80), 2, { bank: C.c(200), floor: 0, reserved: C.c(500) }).verdict, "RED");
    ok("leniency never overrides a hard RED (no money left)",
      C.simpleVerdict(C.c(1200), C.c(1000), C.c(800), C.c(40), 3).verdict === "RED");
    eq("food bucket maps to 2x leniency", C.bucketLeniency("food"), 2);
    eq("fun bucket is stricter than neutral", C.bucketLeniency("fun") < 1, true);
    eq("unknown bucket defaults to neutral", C.bucketLeniency("nope"), 1);

    /* ctx-aware verdicts: bank floor, emergency->net, runway dent, squeeze */
    eq("bank floor beats month math => RED/bank",
      C.simpleVerdict(C.c(500), C.c(1000), C.c(800), C.c(40), 1, { bank: C.c(300) }).reason, "bank");
    eq("bank floor is RED",
      C.simpleVerdict(C.c(500), C.c(1000), C.c(800), C.c(40), 1, { bank: C.c(300) }).verdict, "RED");
    (function () {
      var eCtx = { bank: C.c(800), cushion: C.c(3000), burn: C.c(1000), targetRunway: 3, daysLeft: 20 };
      var em = C.simpleVerdict(C.c(1200), C.c(1000), C.c(800), C.c(40), 3, eCtx);
      eq("emergency over the month routes to the net, not RED", em.verdict + "/" + em.reason, "AMBER/net");
      ok("emergency reports runway after", Math.abs(em.runwayAfter - 1.8) < 1e-9, "got " + em.runwayAfter);
      eq("emergency beyond the whole net stays RED/cushion",
        C.simpleVerdict(C.c(4000), C.c(1000), C.c(800), C.c(40), 3, eCtx).reason, "cushion");
    })();
    eq("fun that dents runway below target => AMBER/dent",
      C.simpleVerdict(C.c(200), C.c(1000), C.c(800), C.c(40), 0.8,
        { bank: C.c(5000), cushion: C.c(3100), burn: C.c(1000), targetRunway: 3, daysLeft: 20 }).reason, "dent");
    eq("time-aware squeeze replaces mostleft/bigday",
      C.simpleVerdict(C.c(700), C.c(1000), C.c(900), C.c(40), 1, { bank: C.c(5000), daysLeft: 20 }).reason, "squeeze");
    eq("essential slack applies to squeeze too",
      C.simpleVerdict(C.c(700), C.c(1000), C.c(900), C.c(40), 2, { bank: C.c(5000), daysLeft: 20 }).verdict, "GREEN");
    eq("mild deficit doesn't nag essentials (trend gradient)",
      C.simpleVerdict(C.c(50), C.c(1000), -C.c(50), C.c(40), 1.5).verdict, "GREEN");
    eq("deep deficit still warns essentials",
      C.simpleVerdict(C.c(50), C.c(1000), -C.c(200), C.c(40), 1.5).reason, "trend");
    eq("bank slipping under next month's bills => AMBER/float",
      C.simpleVerdict(C.c(500), C.c(2000), C.c(1500), C.c(60), 1, { bank: C.c(1500), billsMonthly: C.c(1200), daysLeft: 20 }).reason, "float");
    eq("no float nag while the bank still covers bills",
      C.simpleVerdict(C.c(100), C.c(2000), C.c(1500), C.c(60), 1, { bank: C.c(5000), billsMonthly: C.c(1200), daysLeft: 20 }).verdict, "GREEN");
    /* hard vs soft amber: a want is never "your call" once you're already short */
    eq("already short => a want is RED/trend",
      (function () { var r = C.simpleVerdict(C.c(50), C.c(100), -C.c(800), C.c(5), 0.7); return r.verdict + "/" + r.reason; })(), "RED/trend");
    eq("already short => a need stays AMBER/trend, hard tier",
      (function () { var r = C.simpleVerdict(C.c(50), C.c(100), -C.c(800), C.c(5), 2); return r.verdict + "/" + r.reason + "/" + r.tier; })(), "AMBER/trend/hard");
    eq("dipping into bill money => a want is RED/reserved",
      C.simpleVerdict(C.c(100), C.c(2000), C.c(1500), C.c(40), 0.7, { bank: C.c(500), floor: 0, reserved: C.c(450) }).verdict, "RED");
    eq("already short beats the per-day squeeze: want is RED/trend",
      (function () { var r = C.simpleVerdict(C.c(50), C.c(100), -C.c(800), C.c(5), 0.7, { daysLeft: 22 }); return r.verdict + "/" + r.reason; })(), "RED/trend");
    eq("a big-slice want is soft tier",
      C.simpleVerdict(C.c(600), C.c(3000), C.c(2500), C.c(80), 0.7, { bank: C.c(1500), floor: 0 }).tier, "soft");
    /* no bank: bills still due are held back before anything is safe to spend */
    eq("manual mode holds rent back (150 on 1000 in, 800 due) => RED/pace",
      C.simpleVerdict(C.c(150), C.c(1000), C.c(900), C.c(40), 2, { heldManual: C.c(800) }).reason, "pace");
    eq("same buy with nothing due is fine",
      C.simpleVerdict(C.c(150), C.c(1000), C.c(900), C.c(40), 2).verdict, "GREEN");
    eq("heldManual is ignored once a bank balance exists",
      C.simpleVerdict(C.c(150), C.c(1000), C.c(900), C.c(40), 2, { bank: C.c(5000), heldManual: C.c(800), daysLeft: 20 }).verdict, "GREEN");
    /* early-month projection blends toward the typical burn */
    eq("day-2 projection blends toward typical burn", C.projectMonthEnd(C.c(1000), C.c(300), 2, 30, C.c(900)), -C.c(800));
    eq("past day 7 the projection is pure pace", C.projectMonthEnd(C.c(1000), C.c(300), 10, 30, C.c(900)), C.c(400));
    /* survival stance firms up the soft warnings */
    eq("survival stance trips squeeze sooner",
      C.simpleVerdict(C.c(600), C.c(1000), C.c(900), C.c(40), 1, { bank: C.c(5000), daysLeft: 20, cushion: C.c(300), burn: C.c(1200), targetRunway: 3, stability: 0.15, trajectory: -1 }).reason, "squeeze");
    /* receipt: "fine up to" is the largest still-green amount, read off the verdict itself */
    (function () {
      var ctx = { bank: C.c(5000), floor: 0, daysLeft: 20 };
      var g = C.maxGreen(C.c(1000), C.c(900), C.c(40), 1, ctx, C.c(1000));
      eq("maxGreen lands on the squeeze line", g, C.c(600));
      ok("maxGreen is green", C.simpleVerdict(g, C.c(1000), C.c(900), C.c(40), 1, ctx).verdict === "GREEN", "got " + g);
      ok("one cent more is not green", C.simpleVerdict(g + 1, C.c(1000), C.c(900), C.c(40), 1, ctx).verdict !== "GREEN", "got " + g);
    })();
    eq("maxGreen is 0 when already short (trend)", C.maxGreen(C.c(100), -C.c(800), C.c(5), 0.7, { daysLeft: 22 }, C.c(100)), 0);
    ok("maxGreen never exceeds what's left", C.maxGreen(C.c(300), C.c(300), C.c(100), 3, { daysLeft: 3 }, C.c(900)) <= C.c(300));
    eq("paceRate is the projection's own rate", Math.round(C.c(1000) - C.paceRate(C.c(300), 2, C.c(900)) * 28), C.projectMonthEnd(C.c(1000), C.c(300), 2, 30, C.c(900)));

    eq("Month derived from local date components", C.monthOf("2026-06-30"), "2026-06");

    /* fixes + v1 */
    (function () {
      var noSavings = cats.filter(function (c) { return c.class !== "SAVING"; });
      var a = C.allocate(bl.value, { need: 0.55, want: 0.25, save: 0.20 }, noSavings, weights);
      var sum = Object.keys(a).reduce(function (s, k) { return s + a[k]; }, 0);
      eq("allocator conserves pool with empty class", sum, bl.value);
    })();
    eq("sinking set-aside $2,400/yr => $200/mo", C.monthlySetAside(C.c(2400)), C.c(200));
    eq("$1,800 vehicle target funded in 9 mo", C.monthsUntilFunded(C.c(1800), 0, C.c(200)), 9);
    eq("funded fund reports 0 months", C.monthsUntilFunded(C.c(500), C.c(800), 0), 0);
    (function () {
      var st = C.fundStatus({ annualEstimate: C.c(2400), targetBalance: C.c(2400), balance: 0, dueDate: "2027-06-01" }, "2026-07-10");
      eq("behind fund flags catch-up", st.onTrack, false);
    })();
    eq("parseDollars rejects garbage (no NaN cents)", C.parseDollars("abc"), null);
    eq("parseDollars handles $1,234", C.parseDollars("$1,234"), 123400);
    eq("parseDollars accepts a trailing point (12.)", C.parseDollars("12."), 1200);
    eq("parseDollars accepts .5", C.parseDollars(".5"), 50);
    eq("parseDollars accepts -12.50", C.parseDollars("-12.50"), -1250);
    eq("parseDollars rejects a lone point", C.parseDollars("."), null);
    eq("parseDollars rejects 1.2.3", C.parseDollars("1.2.3"), null);
    (function () {
      var sinkTotal = seed.sinkingFunds.reduce(function (s, f) { return s + C.monthlySetAside(f.annualEstimate); }, 0);
      ok("break-even floor includes fund set-asides", sinkTotal === C.c(660), "sink=" + sinkTotal);
    })();

    return { pass: pass, fail: fail, log: log };
  }
  root.runBudgetTests = runTests;
})(typeof globalThis !== "undefined" ? globalThis : (typeof self !== "undefined" ? self : this));

