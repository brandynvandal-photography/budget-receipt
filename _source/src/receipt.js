/* receipt & screenshot parser */
/* =====================================================================
   RECEIPT / SCREENSHOT PARSER — pure functions, no DOM, no OCR here.
   Input: raw OCR text. Output: structured suggestion(s) for the user to
   CONFIRM (never auto-committed — correct beats clever in a money app).
   Handles two shapes:
     1. A paper receipt  -> one txn  { merchant, totalCents, dateISO }
     2. A bank-app screenshot (e.g. Chime category breakdown or txn list)
        -> many rows     [ { label, cents, kind } ]
   ===================================================================== */
(function (root) {
  "use strict";

  /* ---------- money tokens ----------
     $12.34 / 12.34 / 1,234.56 / -$12.34 / +$50.00 — require 2 decimals so
     phone numbers, card digits, and qty don't match. */
  var MONEY = /([+\-–]?)\s*\$?\s*(\d{1,3}(?:,\d{3})*|\d{1,6})\.(\d{2})(?!\d)/g;

  function moneyMatches(line) {
    var out = [], m;
    MONEY.lastIndex = 0;
    while ((m = MONEY.exec(line)) !== null) {
      var cents = parseInt(m[2].replace(/,/g, ""), 10) * 100 + parseInt(m[3], 10);
      var neg = m[1] === "-" || m[1] === "–";
      var pos = m[1] === "+";
      out.push({ cents: cents, neg: neg, pos: pos });
    }
    return out;
  }

  function cleanLines(text) {
    return String(text || "").split(/\r?\n/)
      .map(function (l) { return l.replace(/\s+/g, " ").trim(); })
      .filter(function (l) { return l.length > 0; });
  }

  /* ---------- date extraction ---------- */
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function validDate(y, mo, d) {
    return y >= 2000 && y <= 2100 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31;
  }
  var MONTHS = { jan:1, feb:2, mar:3, apr:4, may:5, jun:6, jul:7, aug:8, sep:9, oct:10, nov:11, dec:12 };
  // returns ISODate or null. todayISO caps the future (OCR misreads).
  function findDate(text, todayISO) {
    var m;
    // 2026-07-10 / 2026/07/10
    m = text.match(/\b(20\d{2})[-\/](\d{1,2})[-\/](\d{1,2})\b/);
    if (m && validDate(+m[1], +m[2], +m[3])) return cap(m[1] + "-" + pad(+m[2]) + "-" + pad(+m[3]));
    // 07/10/2026 or 07/10/26 or 7-10-26
    m = text.match(/\b(\d{1,2})[\/\-](\d{1,2})[\/\-](20\d{2}|\d{2})\b/);
    if (m) {
      var y = m[3].length === 2 ? 2000 + (+m[3]) : +m[3];
      if (validDate(y, +m[1], +m[2])) return cap(y + "-" + pad(+m[1]) + "-" + pad(+m[2]));
    }
    // Jul 10, 2026 / July 10 / 10 Jul — scan ALL candidates; the first
    // letters+digits pair is often not a date ("PUMP 04").
    var re1 = /\b([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:,?\s*(20\d{2}))?\b/g;
    while ((m = re1.exec(text)) !== null) {
      var mo = MONTHS[m[1].slice(0, 3).toLowerCase()];
      var yr = m[3] ? +m[3] : +todayISO.slice(0, 4);
      if (mo && validDate(yr, mo, +m[2])) {
        var iso1 = cap(yr + "-" + pad(mo) + "-" + pad(+m[2]));
        if (iso1) return iso1;
      }
    }
    var re2 = /\b(\d{1,2})\s+([A-Za-z]{3,9})\.?\s*(20\d{2})?\b/g;
    while ((m = re2.exec(text)) !== null) {
      var mo2 = MONTHS[m[2].slice(0, 3).toLowerCase()];
      var yr2 = m[3] ? +m[3] : +todayISO.slice(0, 4);
      if (mo2 && validDate(yr2, mo2, +m[1])) {
        var iso2 = cap(yr2 + "-" + pad(mo2) + "-" + pad(+m[1]));
        if (iso2) return iso2;
      }
    }
    return null;
    function cap(iso) { return iso > todayISO ? null : iso; }
  }

  /* ---------- merchant guess (top of a paper receipt) ---------- */
  function guessMerchant(lines) {
    for (var i = 0; i < Math.min(6, lines.length); i++) {
      var l = lines[i];
      var alpha = (l.match(/[A-Za-z]/g) || []).length;
      var digits = (l.match(/\d/g) || []).length;
      if (alpha >= 3 && alpha > digits * 2 && !/receipt|welcome|thank|survey|www\.|http/i.test(l)) {
        // title-case a SHOUTING header
        var name = l.replace(/[#*|_]+/g, "").trim();
        if (name === name.toUpperCase()) {
          name = name.toLowerCase().replace(/\b[a-z]/g, function (c) { return c.toUpperCase(); });
        }
        return name.slice(0, 40);
      }
    }
    return "";
  }

  /* ---------- single-receipt total ---------- */
  var TOTAL_LABEL = /\b(grand\s*total|amount\s*due|balance\s*due|total)\b/i;
  var NOT_TOTAL = /\bsub\s*-?\s*total|total\s*(savings|saved|discount|items?|qty|tax)|tender|change|cash\s*back\b/i;

  function findTotal(lines) {
    var labeled = [];
    for (var i = 0; i < lines.length; i++) {
      var l = lines[i];
      if (TOTAL_LABEL.test(l) && !NOT_TOTAL.test(l)) {
        var ms = moneyMatches(l);
        if (!ms.length && i + 1 < lines.length) ms = moneyMatches(lines[i + 1]); // total on next line
        if (ms.length) labeled.push(ms[ms.length - 1].cents);
      }
    }
    if (labeled.length) return { cents: Math.max.apply(null, labeled), labeled: true };
    // fallback: the largest money token anywhere (receipts rarely show a value above the total)
    var all = [];
    lines.forEach(function (l) { moneyMatches(l).forEach(function (t) { all.push(t.cents); }); });
    if (all.length) return { cents: Math.max.apply(null, all), labeled: false };
    return null;
  }

  /* ---------- list mode (bank screenshots: label + amount rows) ---------- */
  var ROW_EXCLUDE = /\b(available|balance|pending\s*balance|credit\s*limit|limit|rewards?|cash\s*back|round\s*-?\s*ups?|save\s*when|spending\s*account|checking|savings|total)\b/i;
  // income even without a "+" sign: payroll & deposit language
  var INCOME_HINT = /\b(direct\s*dep(osit)?|payroll|paycheck|pay\s*check|salary|deposit|dd\s*payment|transfer\s*(in|from)|zelle\s*from|venmo\s*from|payment\s*from)\b/i;
  // merchant refunds reduce the category's spend — they are NOT income (§8)
  var REFUND_HINT = /\b(refund(ed)?|return(ed)?|reversal|chargeback|credit\s*memo)\b/i;
  function classifyRow(label, pos) {
    if (REFUND_HINT.test(label)) return "refund";
    if (pos || INCOME_HINT.test(label)) return "income";
    return "spend";
  }

  function parseListRows(lines) {
    var rows = [];
    for (var i = 0; i < lines.length; i++) {
      var l = lines[i];
      var ms = moneyMatches(l);
      if (ms.length !== 1) continue;                    // one amount per row
      var label = l.replace(MONEY, " ").replace(/\s+/g, " ").replace(/[·•|>._-]+$/g, "").trim();
      MONEY.lastIndex = 0;
      if (label.length < 2) {
        // amount-only line: label probably on the previous line
        var prev = lines[i - 1];
        if (prev && !moneyMatches(prev).length && /[A-Za-z]{3}/.test(prev) && !ROW_EXCLUDE.test(prev)) {
          label = prev.replace(/[·•|>._-]+$/g, "").trim();
        }
      }
      if (label.length < 2) continue;
      if (ROW_EXCLUDE.test(label)) continue;
      if (!/[A-Za-z]{2}/.test(label)) continue;
      var t = ms[0];
      rows.push({
        label: label.slice(0, 40),
        cents: t.cents,
        kind: classifyRow(label, t.pos),
      });
    }
    return rows;
  }

  /* ---------- category guessing ---------- */
  // keyword -> preferred category id (matches the app's seed ids; falls back by name)
  var KEYWORDS = [
    [/fred\s*meyer|safeway|kroger|albertsons?|winco|costco|walmart|trader\s*joe|whole\s*foods|aldi|grocer|market|qfc|food\s*4\s*less|groceries/i, "gro", "Groceries"],
    [/shell|chevron|arco|exxon|mobil|texaco|76|circle\s*k|gas|fuel|les\s*schwab|jiffy\s*lube|autozone|o'?reilly|napa|firestone|discount\s*tire|car\s*wash|parking|toll|transport|uber|lyft/i, "trans", "Transportation"],
    [/restaurant|mcdonald|burger|taco|pizza|starbucks|dutch\s*bros|cafe|coffee|chipotle|subway|kfc|wendy|deli|brew|bar\s|grill|thai|pho|sushi|food\s*&?\s*drink|dining|doordash|grubhub|fast\s*food/i, "dine", "Food & drinks"],
    [/electric|energy|power|water|sewer|utility|utilities|internet|comcast|xfinity|spectrum|verizon|t-?mobile|at&?t|phone\s*bill/i, "util", "Utilities"],
    [/insurance|geico|progressive|state\s*farm|allstate|farmers/i, "ins", "Insurance"],
    [/rent|landlord|property\s*mgmt|apartments?/i, "rent", "Rent"],
    [/hotel|motel|airbnb|airline|alaska\s*air|delta|united|southwest|flight|camp|travel|vacation/i, "vac", "Vacation"],
  ];

  // Some banks leave raw data after the name. It says nothing about the store.
  function noData(s) { s = String(s || ""); return s.replace(/\s*(?:[{[]\s*)+(?:\\?["'“”]|&quot;|\w+\s*:|$)[\s\S]*$/, "") || s; }
  function normMerchant(s) {
    return noData(s).toLowerCase().replace(/[^a-z0-9 ]/g, "").replace(/\s+/g, " ").trim().slice(0, 40);
  }

  // merchantMap (learned) wins over keywords. categories used to verify the id exists.
  function guessCategory(label, categories, merchantMap) {
    label = noData(label);
    var key = normMerchant(label);
    if (!key) return null;
    var byId = {}; var byName = {};
    (categories || []).forEach(function (c) { byId[c.id] = c; byName[c.name.toLowerCase()] = c; });
    if (merchantMap) {
      // exact, then prefix/contains for OCR jitter
      if (merchantMap[key] && byId[merchantMap[key]]) return merchantMap[key];
      var keys = Object.keys(merchantMap);
      for (var i = 0; i < keys.length; i++) {
        var k = keys[i];
        if (k.length >= 4 && (key.indexOf(k) !== -1 || k.indexOf(key) !== -1) && byId[merchantMap[k]]) {
          return merchantMap[k];
        }
      }
    }
    for (var j = 0; j < KEYWORDS.length; j++) {
      var row = KEYWORDS[j];
      if (row[0].test(label)) {
        if (byId[row[1]]) return row[1];
        var byN = byName[row[2].toLowerCase()];
        if (byN) return byN.id;
      }
    }
    return null;
  }

  /* ---------- entry point ---------- */
  // returns { mode: "receipt"|"list"|"empty", receipt?, rows? }
  function parseCapture(text, todayISO) {
    var lines = cleanLines(text);
    if (!lines.length) return { mode: "empty" };
    var rows = parseListRows(lines);
    var total = findTotal(lines);
    var hasTotalLabel = lines.some(function (l) { return TOTAL_LABEL.test(l) && !NOT_TOTAL.test(l); });
    // A paper receipt has a labeled total; a bank screenshot is many rows without one.
    if (rows.length >= 3 && !hasTotalLabel) {
      return { mode: "list", rows: rows };
    }
    if (total) {
      return {
        mode: "receipt",
        receipt: {
          merchant: guessMerchant(lines),
          totalCents: total.cents,
          labeled: total.labeled,
          dateISO: findDate(lines.join(" \n"), todayISO) || todayISO,
        },
      };
    }
    if (rows.length) return { mode: "list", rows: rows };
    return { mode: "empty" };
  }

  var api = {
    parseCapture: parseCapture, parseListRows: parseListRows, findTotal: findTotal, classifyRow: classifyRow,
    findDate: findDate, guessMerchant: guessMerchant, guessCategory: guessCategory,
    normMerchant: normMerchant, cleanLines: cleanLines,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.BudgetReceipt = api;
})(typeof globalThis !== "undefined" ? globalThis : (typeof self !== "undefined" ? self : this));

