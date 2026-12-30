/* receipt parser tests */
/* Fixture tests for the receipt/screenshot parser. Runs in node and is
   folded into the in-app self-check. */
(function (root) {
  "use strict";
  function runReceiptTests(R, categories) {
    var pass = 0, fail = 0, log = [];
    function ok(name, cond, detail) {
      if (cond) { pass++; log.push(["ok", name]); }
      else { fail++; log.push(["fail", name + (detail ? "  [" + detail + "]" : "")]); }
    }
    function eq(name, got, want) { ok(name, got === want, "got " + JSON.stringify(got) + " want " + JSON.stringify(want)); }
    var TODAY = "2026-07-10";

    /* --- paper receipt: grocery --- */
    var grocery = [
      "FRED MEYER", "3805 SE Hawthorne Blvd", "Portland OR 97214", "(503) 555-0134",
      "GROCERY", "MILK 2% GAL 3.49", "EGGS LG DZ 4.29", "CHKN BRST 9.87",
      "SUBTOTAL 17.65", "TAX 0.00", "TOTAL 17.65",
      "VISA TEND 17.65", "CHANGE 0.00", "07/08/2026 14:22",
    ].join("\n");
    var g = R.parseCapture(grocery, TODAY);
    eq("grocery: mode", g.mode, "receipt");
    eq("grocery: total 17.65", g.receipt.totalCents, 1765);
    ok("grocery: total was labeled", g.receipt.labeled === true);
    eq("grocery: merchant", g.receipt.merchant, "Fred Meyer");
    eq("grocery: date", g.receipt.dateISO, "2026-07-08");
    eq("grocery: category", R.guessCategory(g.receipt.merchant, categories, {}), "gro");

    /* --- paper receipt: gas, total on next line, SHOUTY --- */
    var gas = [
      "SHELL OIL 57444", "PUMP 04 REGULAR", "GALLONS 11.203", "PRICE/G $4.199",
      "FUEL TOTAL", "$47.04", "Jul 2, 2026",
    ].join("\n");
    var s = R.parseCapture(gas, TODAY);
    eq("gas: mode", s.mode, "receipt");
    eq("gas: total next-line 47.04", s.receipt.totalCents, 4704);
    eq("gas: date月", s.receipt.dateISO, "2026-07-02");
    eq("gas: category", R.guessCategory("SHELL OIL 57444", categories, {}), "trans");

    /* --- restaurant: subtotal/tip must not win --- */
    var rest = [
      "PINE STATE BISCUITS", "Server: Ash", "2x Reggie 15.00", "Coffee 3.50",
      "Subtotal 18.50", "Tax 0.00", "Tip ____", "Total 18.50", "06/28/26",
    ].join("\n");
    var r = R.parseCapture(rest, TODAY);
    eq("restaurant: total not subtotal", r.receipt.totalCents, 1850);
    eq("restaurant: date 2-digit year", r.receipt.dateISO, "2026-06-28");
    eq("restaurant: category", R.guessCategory("Pine State Biscuits restaurant", categories, {}), "dine");

    /* --- learned merchant map beats keywords --- */
    var learned = { "pine state biscuits": "vac" };
    eq("raw data after a name picks no category", R.guessCategory('Tinder {"currentRent":"gas"}', categories, {}), null);
    eq("raw data after a name is not learned", R.normMerchant('Tinder {"Shopper Statement'), "tinder");
    eq("merchantMap wins", R.guessCategory("PINE STATE BISCUITS", categories, learned), "vac");
    eq("merchantMap fuzzy (OCR jitter)", R.guessCategory("PINE STATE BISCUIT", categories, learned), "vac");

    /* --- Chime category-breakdown screenshot --- */
    var chime = [
      "9:41", "Chime", "Spending", "July",
      "Food & Drink $432.10", "Transportation $210.55", "Groceries $388.00",
      "Bills & Utilities $250.00", "Shopping $86.44",
      "Available balance $1,204.33",
    ].join("\n");
    var c = R.parseCapture(chime, TODAY);
    eq("chime: mode is list", c.mode, "list");
    eq("chime: 5 rows (balance excluded)", c.rows.length, 5);
    ok("chime: no balance row", c.rows.every(function (x) { return !/balance/i.test(x.label); }));
    eq("chime: food row cents", c.rows[0].cents, 43210);
    eq("chime: food row category", R.guessCategory(c.rows[0].label, categories, {}), "dine");
    eq("chime: transport category", R.guessCategory(c.rows[1].label, categories, {}), "trans");

    /* --- Chime transaction-list screenshot with signs --- */
    var chimeTx = [
      "Transactions", "Fred Meyer", "-$38.42", "Shell", "-$52.10",
      "Direct Deposit ACME LLC", "+$1,250.00", "Dutch Bros", "-$7.25",
    ].join("\n");
    var ct = R.parseCapture(chimeTx, TODAY);
    eq("chimeTx: mode", ct.mode, "list");
    eq("chimeTx: 4 rows", ct.rows.length, 4);
    var dep = ct.rows.filter(function (x) { return x.kind === "income"; });
    eq("chimeTx: deposit detected as income", dep.length, 1);
    eq("chimeTx: deposit cents", dep[0].cents, 125000);
    eq("chimeTx: merchant label carried from prev line", ct.rows[0].label, "Fred Meyer");

    /* --- income & refund detection without a "+" sign --- */
    var payroll = R.parseCapture(
      "Transactions\nPayroll ACME LLC\n$1,250.00\nFred Meyer\n-$38.42\nAmazon Refund\n$21.99\nMobile Check Deposit\n$300.00", TODAY);
    eq("payroll (no plus) => income", payroll.rows[0].kind, "income");
    eq("plain spend stays spend", payroll.rows[1].kind, "spend");
    eq("refund detected as refund (reduces spend, not income)", payroll.rows[2].kind, "refund");
    eq("check deposit => income", payroll.rows[3].kind, "income");
    eq("classifyRow spend default", R.classifyRow("Chevron", false), "spend");
    eq("classifyRow + sign wins", R.classifyRow("Something", true), "income");

    /* --- garbage in, empty out (no NaN, no crash) --- */
    eq("empty text", R.parseCapture("", TODAY).mode, "empty");
    eq("no-money text", R.parseCapture("hello world\nno numbers here", TODAY).mode, "empty");
    ok("phone number not money", R.parseCapture("CALL 503-555-0134 TODAY", TODAY).mode === "empty");

    /* --- future OCR-misread date falls back to today --- */
    var fut = R.parseCapture("STORE\nTOTAL 10.00\n12/25/2099", TODAY);
    eq("future date capped to today", fut.receipt.dateISO, TODAY);

    return { pass: pass, fail: fail, log: log };
  }
  if (typeof module !== "undefined" && module.exports) module.exports = { runReceiptTests: runReceiptTests };
  else root.runReceiptTests = runReceiptTests;
})(typeof globalThis !== "undefined" ? globalThis : (typeof self !== "undefined" ? self : this));

