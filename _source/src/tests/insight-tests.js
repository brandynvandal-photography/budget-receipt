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

    /* replaying the past: 12 steady weeks, $70 of food on Mondays and $10 out a day */
    var past = function (o) {
      o = o || {};
      var list = [], last = o.last || "2026-11-14";
      for (var i = o.back || 90; i >= 1; i--) {
        var d = I.addDays(last, -i);
        if (o.skip && d >= o.skip[0] && d < o.skip[1]) continue;
        list.push(tx(d, 10, "dine", "Stall " + i));
        if (new Date(d + "T12:00").getDay() === 1) list.push(tx(d, 70, "gro", "Corner Shop"));
      }
      return list.concat(o.more || []);
    };
    var calm = { balanceFloor: C.c(200), targetRunway: 0, paycheck: { payDate: "2026-11-07", schedule: "biweekly" } };
    var at = function (dollars, o, set) {
      return I.now(base({ availableNow: C.c(dollars), txns: past(o), settings: Object.assign({}, calm, set) }));
    };
    var r1 = at(500);
    eq("basics come out of free", [r1.pot, r1.basics, r1.free], [C.c(300), C.c(70), C.c(230)]);
    eq("basics are named", r1.basicsParts.map(function (c) { return c.name; }), ["Groceries"]);
    eq("steady weeks always last", [r1.odds, r1.makesIt, r1.end, r1.safe], [1, true, C.c(160), C.c(150)]);
    eq("under eight weeks keeps the old way", [at(500, { back: 50 }).replay, at(500, { back: 50 }).basics], [null, 0]);
    eq("rent and pay alone are not history", I.now(base({ availableNow: C.c(500), settings: calm, txns: past({ back: 30 }).concat(["2026-07-02", "2026-07-10", "2026-07-18", "2026-07-26", "2026-08-02", "2026-08-10", "2026-08-18", "2026-08-26", "2026-09-02", "2026-09-10", "2026-09-18", "2026-09-26", "2026-10-02", "2026-10-10"].map(function (d) { return tx(d, 300, "rent", "Rent"); })) })).replay, null);
    eq("weeks a bank did not sync are not cheap weeks", at(500, { skip: ["2026-09-10", "2026-10-15"] }).replay, null);
    eq("a short silence is left out", [at(500, { skip: ["2026-10-01", "2026-10-14"] }).odds, at(500, { skip: ["2026-10-01", "2026-10-14"] }).replay.sums[0]], [1, C.c(140)]);
    eq("one car repair is not a usual month", at(500, { more: [tx("2026-10-20", 700, "gro", "Repair")] }).basics, C.c(70));
    ok("medicine is a basic wherever it is filed", at(500, { more: ["2026-08-25", "2026-09-25", "2026-10-25"].map(function (d) { return tx(d, 40, "dine", "Main St Pharmacy"); }) }).basicsParts.some(function (c) { return c.name === "Health" && c.cents === C.c(10); }));
    var r2 = at(240);
    eq("too little for basics is zero free and not a debt", [r2.free, r2.basics, r2.basicsShort, r2.makesIt], [0, C.c(40), C.c(30), false]);
    eq("runs out before payday", r2.runsOut, "2026-11-16");
    var r3 = at(150);
    eq("under the floor is short", [r3.free, r3.basics, r3.basicsShort, r3.lasts], [C.c(-50), 0, 0, 0]);
    var says = function (n, dollars, kind, key) { var d = I.decide(n, C.c(dollars), kind || "want", key); return d.verdict + " " + d.reason; };
    eq("a want that always lasted is a yes", says(r1, 150), "GREEN ok");
    eq("a want that never lasted is a no", says(r1, 170), "RED odds");
    eq("a want never takes the food money", says(r1, 240), "RED basics");
    eq("a want never breaks the floor", says(r1, 301), "RED bank");
    eq("food comes out of the food money", [I.decide(r1, C.c(70), "need", "gro").after, says(r1, 200, "need", "gro")], [C.c(230), "GREEN ok"]);
    eq("a need is never refused for the odds", says(r1, 280, "need", "gro"), "AMBER odds");
    eq("with nothing free a want still names the food money", [says(r2, 10), says(r2, 10, "need", "gro")], ["RED basics", "AMBER already"]);
    eq("a need still can't break the floor", says(r2, 50, "need", "gro"), "RED bank");
    eq("an emergency goes to the safety net", says(r1, 290, "emergency"), "AMBER net");
    eq("the largest yes is where the answer turns", [I.mostYes(r1, "want"), I.mostYes(r2, "want")], [C.c(160), 0]);
    /* a plan that fits: the same steady weeks with $600 rent */
    var paid = function (o) {
      o = o || {};
      var inc = ["2026-08", "2026-09", "2026-10"].map(function (m, i) { return { id: "p" + i, date: m + "-10", amount: C.c((o.pay || [1500, 1400, 1500])[i]) }; });
      return base({ availableNow: C.c(o.bank || 1000), income: o.noIncome ? [] : inc, savedTotal: C.c(o.saved || 0), settings: Object.assign({}, calm, { balanceFloor: 0 }, o.set),
        txns: past({ back: 110, more: o.more }).concat(["2026-08", "2026-09", "2026-10"].map(function (m) { return tx(m + "-02", 600, "rent", "Rent"); })) });
    };
    var pl = function (o) { var p = paid(o), n = I.now(p); return I.plan(p, n); };
    eq("steady weeks need only a small floor", [pl().floor.target, pl().floor.step, pl().floor.covered], [C.c(25), C.c(25), false]);
    var nights = [1].map(function (i) { return tx(I.addDays("2026-11-14", -i * 24), 90, "dine", "Big night " + i); });
    eq("rough stretches ask for a bigger floor", pl({ more: nights }).floor.target, C.c(100));
    eq("a floor only goes as high as fits", pl({ more: nights, bank: 200 }).floor.step, C.c(50));
    eq("a floor that is high enough is covered", pl({ set: { balanceFloor: C.c(300) } }).floor.covered, true);
    ok("accepting a floor never turns the forecast bad", (function () {
      for (var b = 300; b < 900; b += 25) {
        var p = paid({ more: nights, bank: b }), n = I.now(p), f = I.plan(p, n).floor;
        if (!f.step) continue;
        p.settings.balanceFloor = f.to; var after = I.now(p);
        if (after.odds < 0.8 || after.free !== f.freeAfter) return false;
      }
      return true;
    })());
    // 1400 - 600 rent - 580 a month of days = 220 spare. Half of it over two checks.
    eq("saves half of what the leanest month spares", [pl().save.each, pl().save.month], [C.c(50), C.c(100)]);
    eq("nothing spare says zero", pl({ pay: [1500, 1100, 1500] }).save.each, 0);
    eq("unknown income says nothing", pl({ noIncome: true }).save, null);
    eq("typed bills count when the bank shows fewer", pl({ set: { commitments: [{ id: "x", name: "Rent", amount: C.c(900), dueDay: 2 }] } }).save.each, 0);
    eq("the first step is a month of basics", [pl().goal.months, pl().goal.cents, pl().met], [0, C.c(300), 0]);
    eq("the goal moves up by itself", [300, 1300, 9000].map(function (d) { var x = pl({ saved: d }); return [x.met, x.goal && x.goal.months]; }), [[1, 1], [2, 3], [3, null]]);
    eq("the last step is the person's own", pl({ set: { targetRunway: 6 } }).steps.map(function (x) { return x.months; }), [0, 1, 6]);
    eq("one month is the end when asked", pl({ set: { targetRunway: 1 } }).steps.length, 2);
    eq("a goal date", [I.reach("2026-11-14", C.c(300), 0, C.c(100)), I.reach("2026-11-14", C.c(300), 0, 0), I.reach("2026-11-14", C.c(90000), 0, C.c(100))], ["2027-02", null, null]);
    eq("no plan without history or a bank", [I.plan(base(), I.now(base())), (function () { var p = paid(); p.availableNow = null; return I.plan(p, I.now(p)); })()], [null, null]);
    var pd = function (dollars, sp) { return I.planDue({ savePlan: sp }, at(dollars)); };
    eq("a reminder each payday", pd(700, { cents: C.c(40), from: "2026-11-07" }), { cents: C.c(40), less: false });
    eq("only what fits", pd(350, { cents: C.c(40), from: "2026-11-07" }), { cents: C.c(10), less: true });
    eq("quiet when nothing fits or it is done", [pd(300, { cents: C.c(40), from: "2026-11-07" }), pd(700, { cents: C.c(40), from: "2026-11-07", done: "2026-11-07" }), pd(700, null)], [null, null, null]);

    var mixed = past().concat([1, 2, 3].map(function (i) { return tx(I.addDays("2026-11-14", -i * 24), 90, "dine", "Big night " + i); }));
    var r4 = I.now(base({ availableNow: C.c(500), txns: mixed, settings: calm }));
    ok("a maybe sits between", r4.odds === 1 && says(r4, 150) === "AMBER odds", r4.odds + " " + says(r4, 150));
    eq("the same need gets a yes and a heads up", says(r4, 220, "need", "gro"), "GREEN heads");
    eq("nothing in the past is missed", r1.replay.rows.length, 78);
    var gig = function (low) {
      var inc = ["2026-08", "2026-09", "2026-10"].map(function (m, i) { return { id: "g" + i, date: m + "-10", amount: C.c(i === 1 ? low : 1500) }; });
      return I.now(base({ availableNow: C.c(2000), income: inc, txns: past({ back: 110 }).concat(["2026-08", "2026-09", "2026-10"].map(function (m) { return tx(m + "-02", 600, "rent", "Rent"); })),
        settings: { incomeMode: "freelance", balanceFloor: 0, commitments: [] } }));
    };
    eq("a slow month that still covers needs asks for nothing", [gig(1000).low, gig(1000).slow], [C.c(1000), 0]);
    ok("a slow month that falls short is planned for", gig(400).slow > C.c(480) && gig(400).slow < C.c(520), gig(400).slow);
    eq("a want that eats into it is a maybe", says(gig(400), Math.floor(gig(400).free / 100) - 300), "AMBER slow");
    eq("a steady paycheck ignores it", at(500).slow, 0);
    var rm = base({ availableNow: C.c(500), txns: past(), settings: calm }), mm = I.map(rm, I.now(rm));
    eq("the map still adds up to the bank", mm.parts.filter(function (x) { return /^(free|basics|held|floor)$/.test(x.key); }).reduce(function (s, x) { return s + x.cents; }, 0), C.c(500));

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
    var late28 = function (more, bank) { return I.now(base({ availableNow: C.c(bank || 2000), settings: Object.assign({}, plain, more), txns: rentAt("28", [tx("2026-11-09", 60, "bills")]) })); };
    var each = function (n) { return { paycheck: { payDate: "2026-11-07", schedule: "biweekly", amount: C.c(n) } }; };
    var gap = function (n) { return n.due.filter(function (d) { return d.later; }).map(function (d) { return [d.name, d.cents / 100, d.of / 100]; }); };
    eq("late rent is held when no check amount is known", gap(late28()), [["Rent", 1500, 1500]]);
    eq("rent the next check covers is not held", [late28(each(2500)).held, gap(late28(each(2500)))], [0, []]);
    eq("only the part the next check misses is held", gap(late28(each(1200))), [["Rent", 300, 1500]]);
    eq("a later bill never makes you short", [late28(each(200), 400).free, late28(each(200), 400).held], [0, C.c(400)]);
    eq("paid rent is not held again", h({ txns: rentAt("01", [tx("2026-11-01", 1500, "rent"), tx("2026-11-09", 55, "bills")]) }), 0);
    eq("rent on the 1st is held when payday is after it", h({ today: "2026-11-28", txns: rentAt("01", [tx("2026-11-01", 1500, "rent"), tx("2026-11-09", 60, "bills")]) }), C.c(1500));
    /* bills nobody typed in */
    var exp = function (o) { return I.now(base(Object.assign({ settings: Object.assign({}, plain, o.settings) }, { today: o.today || "2026-12-29", txns: o.txns }))); };
    var due = function (o) { return exp(o).due.filter(function (d) { return d.guess; }).map(function (d) { return [d.name, d.cents / 100, d.date]; }); };
    var pay6 = { paycheck: { payDate: "2027-01-06", schedule: "biweekly" } };
    var on = function (day, amounts, name, cat, first) { return amounts.map(function (a, i) { var m = (first || 10) + i; return a == null ? null : tx("2026-" + (m < 10 ? "0" : "") + m + "-" + day, a, cat || "bills", name); }).filter(Boolean); };
    eq("a bill seen once is not expected", due({ txns: on("02", [900], "Car Repair").concat(on("15", [40, 40, 40], "Shop", "gro")), settings: pay6 }), []);
    eq("a bill seen twice is", due({ txns: on("02", [300, null, 300], "Lease"), settings: pay6 }), [["Lease", 300, "2027-01-02"]]);
    eq("after payday is not held yet", due({ txns: on("08", [300, 300, 300], "Lease"), settings: pay6 }), []);
    eq("a changing bill uses the last two", due({ txns: on("03", [80, 90, 120], "City Power"), settings: pay6 }), [["City Power", 105, "2027-01-03"]]);
    eq("a new price is used once it lands twice", due({ txns: on("03", [80, 95, 95], "Net Co"), settings: pay6 }), [["Net Co", 95, "2027-01-03"]]);
    eq("paid a few days early is done", due({ txns: on("01", [500, 500, 500], "Rent Co", "rent").concat(tx("2026-12-29", 500, "rent", "Rent Co")), settings: pay6 }), []);
    eq("two bills at one place are two", due({ txns: on("02", [100, 100, 100], "Insure Co").concat(on("05", [60, 60, 60], "Insure Co")), settings: pay6 }).length, 2);
    eq("a new name each month is still one bill", due({ txns: [tx("2026-10-02", 700, "rent", "Zelle Qx"), tx("2026-11-02", 700, "rent", "Zelle Bmt"), tx("2026-12-02", 700, "rent", "Zelle Hh")], settings: pay6 }), [["Zelle Hh", 700, "2027-01-02"]]);
    eq("one-off bills on different days are not", due({ txns: [tx("2026-10-02", 700, "bills", "Dentist A"), tx("2026-11-03", 120, "bills", "Movers"), tx("2026-12-04", 45, "bills", "Permit")], settings: pay6 }), []);
    eq("late this month is held for a week", [due({ today: "2026-12-10", txns: on("05", [80, 80], "Net Co") }), due({ today: "2026-12-14", txns: on("05", [80, 80], "Net Co") })], [[["Net Co", 80, "2026-12-10"]], []]);
    eq("a card payment left out is not a bill", due({ txns: on("02", [300, 300, 300], "Card").map(function (t) { return Object.assign(t, { isTransfer: 1 }); }), settings: pay6 }), []);
    var one = exp({ txns: on("02", [300, 300, 300], "Lease").concat(on("03", [80, 80, 80], "Net Co")), settings: pay6 });
    var no = {}; no[one.due[0].skip] = 1;
    var after = exp({ txns: on("02", [300, 300, 300], "Lease").concat(on("03", [80, 80, 80], "Net Co")), settings: Object.assign({ notDue: no }, pay6) });
    eq("not due frees that one only", [after.free - one.free, after.due.map(function (d) { return d.name; })], [C.c(300), ["Net Co"]]);
    eq("the next one comes back", due({ today: "2027-01-20", txns: on("02", [300, 300, 300], "Lease"), settings: { notDue: no, paycheck: { payDate: "2027-02-05", schedule: "monthly" } } }), [["Lease", 300, "2027-02-02"]]);
    // the first of the month is not a cliff: same bank and payday, one day apart
    var turn = function (day) { return exp({ today: day, txns: on("03", [300, 300, 300], "Lease").concat(on("20", [90, 90, 90], "Net Co")), settings: { paycheck: { payDate: "2027-01-06", schedule: "biweekly", amount: C.c(900) } } }).free; };
    eq("a new month does not change free to spend", turn("2027-01-01"), turn("2026-12-31"));
    eq("not recurring stays away", due({ txns: on("02", [300, 300, 300], "Lease"), settings: Object.assign({ repeatsOff: { "lease@30000": 1 } }, pay6) }), []);
    eq("typed under another name counts once", due({ txns: on("03", [95, 95, 95], "Pge Web Pmt"), settings: Object.assign({ commitments: [{ id: "p", name: "Power", amount: C.c(90), dueDay: 4 }] }, pay6) }), []);
    eq("rent typed in by hand counts once", h({ txns: rentAt("28", [tx("2026-11-09", 60, "bills")]), settings: Object.assign({ commitments: [{ id: "r", name: "Rent", amount: C.c(1500), dueDay: 28 }] }, plain) }), C.c(1000));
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
    /* what is inside each part */
    var inside = function (p, m, max) { var n = I.now(p); return m.parts.map(function (x) { return [x.key, x.cents, I.leaves(p, n, m, x, max || 5)]; }).filter(function (x) { return x[2].length; }); };
    var adds = function (list) { return list.filter(function (x) { return x[2].reduce(function (s, r) { return s + r.cents; }, 0) !== x[1]; }).map(function (x) { return x[0]; }); };
    eq("stores, bills and basics add up to their part", [adds(inside(p1, m1)), adds(inside(p1, m1, 2)), adds(inside(p1, m3))], [[], [], []]);
    eq("every spending part has something inside", m1.parts.filter(function (x) { return !/^(free|floor|basics)$/.test(x.key); }).map(function (x) { return I.leaves(p1, I.now(p1), m1, x, 5).length > 0; }).indexOf(false), -1);
    eq("bills the bank can't cover still add up", adds(inside(base({ availableNow: C.c(240) }), m2)), []);
    var lp = base({ txns: [tx("2026-11-10", 5, "dine", "SQ *Blue Door"), tx("2026-11-11", 9, "dine", "Blue Door"), tx("2026-11-11", 4, "dine", "Deli"), tx("2026-11-12", 3, "dine", "Pho"), tx("2026-11-12", 2, "dine", "Taco")] }), lm = I.map(lp, I.now(lp));
    eq("one store is one row and small ones are joined", I.leaves(lp, I.now(lp), lm, lm.parts.filter(function (x) { return x.key === "dine"; })[0], 3).map(function (r) { return [r.name, r.cents / 100, r.list.length]; }), [["Blue Door", 14, 2], ["Deli", 4, 1], ["2 more", 5, 2]]);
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

    /* what keeps charging */
    cats.push({ id: "fun", name: "Fun", class: "WANT" });
    var monthly = function (name, amounts, day, cat, lastMonth) { // newest last, one a month
      return amounts.map(function (a, i) { return tx(I.addMonths(lastMonth || "2026-10", i - amounts.length + 1) + "-" + day, a, cat || "fun", name); });
    };
    var old = tx("2026-05-01", 30, "gro", "Market"); // history long enough to call something new
    var run = function (list, settings) {
      var b = base(), p = base({ txns: [old].concat(list), settings: Object.assign(b.settings, settings || {}) }), n = I.now(p);
      return { p: p, n: n, r: I.repeating(p, n), tips: I.tips(p, n) };
    };
    var names = function (l) { return l.map(function (c) { return c.name; }); };
    var q = run(monthly("Tunebox", [11.99, 11.99, 11.99], 22));
    eq("three steady monthly charges are a subscription", [names(q.r.subs), q.r.subs[0].cents, q.r.subs[0].next], [["Tunebox"], 1199, "2026-11-22"]);
    eq("two exact charges a month apart are enough", names(run(monthly("Tunebox", [11.99, 11.99], 22)).r.subs), ["Tunebox"]);
    eq("two different amounts are not", names(run(monthly("Diner", [31.2, 28.75], 22)).r.subs), []);
    eq("once is not", names(run(monthly("Tunebox", [11.99], 22)).r.subs), []);
    eq("changing restaurant bills are not", names(run(monthly("Diner", [31.2, 38.75, 27.1, 35], 22)).r.subs), []);
    var weekly = [];
    for (var w = 0; w < 14; w++) weekly.push(tx(I.addDays("2026-08-04", w * 7), 5.75, "dine", "Coffee Bar"));
    eq("the same coffee every Tuesday is a habit and not a subscription", [names(run(weekly).r.subs), names(run(weekly).r.habits)], [[], ["Coffee Bar"]]);
    var shop = [];
    for (w = 0; w < 14; w++) shop.push(tx(I.addDays("2026-08-04", w * 7), 40 + ((w * 37) % 23) + w / 10, "gro", "Market"));
    eq("weekly groceries are not a subscription", names(run(shop).r.subs), []);
    eq("a subscription is found among other purchases there", names(run(monthly("Bigstore", [14.99, 14.99, 14.99], 12).concat([tx("2026-10-02", 42.1, "fun", "Bigstore"), tx("2026-10-29", 8.4, "fun", "Bigstore")])).r.subs), ["Bigstore"]);
    eq("two plans from one store stay apart", run(monthly("Appstore", [2.99, 2.99, 2.99], 10).concat(monthly("Appstore", [10.99, 10.99, 10.99], 25))).r.subs.map(function (c) { return c.cents; }), [1099, 299]);
    eq("a stopped subscription drops off", names(run(monthly("Tunebox", [11.99, 11.99, 11.99], 22, "fun", "2026-09")).r.subs), []);
    eq("a yearly plan counts by the month", run([tx("2025-11-30", 120, "fun", "Yearbox"), tx("2024-11-30", 120, "fun", "Yearbox")]).r.subs.map(function (c) { return [c.every, c.monthly, c.next]; }), [["year", 1000, "2026-11-30"]]);
    eq("a day 31 plan lands on the last day", run([tx("2026-08-31", 9, "fun", "Tunebox"), tx("2026-09-30", 9, "fun", "Tunebox"), tx("2026-10-31", 9, "fun", "Tunebox")]).r.subs[0].next, "2026-11-30");
    var pw = run(monthly("City Power", [60, 71, 52, 80], "09", "bills"));
    eq("a changing power bill is a bill with a rough amount", [names(pw.r.bills).indexOf("City Power") >= 0, pw.r.bills.filter(function (c) { return c.name === "City Power"; })[0].about], [true, true]);
    eq("a bill typed in by hand is listed once", names(run(monthly("Phone", [65, 65, 65], 18, "bills")).r.bills), ["Rent", "Phone"]);
    eq("the total is the three groups", q.r.monthly, q.r.sums.bills + q.r.sums.subs + q.r.sums.habits);

    /* and the money basis */
    var plain = run([]), soon = run(monthly("Tunebox", [10, 10, 10], 18));
    eq("a subscription due before payday is held", plain.n.free - soon.n.free, C.c(10));
    eq("one due next month is not", plain.n.free - run(monthly("Tunebox", [10, 10, 10], "04", "fun", "2026-11")).n.free, 0);
    eq("a subscription is not part of the daily pace", run(monthly("Tunebox", [10, 10, 10], 12, "fun", "2026-11").concat(tx("2026-11-05", 28, "dine", "Diner"))).n.pace, run([tx("2026-11-05", 28, "dine", "Diner")]).n.pace);
    var hid = run(monthly("Tunebox", [10, 10, 10], 18), { repeatsOff: { "tunebox@1000": 1 } });
    eq("not recurring stops the hold and the row", [plain.n.free - hid.n.free, names(hid.r.subs)], [0, []]);
    eq("coming up lists it in order", soon.n.due.map(function (d) { return d.name; }), ["Phone", "Tunebox"]);
    var skipSub = {}; skipSub[soon.n.due.filter(function (d) { return d.sub; })[0].skip] = 1;
    eq("not due works on a subscription", run(monthly("Tunebox", [10, 10, 10], 18), { notDue: skipSub }).n.free, plain.n.free);

    /* ways to save */
    var up = run(monthly("Tunebox", [9.99, 9.99, 9.99, 11.99], 22));
    eq("a monthly dinner is not a subscription", names(run(monthly("Pho House", [22, 22, 22], 22, "dine")).r.subs), []);
    eq("a food membership is", names(run(monthly("DashPass", [9.99, 9.99, 9.99], 22, "dine")).r.subs), ["DashPass"]);
    eq("a price rise is a tip", up.tips.map(function (t) { return [t.type, t.name, t.cents]; }), [["up", "Tunebox", 200]]);
    eq("an old price rise is not", run(monthly("Tunebox", [9.99, 11.99, 11.99, 11.99, 11.99, 11.99], 22)).tips, []);
    eq("hide tip hides it", run(monthly("Tunebox", [9.99, 9.99, 9.99, 11.99], 22), { tipsOff: { "up:tunebox@999:1199": "9999" } }).tips, []);
    var vids = monthly("Netflix", [15.49, 15.49, 15.49], "23").concat(monthly("Hulu", [7.99, 7.99, 7.99], "25"));
    [["Sqsp* Worksp", "Squarespace Workspace"], ["Pst*Plaid Inc.", "Plaid"], ["Help.Hbomax.com", "HBO Max"], ["Apple.com/Bill", "Apple Services"],
      ["SQ *Blue Door Cafe", "Blue Door Cafe"], ["TST* Pho House", "Pho House"], ["Amzn Mktp US*2K4AB1", "Amazon"], ["PayPal *Spotify", "Spotify"], ["Google *YouTube Premium", "YouTube Premium"],
      ["Uber *Eats", "Uber Eats"], ["Serato *Dj Suite Sub", "Serato Dj Suite Sub"], ["Corner Market #0423", "Corner Market"], ["City Power 800-555-0100 CA", "City Power"], ["PayPal *Uber *Trip", "Uber"],
      ["Gotinder.com/Help", "Tinder"], ["GOTINDER.COM/HELP TX", "Tinder"], ["Hulu.com/Bill", "Hulu"], ["Patreon.com/Help San Francisco Ca", "Patreon"], ["Billing.Example.com", "Example"], ["Railway.app", "Railway"],
      ["Google *Cloud Storage g.co/helppay#", "Cloud Storage"], ["Uber *Trip Help.Uber.com", "Uber"], ["Hotels.com/Trip", "Hotels.com"], ["Tinderbox Cafe", "Tinderbox Cafe"],
      ['Tinder {"Shopper Statement', "Tinder"], ['Tinder {"Shopper Statement":"ab12"}', "Tinder"], ["GOTINDER.COM/HELP {'id':'9'}", "Tinder"], ["Corner Deli [{&quot;ref&quot;", "Corner Deli"], ["Corner Deli {", "Corner Deli"], ["Studio {Nine}", "Studio {Nine}"], ["Gym [North]", "Gym [North]"], ["Joe & Co", "Joe & Co"], ["Dr.Smith Dental", "Dr.Smith Dental"],
      // names that are already fine stay exactly as they are
      ["Forever 21", "Forever 21"], ["Lunch #2", "Lunch #2"], ["7-Eleven", "7-Eleven"], ["Amazon Prime", "Amazon Prime"], ["Class of 2026", "Class of 2026"], ["Booking.com", "Booking.com"], ["H&M", "H&M"], ["Café Olé", "Café Olé"],
      ["Asked · Fun", "Asked · Fun"], ["Coffee (est.)", "Coffee (est.)"], ["7*7", "7*7"], ["", ""], [null, ""],
    ].forEach(function (x) { eq("name " + x[0], I.cleanName(x[0]), x[1]); eq("name twice " + x[0], I.cleanName(I.cleanName(x[0])), x[1]); });
    eq("raw data in a name is one place", [I.placeKey('Tinder {"Shopper Statement":"ab'), I.placeKey("Tinder")], ["tinder", "tinder"]);
    eq("a name that is only raw data stays", I.cleanName('{"id":"ab"}'), '{"id":"ab"}');
    eq("bank names for a service still count", run(vids.concat(monthly("Help.Hbomax.com", [11.69, 11.69, 11.69], "27"))).tips.map(function (t) { return [t.type, t.count]; }), [["same", 3]]);
    eq("two streaming apps are normal", run(vids).tips, []);
    eq("three are worth a look", run(vids.concat(monthly("Peacock", [5.99, 5.99, 5.99], "27"))).tips.map(function (t) { return [t.type, t.count, t.cents]; }), [["same", 3, 2947]]);
    var often = function (cat, name) { return [1, 2, 3, 5, 6, 7, 8, 9, 10, 11, 12, 13].map(function (d) { return tx("2026-11-" + (d < 10 ? "0" : "") + d, 6, cat, name); }); };
    var hb = run(often("dine", "Coffee Bar")).tips[0];
    eq("a frequent small buy gets a weekly cap", [hb.type, hb.fewer, hb.week, hb.cents], ["habit", 1, 2, C.c(25)]);
    eq("groceries never get a spend less tip", run(often("gro", "Corner Store")).tips, []);
    eq("medicine never does either", run(often("fun", "Main St Pharmacy")).tips, []);
    var goal = { habitCaps: { "coffee bar": { name: "Coffee Bar", each: 600, was: C.c(67), week: 2, start: "2026-10-10", end: "2026-11-07" } } };
    eq("a finished cap reports what was kept", run([tx("2026-10-12", 6, "dine", "Coffee Bar"), tx("2026-11-09", 6, "dine", "Coffee Bar")], goal).tips.map(function (t) { return [t.type, t.cents]; }), [["result", C.c(61)]]);
    var cx = { cancels: { "tunebox@1199": { name: "Tunebox", cents: 1199, every: "month", at: "2026-10-01", next: "2026-10-22" } } };
    eq("a charge after cancelling is flagged first", run(monthly("Tunebox", [11.99, 11.99, 11.99], 22), cx).tips[0].type, "again");
    eq("silence after cancelling is money kept", run(monthly("Tunebox", [11.99, 11.99, 11.99], 22, "fun", "2026-09").concat(tx("2026-11-02", 9, "gro", "Market")), cx).tips.map(function (t) { return [t.type, t.cents]; }), [["stopped", 1199]]);
    eq("silence with no other purchases proves nothing", run(monthly("Tunebox", [11.99, 11.99, 11.99], 22, "fun", "2026-09"), cx).tips, []);
    var kp = { today: "2026-11-14", settings: {}, categories: [{ id: "g", class: "NEED" }, { id: "s", class: "SAVING" }], income: [{ id: "a", date: "2026-10-02", amount: 300000 }],
      txns: [{ id: "b", date: "2026-10-03", amount: 270000, categoryId: "g" }, { id: "c", date: "2026-10-04", amount: 50000, categoryId: "s" }, { id: "d", date: "2026-10-05", amount: 90000, categoryId: "s", isTransfer: true }] };
    eq("stashed money is kept", I.kept(kp, "2026-10"), { in: 300000, spent: 270000, stashed: 50000, kept: 30000 });
    eq("stashing never makes a month go over", I.map(kp, { month: "2026-11" }, "2026-10").short, 0);
    kp.txns[0].amount = 320000;
    eq("spending still does", I.map(kp, { month: "2026-11" }, "2026-10").short, 20000);
    return { pass: pass, fail: fail, log: log };
  }
  root.runInsightTests = runInsightTests;
})(typeof globalThis !== "undefined" ? globalThis : this);
