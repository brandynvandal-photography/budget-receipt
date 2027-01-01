/* Credit cards, advances, duplicate banks and rows an older build erased. */
(function (root) {
  root.runCreditTests = function (CR, I, W) {
    var log = [], pass = 0, fail = 0;
    var eq = function (name, got, want) {
      var ok = JSON.stringify(got) === JSON.stringify(want);
      ok ? pass++ : fail++;
      log.push([ok ? "pass" : "fail", name + (ok ? "" : " got " + JSON.stringify(got) + " want " + JSON.stringify(want))]);
    };
    var id = 0, T = "2026-11-14", V = "Rewards Visa", on = [{ name: V, owed: 90000 }];
    var bank = function (date, d, name, more) { return Object.assign({ id: "sf-b" + ++id, date: date, amount: Math.round(d * 100), categoryId: "gen", merchant: name, account: "Checking" }, more); };
    var buy = function (date, d, name, more) { return Object.assign(CR.row({ id: "c" + ++id, date: date, cents: Math.round(Math.abs(d) * 100), label: name, account: V, kind: d < 0 ? "income" : "spend" }, "gro", 1), more); };
    var links = function (accts, bankName) { return [{ connectionId: "a", provider: "plaid", institution: { name: bankName || "Test Bank" }, accounts: accts.map(function (n) { return { name: n, mask: "1" }; }) }]; };

    /* which accounts are cards */
    eq("card names", ["Rewards Visa", "Amex Blue Cash", "CREDIT CARD", "Capital One Quicksilver", "Discover it"].map(CR.isCard), [true, true, true, true, true]);
    eq("not card names", ["Visa Debit", "Everyday Checking", "Discover Savings", "Way2Save", "Prepaid Visa", "Freedom Account"].map(CR.isCard), [false, false, false, false, false, false]);
    var roles = { "Rewards Visa": "credit", Checking: "bank", "Auto Loan": "credit" };
    eq("only cards with the role", CR.cards(links([V, "Checking", "Auto Loan"]), roles, { "Rewards Visa": { cents: 500 } }), [{ name: V, bank: "Test Bank", owed: 500 }]);
    eq("secured cards keep the old way", [CR.cards(links([V], "Chime"), roles, {}), CR.cards(links(["Credit Builder"]), { "Credit Builder": "credit" }, {})], [[], []]);
    eq("available credit is not debt", [CR.owedIn({}, 450000), CR.owedIn({}, -5000), CR.owedIn({ owed: 1234 }, 450000), CR.owedIn({ owed: -20 }, 1)], [null, 5000, 1234, 0]);
    eq("asks about a card filed as a bank", [CR.ask(links([V, "Checking"]), { "Rewards Visa": "bank", Checking: "bank" }, {}), CR.ask(links([V]), { "Rewards Visa": "bank" }, { "Rewards Visa": 1 })], [[V], []]);

    /* rows */
    var r = CR.row({ id: "x", date: T, cents: 1200, label: "Shoe Shop", account: V, kind: "spend" }, "gen", 5);
    eq("stored so older builds leave it alone", [r.isTransfer, r.account === undefined, r.card, r.amount], [1, true, V, 1200]);
    eq("a payment received", [CR.row({ id: "x", date: T, cents: 30000, label: "AUTOPAY THANK YOU", account: V, kind: "income" }).pay, CR.row({ id: "x", date: T, cents: 900, label: "SHOE SHOP", account: V, kind: "income" }).pay], [1, undefined]);
    var led = [bank("2026-11-10", 300, "Test Card Payment"), bank("2026-11-10", 300, "Zelle To Sam", { categoryId: "dine" }), buy("2026-11-11", -300, "Payment Thank You"), buy("2026-11-09", 120, "Shoe Shop"), buy("2026-11-12", -20, "Shoe Shop")];
    var v = CR.view({ txns: led, cards: on });
    eq("the purchase counts and the payment does not", v.map(function (t) { return I.counts(t) ? t.amount / 100 : 0; }), [0, 300, 0, 120, -20]);
    eq("the payment says which card", v[0].cardPay, V);
    eq("a payment the person kept stays counted", CR.view({ txns: led, cards: on, xferMap: { "test card payment": "keep" } })[0].isTransfer, undefined);
    eq("a payment to a card that is not connected still counts", CR.view({ txns: [bank("2026-11-10", 150, "Store Card Payment"), buy("2026-11-09", 5, "Cafe")], cards: on })[0].isTransfer, undefined);
    eq("a skipped purchase is not counted", CR.view({ txns: [buy("2026-11-09", 5, "Cafe", { skip: 1 })], cards: on })[0].isTransfer, 1);
    eq("nothing changes without a card", CR.view({ txns: led, cards: [] }) === led, true);

    /* what is owed and the next payment */
    var pays = [buy("2026-08-20", -150, "Payment"), buy("2026-09-20", -150, "Payment"), buy("2026-10-20", -160, "Payment")];
    var P = function (list, cards, today) { return { today: today || T, txns: list, cards: cards || on }; };
    eq("the next payment", CR.payments(P(pays), "2026-12-01"), [{ card: V, cents: 15000, date: "2026-11-20", was: "2026-11-20" }]);
    eq("not past the horizon", CR.payments(P(pays), "2026-11-20"), []);
    eq("never more than is owed", CR.payments(P(pays, [{ name: V, owed: 4000 }]), "2026-12-01")[0].cents, 4000);
    eq("nothing owed means no payment", CR.payments(P(pays, [{ name: V, owed: 0 }]), "2026-12-01"), []);
    eq("this month and last month are a pattern", CR.payments(P([buy("2026-10-05", -150, "Payment"), buy("2026-11-05", -150, "Payment")]), "2026-12-31")[0].date, "2026-12-05");
    eq("one payment is not a pattern", CR.payments(P(pays.slice(2)), "2026-12-01"), []);
    eq("paid this month looks at the next one", CR.payments(P(pays.concat(buy("2026-11-12", -150, "Payment"))), "2026-12-31")[0].date, "2026-12-12");
    eq("purchases since payday", CR.fresh(P([buy("2026-11-05", 50, "A"), buy("2026-11-08", 30, "B"), buy("2026-11-10", 20, "C")]), "2026-11-07").cents, 5000);
    eq("a payment clears earlier purchases", CR.fresh(P([buy("2026-11-08", 30, "B"), buy("2026-11-09", -300, "Payment"), buy("2026-11-10", 20, "C")]), "2026-11-07").cents, 2000);
    var held = {}; held[V] = 88000;
    eq("payment and purchases never pass what is owed", CR.fresh(P([buy("2026-11-08", 30, "B")]), "2026-11-07", held).cents, 2000);

    /* the numbers on Home */
    var cats = [{ id: "gen", class: "WANT", name: "General" }, { id: "gro", class: "NEED", name: "Groceries" }, { id: "bills", class: "NEED", name: "Bills" }];
    var home = function (list, cards, o) {
      var p = { today: T, txns: CR.view({ txns: list, cards: cards }), income: (o || {}).income || [], categories: cats, cards: cards, availableNow: (o || {}).nobank ? null : 100000, totalCushion: 0, burn: 0, savedTotal: 0,
        settings: Object.assign({ balanceFloor: 0, targetRunway: 0, paycheck: { payDate: "2026-11-20", schedule: "biweekly", amount: 80000 } }, (o || {}).set) };
      return { p: p, n: I.now(p) };
    };
    var a = home([bank("2026-11-10", 5, "Cafe")], on).n, b = home([bank("2026-11-10", 5, "Cafe"), buy("2026-11-10", 120, "Shoe Shop")], on).n;
    eq("a card purchase lowers free to spend", [a.free / 100, b.free / 100, b.onCards / 100, b.owed / 100], [1000, 880, 120, 900]);
    var c = home(pays.concat(buy("2026-11-10", 120, "Shoe Shop")), on, { set: { paycheck: { payDate: "2026-11-27", schedule: "biweekly", amount: 80000 } } }).n;
    eq("the next payment is held as a bill", [c.due.filter(function (d) { return d.card; }).map(function (d) { return [d.name, d.cents]; }), c.held], [[["Rewards Visa payment", 15000]], 15000]);
    eq("not due hides it", home(pays, on, { set: { notDue: { "card:Rewards Visa@2026-11-20": 1 } } }).n.held, 0);
    eq("a bill typed for it is not held twice", home(pays, on, { set: { paycheck: { payDate: "2026-11-27", schedule: "biweekly", amount: 80000 }, commitments: [{ id: "v", name: "Rewards Visa", amount: 15000, dueDay: 20 }] } }).n.due.length, 1);
    eq("without a bank the month already has it", home([buy("2026-11-10", 120, "Shoe Shop")], on, { nobank: 1, income: [{ id: "i", date: "2026-11-02", amount: 50000 }] }).n.free / 100, 380);
    eq("no cards means the same numbers as before", [a.onCards, home([bank("2026-11-10", 5, "Cafe")], []).n.owed], [0, null]);

    /* advances */
    var inc = function (date, d, name, more) { return Object.assign({ id: "i" + ++id, date: date, amount: d * 100, source: name, account: "Checking" }, more); };
    var mp = inc("2026-11-12", 300, "MyPay Advance", { isTransfer: 1 });
    eq("an advance comes out of the next check", [home([], [], { income: [mp] }).n.payAmount / 100, home([], [], { income: [mp] }).n.advance.name], [500, "MyPay"]);
    eq("a repaid advance is over", CR.advance({ today: T, income: [mp], txns: [bank("2026-11-13", 300, "MyPay Repayment")] }), null);
    eq("a fee does not repay it", CR.advance({ today: T, income: [mp], txns: [bank("2026-11-13", 2, "MyPay Instant Fee")] }).cents, 30000);
    eq("two advances add up", CR.advance({ today: T, income: [mp, inc("2026-11-13", 100, "MyPay Advance")], txns: [] }).cents, 40000);
    eq("a check that landed settles it", CR.advance({ today: "2026-11-24", check: 80000, income: [mp, inc("2026-11-20", 800, "Acme Payroll")], txns: [] }), null);
    var low = home([], [], { income: [mp], set: { commitments: [{ id: "r", name: "Rent", amount: 160000, dueDay: 22 }] } });
    eq("the warning counts the smaller check", W.low(low.p, low.n).short / 100, 100);

    /* not using credit */
    var set = { on: "2026-11-01" }, Q = function (list, cards, s, read) { return CR.quit(P(CR.view({ txns: list, cards: cards || on }), cards), s || set, read === undefined ? T : read); };
    var early = buy("2026-10-25", 40, "Cafe"), late = buy("2026-11-10", 42, "Shoe Shop");
    eq("off or no card means no count", [CR.quit(P([early]), null, T), CR.quit(P([early], []), set, T)], [null, null]);
    eq("days since the last purchase", [Q([early]).days, Q([early, late]).days, Q([]).days], [20, 4, 13]);
    eq("a payment, a refund, a fee and a skipped row are not purchases", Q([early, buy("2026-11-08", -300, "Payment Thank You"), buy("2026-11-09", -20, "Shoe Shop"), buy("2026-11-09", 12, "INTEREST CHARGE ON PURCHASES"), buy("2026-11-09", 35, "Late Fee"), buy("2026-11-09", 5, "Deli", { skip: 1 })]).days, 20);
    eq("only new purchases are told", [Q([early]).fresh.length, Q([early, late]).fresh.length, Q([early, late]).ran], [0, 1, 16]);
    var seen = {}; seen[late.id] = 1;
    eq("told once", Q([early, late], null, { on: set.on, seen: seen }).fresh.length, 0);
    eq("a secured card swipe does not count", Q([bank("2026-11-10", 20, "Cafe", { account: "Credit Builder", isTransfer: 1 }), early]).days, 20);
    eq("the count stops where the bank stopped", [Q([early], null, null, "2026-11-05").days, Q([early], null, null, "2026-11-05").old, Q([buy("2026-10-15", 9, "Cafe")], null, null, "2026-11-05").mark], [11, true, 0]);
    eq("a week mark shows for a week", [Q([early]).mark, Q([buy("2026-11-06", 9, "Cafe", {})], null, { on: "2026-11-07" }).mark, Q([buy("2026-11-13", 9, "Cafe")], null, { on: "2026-11-13" }).mark], [14, 7, 0]);
    var dq = Q([early, buy("2026-11-05", -300, "Payment"), buy("2026-11-06", 12, "Interest Charge"), late]);
    eq("debt since the switch", [dq.down / 100, dq.start / 100, dq.owed / 100], [246, 1146, 900]);
    eq("debt that grew", Q([late]).down, -4200);
    eq("no start without a balance", Q([late], [{ name: V, owed: null }]).start, null);
    var N = function (o) { return Object.assign({ horizon: "pay", makesIt: true, safe: 10000, onCards: 0, due: [], period: { start: "2026-11-07" } }, o); };
    eq("half of what is safe", CR.canPay(P([]), N()).cents, 5000);
    eq("purchases held back come on top", CR.canPay(P([]), N({ onCards: 11000, safe: 5500 })).cents, 13500);
    eq("never more than is owed", [CR.canPay(P([], [{ name: V, owed: 1234 }]), N()), CR.canPay(P([], [{ name: V, owed: 0 }]), N())], [{ cents: 1234, all: true, planned: 0, card: V }, null]);
    eq("the held payment is not suggested twice", CR.canPay(P([], [{ name: V, owed: 18000 }]), N({ due: [{ card: V, cents: 15000 }] })), { cents: 3000, all: true, planned: 15000, card: V });
    eq("balance unknown uses only what was bought", [CR.canPay(P([], [{ name: V, owed: null }]), N({ onCards: 4200 })).cents, CR.canPay(P([], [{ name: V, owed: null }]), N())], [4000, null]);
    eq("quiet when money is short or a payment was made", [CR.canPay(P([]), N({ makesIt: false })), CR.canPay(P([buy("2026-11-09", -50, "Payment")]), N()), CR.canPay(P([]), N({ safe: 500 }))], [null, null, null]);
    var before = home([buy("2026-11-10", 120, "Shoe Shop")], on).n.free;
    eq("the switch changes no number", home([buy("2026-11-10", 120, "Shoe Shop")], on, { set: { noCredit: set } }).n.free, before);

    /* changing what an account is */
    var d = { settings: { bankLinks: links([V, "Checking"]) }, sfMap: { "Rewards Visa": "bank" }, sfSeen: { "sf-p": 1 }, deleted: { txns: [], income: [] },
      txns: [{ id: "sf-p", date: T, amount: 12000, categoryId: "gen", merchant: "Shoe Shop", account: V }], income: [{ id: "sf-q", date: T, amount: 30000, source: "Payment Thank You", account: V }] };
    var d2 = CR.setRole(d, V, "credit", 99);
    eq("a card moves its rows", [d2.sfMap[V], d2.income.length, d2.txns.map(function (t) { return [t.id, t.card === V, t.amount, t.pay || 0]; }), d2.deleted.income], ["credit", 0, [["sf-p", true, 12000, 0], ["sf-q", true, -30000, 1]], ["sf-q@99"]]);
    var d3 = CR.setRole(d2, V, "bank", 100);
    eq("and back again", [d3.txns.map(function (t) { return [t.id, t.account, t.isTransfer]; }), d3.sfSeen["sf-q"]], [[["sf-p", V, 0]], undefined]);

    /* the same bank twice */
    var L = [{ connectionId: "a", provider: "plaid", connectedAt: 5, institution: { name: "Big Bank" }, accounts: [{ name: "Checking", mask: "1" }, { name: "Savings", mask: "2" }] },
      { connectionId: "b", provider: "plaid", connectedAt: 9, institution: { name: "Big Bank" }, accounts: [{ name: "Savings", mask: "2" }, { name: "Checking", mask: "1" }] },
      { connectionId: "c", provider: "plaid", connectedAt: 9, institution: { name: "Other" }, accounts: [{ name: "Everyday", mask: "3" }] }];
    eq("finds the newer copy", CR.twins(L).map(function (l) { return l.connectionId; }), ["b"]);
    eq("a second login at one bank is not a copy", CR.twins([L[0], Object.assign({}, L[1], { accounts: [{ name: "Checking", mask: "9" }] })]), []);
    eq("removing a copy touches nothing", [CR.only(L, "a"), CR.only(L, "c")], [{}, { Everyday: 1 }]);

    /* rows an older build erased */
    var stones = []; for (var i = 0; i < 12; i++) stones.push("sf-gone" + i + "@1700000000000");
    var feed = [{ id: "one", account: "Checking", date: T, cents: 500, label: "Cafe" }, { id: "two", account: "Checking", date: T, cents: 700, label: "Deli" }, { id: "three", account: "Checking", date: T, cents: 900, label: "Bar" }];
    var broken = { sfSeen: { "sf-one": 1, "sf-two": 1, "sf-three": 1 }, txns: [{ id: "sf-zz", account: "Checking", date: "2026-11-13", amount: 700, merchant: "DELI" }], income: [], deleted: { txns: stones.concat("sf-one@1600000000000", "sf-three@1700000900000"), income: [] } };
    eq("erased rows come back and a person's own delete stays", CR.lost(broken, feed), { one: 1 });
    eq("no purge means nothing to bring back", CR.lost(Object.assign({}, broken, { deleted: { txns: ["sf-one@1"], income: [] } }), feed), {});
    return { pass: pass, fail: fail, log: log };
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
