/* domain core — integer-cents money math */
/* =====================================================================
   Personal Budget Tracker & Calculator — CORE DOMAIN LOGIC
   ---------------------------------------------------------------------
   Single source of truth for money math. Pure functions, integer cents
   in / integer cents out, NO side effects, NO DOM. This same file is
   unit-tested under node AND inlined verbatim into the HTML artifact so
   the shipped app and the tests run identical code.
   Spec refs are noted as (§x.y).
   ===================================================================== */
(function (root) {
  "use strict";

  /* ---------- money (§2.7 integer cents everywhere) ---------- */
  // dollars(number) -> integer cents, via round to kill float error
  function c(dollars) { return Math.round(dollars * 100); }
  // integer cents -> "$1,234.56" (negatives as -$12.00)
  function fmt(cents) {
    var n = (Math.abs(cents) / 100).toLocaleString("en-US", {
      minimumFractionDigits: 2, maximumFractionDigits: 2,
    });
    return (cents < 0 ? "\u2212\u2060$" : "$") + n;
  }

  /* ---------- dates (§8 derive Month from LOCAL components) ---------- */
  // ISODate "YYYY-MM-DD" -> Month "YYYY-MM". String slice avoids the
  // UTC toISOString() off-by-one-day trap near midnight.
  function monthOf(iso) { return String(iso).slice(0, 7); }
  function daysInMonth(month) {
    var y = +month.slice(0, 4), m = +month.slice(5, 7);
    return new Date(y, m, 0).getDate(); // day 0 of next month = last day
  }

  /* ---------- selectors (§4.2 derive, never store) ---------- */
  function isSpend(t) { return !t.isTransfer && !t.billCovered; }

  // total non-transfer outflow for a month (refunds are negative -> reduce)
  function monthSpend(txns, month) {
    return txns.reduce(function (s, t) {
      return (isSpend(t) && monthOf(t.date) === month) ? s + t.amount : s;
    }, 0);
  }
  function monthIncome(income, month) {
    // self-transfers into an account are not income (mirror of isSpend)
    return income.reduce(function (s, e) {
      return monthOf(e.date) === month && !e.isTransfer ? s + e.amount : s;
    }, 0);
  }
  // §4.2 canonical selector
  function spentForEnvelope(txns, month, categoryId) {
    return txns.reduce(function (s, t) {
      return (isSpend(t) && monthOf(t.date) === month && t.categoryId === categoryId)
        ? s + t.amount : s;
    }, 0);
  }
  function uncategorizedTotal(txns, month) {
    return spentForEnvelope(txns, month, null);
  }
  function netForMonth(income, txns, month) {
    return monthIncome(income, month) - monthSpend(txns, month);
  }

  // distinct months that have income or spend, sorted ascending
  function monthsWithData(income, txns) {
    var set = {};
    income.forEach(function (e) { set[monthOf(e.date)] = 1; });
    txns.forEach(function (t) { set[monthOf(t.date)] = 1; });
    return Object.keys(set).sort();
  }
  // trailing N months <= asOfMonth (inclusive), among months present
  function trailingMonths(allMonths, asOfMonth, n) {
    var elig = allMonths.filter(function (m) { return m <= asOfMonth; });
    return elig.slice(Math.max(0, elig.length - n));
  }

  /* ---------- §2.1 / §5 baseline income (the anchor) ---------- */
  // depositsByMonth: array of { month, cents } (already aggregated)
  function trailingAverage(deposits, n) {
    var last = deposits.slice(Math.max(0, deposits.length - n));
    if (!last.length) return 0;
    var sum = last.reduce(function (s, d) { return s + d.cents; }, 0);
    return Math.round(sum / last.length);
  }
  function trailingMin(deposits, n) {
    var last = deposits.slice(Math.max(0, deposits.length - n));
    if (!last.length) return 0;
    return last.reduce(function (m, d) { return Math.min(m, d.cents); }, Infinity);
  }
  // returns { avg3, low, safe, chosen } — safe = the conservative one (§2.1)
  function baselineIncome(deposits, method, manualCents) {
    var avg3 = trailingAverage(deposits, 3);
    var low = Math.round(trailingMin(deposits, 3) * 1.10);
    var safe = Math.min(avg3, low);
    var value;
    if (method === "AVERAGE_3M") value = avg3;
    else if (method === "TRAILING_LOW") value = low;
    else if (method === "MANUAL") value = manualCents || 0;
    else value = safe; // default: more conservative of the two
    return { avg3: avg3, low: low, safe: safe, value: value };
  }

  /* ---------- §2.4 / §5.2 runway & burn (early-warning core) ---------- */
  // coreMonthlyBurn = trailing-3M avg of NEED-class spend
  function coreMonthlyBurn(txns, categories, allMonths, asOfMonth) {
    var needIds = {};
    categories.forEach(function (cat) { if (cat.class === "NEED") needIds[cat.id] = 1; });
    var months = trailingMonths(allMonths, asOfMonth, 3);
    if (!months.length) return 0;
    var total = months.reduce(function (s, m) {
      var perMonth = txns.reduce(function (ss, t) {
        return (isSpend(t) && monthOf(t.date) === m && needIds[t.categoryId])
          ? ss + t.amount : ss;
      }, 0);
      return s + perMonth;
    }, 0);
    return Math.round(total / months.length);
  }
  // returns months of runway as a float; guards divide-by-zero
  function runwayMonths(liquidCushion, coreBurn) {
    if (coreBurn <= 0) return Infinity;
    return liquidCushion / coreBurn;
  }
  // trailing-3M average of TOTAL monthly spending (all non-transfer,
  // non-savings) — your real spending habits, not just needs.
  function spendBurn(txns, categories, allMonths, asOfMonth) {
    var saveIds = {};
    categories.forEach(function (cat) { if (cat.class === "SAVING") saveIds[cat.id] = 1; });
    var months = trailingMonths(allMonths, asOfMonth, 3);
    if (!months.length) return 0;
    var total = months.reduce(function (s, m) {
      return s + txns.reduce(function (ss, t) {
        return (isSpend(t) && monthOf(t.date) === m && !saveIds[t.categoryId]) ? ss + t.amount : ss;
      }, 0);
    }, 0);
    return Math.round(total / months.length);
  }
  // Safety net, in months: how long your liquid cushion (bank + savings)
  // covers your REAL spending if income stopped — trimmed when you're
  // outspending your income (the cushion is already eroding), and pulled
  // toward your months-of-cover goal so an ambitious goal reads stricter.
  // Considers: savings (cushion), spending habits (avgSpend), current
  // earnings (avgIncome), and the savings goal (targetMonths).
  function safetyNetMonths(cushion, avgSpend, avgIncome, targetMonths) {
    if (avgSpend <= 0) return cushion > 0 ? Infinity : 0;
    var m = Math.max(0, cushion) / avgSpend;
    // erosion: if you spend more than you earn, scale runway by the share of
    // spending your income actually covers (never below 35%).
    if (avgIncome > 0 && avgSpend > avgIncome) {
      m *= Math.max(0.35, avgIncome / avgSpend);
    }
    // goal awareness: a bigger months-of-cover goal makes the read a touch
    // more conservative until you've built past it (bounded, never > raw).
    if (targetMonths > 0 && m < targetMonths) {
      m *= 0.5 + 0.5 * (m / targetMonths);
    }
    return m;
  }
  function isoOf(y, m, d) { // m may run past December
    var x = new Date(y, m, d), p = function (n) { return (n < 10 ? "0" : "") + n; };
    return x.getFullYear() + "-" + p(x.getMonth() + 1) + "-" + p(x.getDate());
  }
  // The first of these days of the month on or after todayISO. 31 is the last day.
  function onDays(days, todayISO) {
    var y = +todayISO.slice(0, 4), m = +todayISO.slice(5, 7) - 1, best = null;
    [0, 1].forEach(function (k) {
      days.forEach(function (d) {
        var x = isoOf(y, m + k, Math.min(d, new Date(y, m + k + 1, 0).getDate()));
        if (x >= todayISO && (!best || x < best)) best = x;
      });
    });
    return best;
  }
  // The next payday for a whole paycheck setting. One found from the bank can
  // carry exact days ([1, 15]) or an nth weekday ([2, 3] is the second
  // Wednesday), and `more` holds the paychecks of a second job.
  function payNext(pay, todayISO) {
    if (!pay || !pay.payDate) return null;
    var d = null;
    if (pay.nth) {
      var y = +todayISO.slice(0, 4), m = +todayISO.slice(5, 7) - 1;
      for (var k = 0; k < 2 && !d; k++) {
        var x = isoOf(y, m + k, 1 + (pay.nth[1] - new Date(y, m + k, 1).getDay() + 7) % 7 + (pay.nth[0] - 1) * 7);
        if (x >= todayISO) d = x;
      }
    } else d = pay.days ? onDays(pay.days, todayISO) : nextPayday(pay.payDate, pay.schedule || "biweekly", todayISO);
    return (pay.more || []).reduce(function (best, p) { var n = payNext(p, todayISO); return n && n < best ? n : best; }, d);
  }
  // next payday ISO on/after today, stepping from an anchor payday by the
  // pay schedule. weekly/biweekly step by days; semimonthly is two days of the
  // month; monthly keeps the anchor day-of-month. Returns null if no anchor.
  function nextPayday(anchorISO, schedule, todayISO) {
    if (!anchorISO) return null;
    var oneDay = 86400000;
    var today = new Date(todayISO + "T00:00:00");
    var anchor = new Date(anchorISO + "T00:00:00");
    function iso(d) {
      var p = function (n) { return (n < 10 ? "0" : "") + n; };
      return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate());
    }
    if (schedule === "monthly") {
      // the 29th-31st fall on the last day of a shorter month
      var day = anchor.getDate();
      var on = function (y, m) { return new Date(y, m, Math.min(day, new Date(y, m + 1, 0).getDate())); };
      var c = on(today.getFullYear(), today.getMonth());
      if (c < today) c = on(today.getFullYear(), today.getMonth() + 1);
      return iso(c);
    }
    if (schedule === "semimonthly") {
      // two days of the month, so it never drifts the way 15-day steps do
      var a = anchor.getDate(), last = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0).getDate();
      return onDays(a === last ? [15, 31] : a === 1 || a === 15 ? [1, 15] : a < 15 ? [a, a + 15] : [a - 15, a], todayISO);
    }
    var step = schedule === "weekly" ? 7 : 14;
    // Step by calendar days, not 24-hour blocks: a clock change in between
    // used to land the payday an hour before midnight, on the day before.
    var diffDays = Math.round((today - anchor) / oneDay);
    var ahead = Math.ceil(diffDays / step) * step;
    var next = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate() + ahead);
    return iso(next);
  }
  // whole days from today to an ISO date (0 if today or past)
  function daysUntil(iso, todayISO) {
    if (!iso) return null;
    var d = Math.round((new Date(iso + "T00:00:00") - new Date(todayISO + "T00:00:00")) / 86400000);
    return Math.max(0, d);
  }

  /* ---------- §5.6 month-end projector (pace) ---------- */
  // guards daysElapsed == 0 (§5.6/§8)
  function projectSpend(spendMTD, daysElapsed, daysInMo) {
    if (daysElapsed <= 0) return 0;
    return Math.round(spendMTD / daysElapsed * daysInMo);
  }
  // §2.5 deficit flag: projected outstrips income we can reasonably expect
  function isDeficit(projectedSpend, incomeSoFar, expectedRemainingIncome) {
    return projectedSpend > incomeSoFar + (expectedRemainingIncome || 0);
  }
  // For a COMPLETED month we can flag directly on realized net < 0.
  function monthIsRed(income, txns, month) {
    return netForMonth(income, txns, month) < 0;
  }

  /* ---------- §5.1 budget allocator (50/30/20, adjustable) ---------- */
  // Split `pool` cents across items [{id, weight}] proportional to weight,
  // integer cents, remainder assigned deterministically to the largest
  // weight (tie -> first). Guarantees sum(out) === pool. (§7 rounding)
  function splitPool(pool, items) {
    var totalW = items.reduce(function (s, it) { return s + it.weight; }, 0);
    var out = {}, assigned = 0, biggest = null;
    items.forEach(function (it) {
      var share = totalW > 0 ? Math.floor(pool * it.weight / totalW) : 0;
      out[it.id] = share;
      assigned += share;
      if (!biggest || it.weight > biggest.weight) biggest = it;
    });
    var remainder = pool - assigned; // 0..items.length-1 cents
    if (biggest) out[biggest.id] += remainder;
    return out;
  }
  // ratios: {need, want, save} summing to 1. weightsByCat: {catId: weightCents}
  function allocate(baseline, ratios, categories, weightsByCat) {
    var CLASSES = ["NEED", "WANT", "SAVING"];
    var members = {}, nonEmpty = [];
    CLASSES.forEach(function (cls) {
      members[cls] = categories.filter(function (cat) {
        return cat.class === cls && !cat.archived;
      });
      if (members[cls].length) nonEmpty.push(cls);
    });
    if (!nonEmpty.length) return {};
    var pools = {
      NEED: Math.round(baseline * ratios.need),
      WANT: Math.round(baseline * ratios.want),
      SAVING: Math.round(baseline * ratios.save),
    };
    // a class with no categories must not swallow its pool — reroute it
    CLASSES.forEach(function (cls) {
      if (!members[cls].length && pools[cls] !== 0) {
        pools[nonEmpty[0]] += pools[cls];
        pools[cls] = 0;
      }
    });
    // fix rounding drift so the pools sum EXACTLY to baseline
    var drift = baseline - CLASSES.reduce(function (s, k) { return s + pools[k]; }, 0);
    pools[nonEmpty[0]] += drift;
    var result = {};
    nonEmpty.forEach(function (cls) {
      var items = members[cls].map(function (cat) {
        var w = weightsByCat[cat.id];
        return { id: cat.id, weight: (w == null ? 1 : w) };
      });
      var split = splitPool(pools[cls], items);
      Object.keys(split).forEach(function (k) { result[k] = split[k]; });
    });
    return result;
  }

  /* ---------- §5.3 sinking-fund calculator ---------- */
  function monthlySetAside(annualEstimate) { return Math.round(annualEstimate / 12); }
  function monthsUntilFunded(targetBalance, balance, setAside) {
    if (targetBalance <= balance) return 0;
    if (setAside <= 0) return Infinity;
    return Math.max(0, Math.ceil((targetBalance - balance) / setAside));
  }
  // whole months from month A ("YYYY-MM") to month B; negative if B < A
  function monthsBetween(fromMonth, toMonth) {
    var y1 = +fromMonth.slice(0, 4), m1 = +fromMonth.slice(5, 7);
    var y2 = +toMonth.slice(0, 4), m2 = +toMonth.slice(5, 7);
    return (y2 - y1) * 12 + (m2 - m1);
  }
  // Full §5.3 status for one fund as of `todayISO`
  function fundStatus(fund, todayISO) {
    var setAside = monthlySetAside(fund.annualEstimate);
    var toFunded = monthsUntilFunded(fund.targetBalance, fund.balance, setAside);
    var status = {
      setAside: setAside,
      monthsUntilFunded: toFunded,
      remaining: Math.max(0, fund.targetBalance - fund.balance),
      onTrack: true, shortfall: 0, catchUp: setAside, monthsUntilDue: null,
    };
    if (fund.dueDate) {
      var mUntilDue = Math.max(0, monthsBetween(monthOf(todayISO), monthOf(fund.dueDate)));
      status.monthsUntilDue = mUntilDue;
      var willHave = fund.balance + setAside * mUntilDue;
      status.onTrack = willHave >= fund.targetBalance;
      status.shortfall = Math.max(0, fund.targetBalance - willHave);
      status.catchUp = mUntilDue > 0
        ? Math.ceil(status.remaining / mUntilDue)
        : status.remaining; // due now: the catch-up IS the gap
    }
    return status;
  }

  /* ---------- input hygiene (view edge; keeps NaN out of the ledger) ---------- */
  // "12.34" -> 1234; ""/garbage -> null (caller decides; never NaN cents)
  function parseDollars(str) {
    if (str == null) return null;
    var s = String(str).trim().replace(/[$,]/g, "");
    // "12." (a trailing point, as typed) is 12.00; "." and "abc" are garbage
    if (!/^-?(\d+\.?\d*|\.\d+)$/.test(s)) return null;
    var n = Math.round(parseFloat(s) * 100);
    return isFinite(n) ? n : null;
  }

  /* ---------- §5.5 "can I afford this?" ---------- */
  function canAfford(amount, envelopePlanned, envelopeSpent, cushion, coreBurn, targetRunway) {
    var envelopeAfter = envelopePlanned - envelopeSpent - amount; // remaining
    var runwayBefore = runwayMonths(cushion, coreBurn);
    var runwayAfter = runwayMonths(cushion - amount, coreBurn);
    var fitsEnvelope = envelopeAfter >= 0;
    // RED = this purchase breaks the plan: busts the envelope, or is the
    // thing that pushes runway UNDER target. If runway is already below
    // target, an in-envelope buy is AMBER (the envelope already encodes
    // the conservative budget) — otherwise everything reds out and the
    // signal dies exactly when the user needs it most.
    var crossesTarget = runwayBefore >= targetRunway && runwayAfter < targetRunway;
    var verdict;
    if (!fitsEnvelope || crossesTarget) verdict = "RED";
    else if (runwayAfter < targetRunway) verdict = "AMBER";
    else verdict = "GREEN";
    return {
      fitsEnvelope: fitsEnvelope,
      envelopeAfter: envelopeAfter,
      runwayAfter: runwayAfter,
      verdict: verdict,
    };
  }

  /* ---------- month-end projection (variable spending paced) ----------
     Auto entries (income/bills/savings) land in full on the 1st, so only
     VARIABLE spending gets paced across the month (§8: no scare numbers). */
  // The daily variable-spend rate the projection runs on — and the "you're
  // spending about $X/day" the answer quotes, so the two never disagree.
  // The first days of a month are a thin sample — one big buy on the 2nd
  // projects a catastrophe. Blend toward the typical daily burn until a
  // week of data exists.
  function paceRate(variableSpendMTD, daysElapsed, typicalMonthly) {
    if (daysElapsed <= 0) return null;
    var daily = variableSpendMTD / daysElapsed;
    if (typicalMonthly > 0 && daysElapsed < 7) {
      var w = daysElapsed / 7;
      daily = w * daily + (1 - w) * (typicalMonthly / 30);
    }
    return daily;
  }
  function projectMonthEnd(netNow, variableSpendMTD, daysElapsed, daysInMo, typicalMonthly) {
    if (daysElapsed <= 0) return netNow;
    var daysLeft = Math.max(0, daysInMo - daysElapsed);
    return Math.round(netNow - paceRate(variableSpendMTD, daysElapsed, typicalMonthly) * daysLeft);
  }

  /* ---------- simple-mode verdict: this month + pace + per-day ----------
     RED   'left'  — more than what's left this month.
     RED   'pace'  — the month was on track to end positive and THIS
                     purchase tips the projection below zero.
     AMBER 'mostleft' — fits, but under 20% of what's left would remain.
     AMBER 'trend' — month already trending negative (purchase isn't the
                     cause, so warn, don't block).
     AMBER 'bigday'— costs more than ~3 days of the daily budget.
     GREEN otherwise. projectedEnd/perDay may be null (past months). */
  // leniency: 1 = neutral (discretionary). >1 = essential (food, gas, emergency)
  // — the soft AMBER warnings relax proportionally, but a hard RED (you truly
  // don't have the money / it tips the month negative) always stands.
  // ctx (all optional) unlocks the whole picture the app already knows:
  //   { bank, cushion, burn, targetRunway, daysLeft }
  // Without ctx, behavior is the original month-only model, unchanged.
  //   RED  'bank'    — more than what's in the bank (hardest floor of all).
  //   RED  'cushion' — an EMERGENCY even the safety net can't cover.
  //   AMBER'net'     — emergency the month can't cover, but the net can:
  //                    that's what it's for — route there, don't block.
  //   AMBER'dent'    — a discretionary buy that pushes the safety net below
  //                    its target: wants don't get to quietly spend the net.
  //   AMBER'squeeze' — time-aware "most of what's left": what the DAILY
  //                    budget becomes after this, given the days remaining.
  //   trend is a gradient, not a gate: essentials only hear about a deficit
  //   when the hole is deep relative to their slack.
  function simpleVerdict(amount, leftThisMonth, projectedEnd, perDay, leniency, ctx) {
    var L = (leniency && leniency > 0) ? leniency : 1;
    var x = ctx || {};
    // No bank connected: bills still due are held back before anything is
    // called safe to spend — the same hold a connected bank gets via `reserved`.
    var heldManual = x.bank == null && x.heldManual > 0 ? x.heldManual : 0;
    if (heldManual) { leftThisMonth -= heldManual; if (projectedEnd != null) projectedEnd -= heldManual; }
    var leftAfter = leftThisMonth - amount;
    var projAfter = projectedEnd == null ? null : projectedEnd - amount;
    var out = { leftAfter: leftAfter, projAfter: projAfter, leniency: L,
      bank: x.bank != null ? x.bank : null, bankAfter: null, netAfter: null, runwayAfter: null, perDayAfter: null };
    var done = function (v, r) { out.verdict = v; out.reason = r; return out; };
    out.heldManual = heldManual;
    // Two kinds of amber. Soft: the math works but it costs something you can
    // see. Hard: you are already short, or this spends money that is spoken
    // for — a want is never "your call" there, it is a stash.
    var soft = function (r) { out.tier = "soft"; return done("AMBER", r); };
    var hard = function (r) { out.tier = "hard"; return done(L < 1 ? "RED" : "AMBER", r); };
    var paceTip = projAfter != null && projectedEnd >= 0 && projAfter < 0;
    // user-set balance floor: never let the bank drop below it (0 = the
    // literal empty-account floor)
    var floor = x.floor > 0 ? x.floor : 0;
    // money already promised to recurring/upcoming bills (rent, subscriptions,
    // insurance) isn't really available — hold it back above the floor.
    var reserved = x.reserved > 0 ? x.reserved : 0;
    var effFloor = floor + reserved;
    if (x.bank != null) out.bankAfter = x.bank - amount;
    // ── Resilience score Φ ∈ [0,1] and stance (survival → building → growth).
    // Derived from the SITUATION, never identity: runway, income stability,
    // spendable buffer, trajectory. Φ bends how hard the decider pushes back on
    // discretionary spending — protective when room is thin, more permissive
    // when comfortable. Needs are never gated by it.
    var clamp01 = function (v) { return v < 0 ? 0 : v > 1 ? 1 : v; };
    var T = x.targetRunway > 0 ? x.targetRunway : 3;
    var burnV = x.burn > 0 ? x.burn : 0;
    var cushionV = x.cushion != null ? x.cushion : (x.bank != null ? x.bank : 0);
    var runwayScore = burnV > 0 ? clamp01(cushionV / burnV / T) : 1;
    var bufferScore = burnV > 0 && x.bank != null ? clamp01((x.bank - effFloor) / burnV) : 0.5;
    var stabilityScore = x.stability != null ? clamp01(x.stability) : 0.7;
    var trajScore = ((x.trajectory != null ? x.trajectory : 0) + 1) / 2;
    var phi = 0.45 * runwayScore + 0.30 * stabilityScore + 0.20 * bufferScore + 0.05 * trajScore;
    out.phi = phi;
    out.stance = phi < 0.34 ? "survival" : phi < 0.67 ? "building" : "growth";
    // In survival stance the soft warnings fire sooner. Never looser elsewhere.
    var firm = out.stance === "survival" ? 1.3 : 1;
    // strictness g: <1 tightens discretionary limits (survival), >1 loosens them
    // (growth). Calibrated so a middle Φ (~0.5) reproduces today's behavior.
    var g = 0.6 + 0.8 * phi;
    var bankShort = x.bank != null && (x.bank - amount) < floor;
    var isEmergency = L >= 3;
    // §emergency: the this-month lens is the wrong lens. When the month (or
    // the bank) can't cover it, route to the safety net instead of blocking.
    if (isEmergency && x.cushion != null && (bankShort || leftAfter < 0 || paceTip)) {
      if (amount > x.cushion) return done("RED", "cushion");
      out.netAfter = x.cushion - amount;
      out.runwayAfter = x.burn > 0 ? out.netAfter / x.burn : Infinity;
      return done("AMBER", "net");
    }
    // hard limits never bend
    if (bankShort) return done("RED", "bank");
    if (leftAfter < 0) return done("RED", "left");
    if (paceTip) return done("RED", "pace");
    // above the hard floor, but dipping into money set aside for bills still
    // due this month — a "your call", not a block (income may land first)
    if (!isEmergency && reserved > 0 && x.bank != null && (x.bank - amount) < effFloor) {
      out.reservedAfter = reserved;
      return hard("reserved");
    }
    // Hard conditions first: already on pace to be short, or the bank about
    // to slip under next month's bills. A want never gets a softer answer
    // from a check further down when one of these is true.
    if (projectedEnd != null && projectedEnd < Math.min(0, -((perDay || 0) * 3 * (L - 1)))) {
      return hard("trend");
    }
    // future outlook: the month can look fine while the BANK slips under
    // what next month's bills need — warn before the float breaks
    if (!isEmergency && x.bank != null && x.billsMonthly > 0 && x.bank - amount < x.billsMonthly) {
      out.bankAfter = x.bank - amount;
      return hard("float");
    }
    // wants crossing under the runway target warn even when the month is fine
    if (L <= 1 && x.cushion != null && x.burn > 0 && x.targetRunway > 0) {
      var rb = x.cushion / x.burn, ra = (x.cushion - amount) / x.burn;
      if (rb >= x.targetRunway && ra < x.targetRunway) {
        out.runwayAfter = ra;
        return soft("dent");
      }
    }
    // discretionary restraint: a want that eats a big slice of your spendable
    // cash earns a "your call", even when the month math allows it. Fun (0.7)
    // trips sooner than General (0.9); needs (L>=1) skip this entirely. Not a
    // block — just a nudge to sit with a large discretionary buy.
    if (L < 1 && x.bank != null) {
      var spendable = x.bank - effFloor;
      if (spendable > 0 && amount > spendable * 0.28 * L * g) return soft("want");
    }
    // soft warnings: time-aware when daysLeft is known, original rules if not
    var hasDays = x.daysLeft >= 1 && perDay != null && perDay > 0;
    if (hasDays) {
      out.perDayAfter = Math.floor(leftAfter / x.daysLeft);
      if (out.perDayAfter < perDay * (0.5 / L) * firm) return soft("squeeze");
    } else if (leftThisMonth > 0 && leftAfter < leftThisMonth * (0.2 / L) * firm) {
      return soft("mostleft");
    }
    if (!hasDays && perDay != null && perDay > 0 && amount > perDay * 3 * L / firm) {
      return soft("bigday");
    }
    return done("GREEN", "ok");
  }

  // The largest amount that still gets a GREEN answer in this state. Every
  // check in simpleVerdict only gets stricter as the amount grows, so a
  // binary search over the verdict itself finds the line; 0 when even a
  // cent isn't green (already short, or the money is spoken for).
  function maxGreen(leftThisMonth, projectedEnd, perDay, leniency, ctx, hi) {
    var green = function (a) { return simpleVerdict(a, leftThisMonth, projectedEnd, perDay, leniency, ctx).verdict === "GREEN"; };
    var top = hi > 0 ? Math.floor(hi) : 0;
    if (top < 1 || !green(1)) return 0;
    if (green(top)) return top;
    var lo = 1, h = top; // green(lo) holds, green(h) doesn't
    while (h - lo > 1) { var mid = Math.floor((lo + h) / 2); if (green(mid)) lo = mid; else h = mid; }
    return lo;
  }

  // spending buckets shown in the "Stash or spend?" picker, with how lenient
  // each is. Essentials you can't easily skip get more slack.
  var SPEND_BUCKETS = [
    { id: "emergency", label: "Emergency", icon: "🚑", leniency: 3 },
    { id: "food",      label: "Food",      icon: "🍎", leniency: 2 },
    { id: "gas",       label: "Gas",       icon: "⛽", leniency: 2 },
    { id: "bills",     label: "Bills",     icon: "🧾", leniency: 1.5 },
    { id: "general",   label: "General",   icon: "🛒", leniency: 0.9 },
    { id: "fun",       label: "Fun",       icon: "🎉", leniency: 0.7 },
  ];
  function bucketLeniency(id) {
    for (var i = 0; i < SPEND_BUCKETS.length; i++)
      if (SPEND_BUCKETS[i].id === id) return SPEND_BUCKETS[i].leniency;
    return 1;
  }

  /* ---------- §5.7 minimum-income / break-even ---------- */
  function minIncomeNeeded(envelopes, categories, sinkingFunds) {
    var byId = {}; categories.forEach(function (cat) { byId[cat.id] = cat; });
    var needs = envelopes.reduce(function (s, e) {
      var cat = byId[e.categoryId];
      return (cat && cat.class === "NEED") ? s + e.planned : s;
    }, 0);
    var sink = (sinkingFunds || []).reduce(function (s, f) {
      return s + monthlySetAside(f.annualEstimate);
    }, 0);
    return needs + sink;
  }

  var api = {
    c: c, fmt: fmt, monthOf: monthOf, daysInMonth: daysInMonth,
    monthSpend: monthSpend, monthIncome: monthIncome, spentForEnvelope: spentForEnvelope,
    uncategorizedTotal: uncategorizedTotal, netForMonth: netForMonth,
    monthsWithData: monthsWithData, trailingMonths: trailingMonths,
    trailingAverage: trailingAverage, trailingMin: trailingMin, baselineIncome: baselineIncome,
    coreMonthlyBurn: coreMonthlyBurn, runwayMonths: runwayMonths,
    spendBurn: spendBurn, safetyNetMonths: safetyNetMonths,
    nextPayday: nextPayday, payNext: payNext, daysUntil: daysUntil,
    projectSpend: projectSpend, isDeficit: isDeficit, monthIsRed: monthIsRed,
    splitPool: splitPool, allocate: allocate,
    monthlySetAside: monthlySetAside, monthsUntilFunded: monthsUntilFunded,
    monthsBetween: monthsBetween, fundStatus: fundStatus, parseDollars: parseDollars,
    canAfford: canAfford, simpleVerdict: simpleVerdict, projectMonthEnd: projectMonthEnd, paceRate: paceRate, maxGreen: maxGreen, minIncomeNeeded: minIncomeNeeded,
    SPEND_BUCKETS: SPEND_BUCKETS, bucketLeniency: bucketLeniency,
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.BudgetCore = api;
})(typeof globalThis !== "undefined" ? globalThis : (typeof self !== "undefined" ? self : this));

