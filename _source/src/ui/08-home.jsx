function Home(p) {
  const {
    categories,
    txns,
    month,
    planned,
    settings,
    burn,
    runway,
    monthNet,
    monthIncomeC,
    monthSpendC,
    uncat,
    sinkingFunds,
    income,
    dataMonths,
    setMonth,
    setTab,
    baseline,
  } = p;
  const inProgress = month === CURRENT_MONTH;
  const wants = categories.filter((c) => c.class === "WANT" && !c.archived);
  const wantRows = wants
    .map((cat) => {
      const pl = planned(cat.id),
        sp = C.spentForEnvelope(txns, month, cat.id);
      return {
        cat,
        planned: pl,
        spent: sp,
        left: pl - sp,
      };
    })
    .filter((r) => r.planned > 0 || r.spent !== 0);
  const wantLeft = wantRows.reduce((s, r) => s + r.left, 0);
  const daysLeft = inProgress ? Math.max(0, C.daysInMonth(month) - +TODAY.slice(8, 10)) : 0;
  const hasBudget = wantRows.length > 0;
  const attention = [];
  if (uncat !== 0)
    attention.push({
      key: "uncat",
      tone: "warn",
      ic: "\u{1F3F7}",
      title: "Sort " + fmt0(uncat) + " of mystery spending",
      sub: "Unlabeled money can't be budgeted \u2014 tap to fix",
      go: () => setTab("activity"),
    });
  sinkingFunds.forEach((f) => {
    const st = C.fundStatus(f, TODAY);
    if (!st.onTrack)
      attention.push({
        key: f.id,
        tone: "crit",
        ic: "\u23F3",
        title: f.name + " fund is behind",
        sub: "Put in " + money(st.catchUp) + "/mo to be ready in time",
        go: () => setTab("funds"),
      });
  });
  if (!inProgress && monthNet < 0)
    attention.push({
      key: "deficit",
      tone: "crit",
      ic: "\u25BE",
      title: monthLabel(month) + " ended in the red",
      sub: fmt0(-monthNet) + " more went out than came in",
      go: () => setTab("activity"),
    });
  if (dataMonths.length === 0)
    attention.push({
      key: "start",
      tone: "good",
      ic: "\u2726",
      title: "Start by adding your income",
      sub: "Tap + and log a deposit \u2014 everything builds from that",
      go: null,
    });
  return (
    <div>
      <section className="card">
        <h3>
          {"Left for fun & extras \xB7 "}
          {monthLabel(month)}
        </h3>
        <div className={"hero-val" + (wantLeft < 0 ? " overspent" : "")}>
          {hasBudget ? fmt0(wantLeft) : "$0"}
        </div>
        <div className="hero-cap">
          {!hasBudget
            ? "Set a budget to see what's safe to spend."
            : wantLeft < 0
              ? "Over this month's fun budget \u2014 needs aren't counted here."
              : inProgress
                ? daysLeft + (daysLeft === 1 ? " day" : " days") + " left in the month"
                : monthLabel(month) + " is closed"}
        </div>
        {wantRows.length > 0 && (
          <div className="want-rows">
            {wantRows.map((r) => (
              <EnvelopeRow key={r.cat.id} r={r} compact={true} />
            ))}
          </div>
        )}
      </section>
      <AffordCheck
        {...{
          categories,
          txns,
          month,
          planned,
          settings,
          burn,
        }}
      />
      <div className="tiles">
        <div className="tile">
          <div className="t-label">This month</div>
          <div className={"t-val " + (monthNet > 0 ? "pos" : monthNet < 0 ? "negv" : "")}>
            {monthNet > 0 ? "+" : ""}
            {fmt0(monthNet)}
          </div>
          <div className="t-cap">
            {fmt0(monthIncomeC)}
            {" in \xB7 "}
            {fmt0(monthSpendC)}
            {" out"}
          </div>
        </div>
        <div className="tile">
          <div className="t-label">Safety net</div>
          <div className="t-val">{runway === Infinity ? "\u2014" : runway.toFixed(1) + " mo"}</div>
          <div className="t-cap">if income stopped</div>
        </div>
        <div className="tile">
          <div className="t-label">Safe to plan</div>
          <div className="t-val">{fmt0(baseline.value)}</div>
          <div className="t-cap">per month</div>
        </div>
      </div>
      <section className="card">
        <h3>Needs your attention</h3>
        {attention.length === 0 && (
          <div
            className="attn"
            style={{
              cursor: "default",
            }}
          >
            <div className="a-ic good">✓</div>
            <div className="a-tx">
              <div className="a-title">All clear</div>
              <div className="a-sub">Nothing needs a decision right now</div>
            </div>
          </div>
        )}
        {attention.map((a) => (
          <button key={a.key} className="attn" onClick={a.go || void 0}>
            <div className={"a-ic " + a.tone}>{a.ic}</div>
            <div className="a-tx">
              <div className="a-title">{a.title}</div>
              <div className="a-sub">{a.sub}</div>
            </div>
            {a.go && <span className="chev">›</span>}
          </button>
        ))}
      </section>
      {dataMonths.length > 0 && (
        <section className="card">
          <h3>Ahead or behind, month by month</h3>
          <NetChart
            {...{
              income,
              txns,
              dataMonths,
              month,
              setMonth,
            }}
          />
          <div className="chart-note">Money in minus money out. Tap a month to view it.</div>
        </section>
      )}
    </div>
  );
}
function Swiper({ labels, children }) {
  const ref = useRef(null);
  const [idx, setIdx] = useState(0);
  const kids = React.Children.toArray(children);
  const onScroll = () => {
    const el = ref.current;
    if (!el) return;
    const i = Math.round(el.scrollLeft / el.clientWidth);
    if (i !== idx) setIdx(i);
  };
  const go = (i) => {
    const el = ref.current;
    if (el)
      el.scrollTo({
        left: i * el.clientWidth,
        behavior: "smooth",
      });
  };
  return (
    <div className="swiper">
      <div className="swipe-track" ref={ref} onScroll={onScroll}>
        {kids.map((k, i) => (
          <div className={"swipe-cell" + (i === idx ? " cur" : "")} key={i}>
            {k}
          </div>
        ))}
      </div>
      <div className="dots">
        {kids.map((k, i) => (
          <button
            key={i}
            className={"dot" + (i === idx ? " on" : "")}
            aria-label={(labels && labels[i]) || "card " + (i + 1)}
            onClick={() => go(i)}
          />
        ))}
      </div>
    </div>
  );
}
function SimpleHome(p) {
  const {
    month,
    monthIncomeC,
    monthSpendC,
    monthNet,
    settings,
    burn,
    runway,
    baseline,
    income,
    txns,
    dataMonths,
    setMonth,
    savedTotal,
    totalCushion,
    availableNow,
    setSetting,
    addTxn,
  } = p;
  const dayNum = +TODAY.slice(8, 10);
  const daysInMo = C.daysInMonth(month);
  const daysRemaining = inProgressCalc() ? Math.max(1, daysInMo - dayNum + 1) : 0;
  function inProgressCalc() {
    return month === CURRENT_MONTH;
  }
  const perDay = daysRemaining > 0 && monthNet > 0 ? Math.floor(monthNet / daysRemaining) : null;
  // money until next paycheck: spendable buffer (bank minus your floor)
  // divided across the days until your next check
  const pcSched = (settings.paycheck || {}).schedule || "biweekly";
  const nextPay = C.nextPayday((settings.paycheck || {}).payDate, pcSched, TODAY);
  const daysToPay = C.daysUntil(nextPay, TODAY);
  const floorC = settings.balanceFloor || 0;
  const untilPay = availableNow != null ? Math.max(0, availableNow - floorC) : null;
  const perDayToPay = daysToPay > 0 && untilPay != null ? Math.floor(untilPay / daysToPay) : null;
  const savingIdSet = {};
  (p.categories || []).forEach((c) => {
    if (c.class === "SAVING") savingIdSet[c.id] = 1;
  });
  const variableSpendMTD = txns.reduce(
    (sum, t) =>
      C.monthOf(t.date) === month &&
      !t.isTransfer &&
      !t.billCovered &&
      t.categoryId !== "bills" &&
      !String(t.id || "").startsWith("rec") &&
      !savingIdSet[t.categoryId]
        ? sum + t.amount
        : sum,
    0,
  );
  const savedMTD = txns.reduce(
    (sum, t) => (C.monthOf(t.date) === month && savingIdSet[t.categoryId] ? sum + t.amount : sum),
    0,
  );
  const outC = monthSpendC - savedMTD;
  const projectedEnd =
    inProgressCalc() && dayNum >= 3
      ? C.projectMonthEnd(monthNet, variableSpendMTD, dayNum, daysInMo, burn)
      : null;
  const inProgress = inProgressCalc();
  const daysLeft = inProgress ? Math.max(0, daysInMo - dayNum) : 0;
  const [amt, setAmt] = useState("");
  const [bucket, setBucket] = useState(null);
  const [askFocus, setAskFocus] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const askRef = useRef(null);
  const cents = C.parseDollars(amt.replace(/\.$/, ""));
  const leniency = C.bucketLeniency(bucket);
  // Money owed but not yet spent this month, reserved before we say you can
  // spend. Two sources: (1) manual upcoming/one-off items you enter, still due
  // today-or-later; (2) recurring bills DETECTED automatically from spending
  // you or the bank tag "Bills" — reserve what a typical month still has coming.
  const todayDay = +TODAY.slice(8, 10);
  const commitList = settings.commitments || [];
  const manualMonthly = commitList.reduce((s, c) => s + (c.amount > 0 ? c.amount : 0), 0);
  const manualReserveC = commitList.reduce(
    (s, c) => (c.amount > 0 && (c.dueDay || 1) >= todayDay ? s + c.amount : s),
    0,
  );
  const billsInMonth = (m) =>
    txns.reduce(
      (s, t) => (t.categoryId === "bills" && !t.isTransfer && C.monthOf(t.date) === m ? s + t.amount : s),
      0,
    );
  const recentBillMonths = (dataMonths || []).filter((m) => m < CURRENT_MONTH).slice(-3);
  const billsTypical = recentBillMonths.length
    ? Math.round(recentBillMonths.reduce((s, m) => s + billsInMonth(m), 0) / recentBillMonths.length)
    : 0;
  // subtract bills the user already tracks manually, so they aren't counted twice
  const autoBillsC = Math.max(0, billsTypical - manualMonthly - billsInMonth(CURRENT_MONTH));
  const reservedC = manualReserveC + autoBillsC;
  // income stability (1 = steady, 0 = volatile) from deposit history, and a
  // simple trajectory (building vs deficit) — these feed the resilience score Φ.
  const incByMonth = {};
  (income || []).forEach((e) => {
    const m = C.monthOf(e.date);
    incByMonth[m] = (incByMonth[m] || 0) + e.amount;
  });
  const incVals = Object.keys(incByMonth)
    .filter((m) => m < CURRENT_MONTH)
    .map((m) => incByMonth[m]);
  let incStability = 0.7;
  if (incVals.length >= 2) {
    const mean = incVals.reduce((s, x) => s + x, 0) / incVals.length;
    const varc = incVals.reduce((s, x) => s + (x - mean) * (x - mean), 0) / incVals.length;
    incStability = mean > 0 ? Math.max(0, Math.min(1, 1 - Math.sqrt(varc) / mean)) : 0.5;
  }
  const trajectory = monthNet > 0 ? 1 : monthNet < 0 ? -1 : 0;
  // Pay-period horizon: with a payday anchor and a real bank balance, the
  // spend/stash decision asks "does this still leave me okay until my next
  // paycheck?" — the spendable buffer (bank − floor) paced over days-to-payday —
  // instead of the calendar month (whose "rest of month" collapses near the 31st
  // and never matches biweekly checks). Falls back to the month when no payday
  // or bank balance is set. simpleVerdict is horizon-agnostic; only inputs change.
  // Income modes: "paycheck" (default) and "hourly" pace to the next payday;
  // "freelance" has no payday, so the bank buffer is paced across the days
  // left in the month instead — every deposit that lands simply extends it.
  const incomeMode = settings.incomeMode || "paycheck";
  const freelance = incomeMode === "freelance";
  const payHorizon = !freelance && inProgress && !!(nextPay && daysToPay > 0 && untilPay != null);
  const flHorizon = freelance && inProgress && untilPay != null;
  const flDays = Math.max(1, daysRemaining);
  const flPerDay = untilPay != null ? Math.floor(untilPay / flDays) : null;
  const projectedAtPay =
    payHorizon && dayNum >= 3
      ? C.projectMonthEnd(untilPay, variableSpendMTD, dayNum, dayNum + daysToPay, burn)
      : null;
  const vLeft = flHorizon ? untilPay : payHorizon ? untilPay : monthNet;
  const vProjected = flHorizon
    ? dayNum >= 3
      ? C.projectMonthEnd(untilPay, variableSpendMTD, dayNum, daysInMo, burn)
      : null
    : payHorizon
      ? projectedAtPay
      : projectedEnd;
  const vPerDay = flHorizon ? flPerDay : payHorizon ? perDayToPay : perDay;
  const vCtx = {
    bank: availableNow,
    floor: settings.balanceFloor || 0,
    reserved: reservedC,
    heldManual: availableNow == null ? reservedC : 0,
    cushion: totalCushion,
    burn,
    targetRunway: settings.targetRunway,
    stability: incStability,
    trajectory,
    daysLeft: payHorizon ? daysToPay : inProgress ? daysRemaining : null,
  };
  const v =
    cents != null && cents > 0 && bucket
      ? C.simpleVerdict(cents, vLeft, vProjected, vPerDay, leniency, vCtx)
      : null;
  const prevVerdict = useRef(null);
  useEffect(() => {
    const cur = v ? v.verdict : null;
    if (cur && cur !== prevVerdict.current && navigator.vibrate) {
      navigator.vibrate(cur === "RED" ? [10, 40, 10] : cur === "AMBER" ? 14 : 8);
    }
    prevVerdict.current = cur;
  }, [v && v.verdict]);
  const periodTail = payHorizon ? "until payday" : "this month";
  const periodDaysN = payHorizon ? daysToPay : daysRemaining;
  // A negative figure never reads as one on a phone (the sign wraps away); say it in words.
  const shortfall = (c) => (c < 0 ? money(-c) + " short" : money(c) + " left");
  // Rates and thresholds read as whole dollars, floored so they never overstate.
  const wholeDollars = (c) => fmt0(Math.floor(Math.max(0, c || 0) / 100) * 100);
  const vLeftShown = availableNow == null ? vLeft - reservedC : vLeft;
  // Two rates make the pace actionable: what you're spending per day now
  // (the projection's own rate) and what's left per day for the stretch.
  const paceNow = dayNum >= 3 ? C.paceRate(variableSpendMTD, dayNum, burn) : null;
  const perDayLeft =
    periodDaysN > 0 && vLeftShown != null ? Math.floor(Math.max(0, vLeftShown) / periodDaysN) : vPerDay;
  const copy =
    v &&
    {
      bank: {
        ic: "\u2715",
        head: tr("v_stash"),
        sub:
          (settings.balanceFloor || 0) > 0
            ? "That would drop you to " +
              money(v.bankAfter || 0) +
              " \u2014 under the " +
              money(settings.balanceFloor) +
              " floor you set."
            : "That's more than what's in the bank \u2014 you have " + money(v.bank || 0) + " right now.",
      },
      cushion: {
        ic: "\u2715",
        head: tr("v_stash"),
        sub:
          "Even your safety net can't cover this \u2014 bank + savings comes to " + money(totalCushion) + ".",
      },
      net: {
        ic: "\u25b3",
        head: tr("v_safetynet"),
        sub:
          "An emergency is what it's for \u2014 you'd have " +
          money(v.netAfter || 0) +
          " of cover left" +
          (v.runwayAfter != null && v.runwayAfter !== Infinity
            ? " (\u2248 " + v.runwayAfter.toFixed(1) + " mo)"
            : "") +
          ".",
      },
      dent: {
        ic: "\u25B3",
        head: tr("v_pinch"),
        sub:
          "It fits your budget, but it drops your safety net below your " +
          settings.targetRunway +
          "-month goal.",
      },
      squeeze: {
        ic: "\u25B3",
        head: tr("v_pinch"),
        sub:
          "It fits, but it cuts what you can spend each day from " +
          wholeDollars(perDayLeft) +
          " to " +
          wholeDollars(v.perDayAfter) +
          " for the " +
          periodDaysN +
          " days " +
          (payHorizon ? "until payday" : "left in " + monthLabel(month)) +
          ".",
      },
      left: {
        ic: "\u2715",
        head: tr("v_stash"),
        sub:
          "That's more than you have left \u2014 you'd be " +
          money(-v.leftAfter) +
          " past " +
          (payHorizon
            ? "your buffer until payday"
            : flHorizon
              ? "what's in the bank this month"
              : v.heldManual > 0
                ? "what's left after bills held"
                : "what came in this month") +
          ".",
      },
      pace: {
        ic: "\u2715",
        head: tr("v_stash"),
        sub:
          (payHorizon ? "It would tip you into the red: " : "It would tip the month into the red: ") +
          (paceNow != null ? "at about " + fmt0(paceNow) + "/day" : "at your pace") +
          (payHorizon
            ? " you'd be " + shortfall(v.projAfter) + " at payday."
            : " you'd end " + monthLabel(month) + " " + shortfall(v.projAfter) + ".") +
          (perDayLeft != null ? " Skip it and " + wholeDollars(perDayLeft) + "/day keeps you even." : ""),
      },
      mostleft: {
        ic: "\u25B3",
        head: tr("v_pinch"),
        sub:
          "It's most of what's left \u2014 only " +
          money(v.leftAfter) +
          " would remain " +
          (payHorizon ? "until payday" : "for the rest of " + monthLabel(month)) +
          ".",
      },
      trend: {
        ic: v.verdict === "RED" ? "\u2715" : "\u25B3",
        head: v.verdict === "RED" ? tr("v_stash") : tr("v_need"),
        sub:
          (paceNow != null
            ? "You're spending about " +
              fmt0(paceNow) +
              "/day. " +
              wholeDollars(perDayLeft) +
              "/day is what's left " +
              periodTail +
              ", so even"
            : "Even") +
          " without this you'd " +
          (payHorizon
            ? "be " + shortfall(vProjected == null ? 0 : vProjected) + " at payday."
            : "end " + monthLabel(month) + " " + shortfall(vProjected == null ? 0 : vProjected) + "."),
      },
      bigday: {
        ic: "\u25B3",
        head: tr("v_pinch"),
        sub:
          "That's " +
          (perDayLeft ? Math.round(cents / perDayLeft) : 0) +
          " days of budget in one go \u2014 about " +
          wholeDollars(perDayLeft) +
          "/day is left " +
          periodTail +
          ".",
      },
      want: {
        ic: "\u25B3",
        head: tr("v_pinch"),
        sub:
          "That's a big bite of your cash for a want \u2014 you'd have " +
          money(v.bankAfter || 0) +
          " left in the bank.",
      },
      float: {
        ic: v.verdict === "RED" ? "\u2715" : "\u25B3",
        head: v.verdict === "RED" ? tr("v_stash") : tr("v_need"),
        sub:
          "That would leave " +
          money(v.bankAfter || 0) +
          " in the bank \u2014 under what next month's bills need.",
      },
      reserved: {
        ic: v.verdict === "RED" ? "\u2715" : "\u25B3",
        head: v.verdict === "RED" ? tr("v_stash") : tr("v_need"),
        sub:
          "This dips into the " +
          money(v.reservedAfter || 0) +
          " set aside for bills still due this month \u2014 you'd have " +
          money(v.bankAfter || 0) +
          " in the bank.",
      },
      ok: {
        ic: "\u2713",
        head: tr("v_spend"),
        sub:
          (leniency > 1 && cents > (vPerDay || 0) * 3
            ? "Essentials get some slack \u2014 you'd have " +
              money(v.leftAfter) +
              " left " +
              periodTail +
              "."
            : "You'd still have " + money(v.leftAfter) + " left " + periodTail + ".") +
          (leniency <= 1 && (settings.savingsGoal || 0) > 0 && savedTotal < settings.savingsGoal
            ? " Or stash it \u2014 " +
              money(cents) +
              " closer to your " +
              fmt0(settings.savingsGoal) +
              " goal."
            : "") +
          (v.heldManual > 0 ? " That's after " + money(v.heldManual) + " held for bills." : ""),
      },
    }[v.reason];
  // Survival stance: say plainly why the answer is firmer than the month math.
  if (copy && v.stance === "survival") {
    if (v.tier === "hard" && v.verdict === "AMBER")
      copy.sub += " Your safety net is thin right now \u2014 plan for it.";
    else if (v.tier === "soft") copy.sub += " Money's tight this stretch.";
  }
  // The receipt under every answer: the same three numbers each time, so the
  // answer turns into a plan — what's left after this, the pace to hold for
  // the days that remain (days-to-payday lives here now, not on the top
  // card), and the amount that would still get a green answer.
  const rcDays = periodDaysN > 0 ? periodDaysN : null;
  const rcPerDayAfter = v && rcDays ? Math.max(0, Math.floor(v.leftAfter / rcDays)) : null;
  const rcFine = v ? C.maxGreen(vLeft, vProjected, vPerDay, leniency, vCtx, Math.max(cents, vLeft, 0)) : null;
  const rcBucketFor =
    {
      emergency: "for an emergency",
      food: "for food",
      gas: "for gas",
      bills: "for bills",
      general: "for general buys",
      fun: "for fun",
    }[bucket] || "";
  const rcPayAmt = (settings.paycheck || {}).amount || 0;
  const rcDaysNote = payHorizon
    ? daysToPay + (daysToPay === 1 ? " day to payday" : " days to payday")
    : rcDays != null
      ? rcDays + (rcDays === 1 ? " day left in " : " days left in ") + monthLabel(month)
      : periodTail;
  const rcFineNote =
    rcFine > 0
      ? rcBucketFor
      : payHorizon && rcPayAmt > 0
        ? fmt0(rcPayAmt) + " lands in " + daysToPay + (daysToPay === 1 ? " day" : " days")
        : payHorizon
          ? "until payday"
          : "this month";
  const receipt = v && (
    <div className="tilerow receipt" aria-label="What this does">
      <div className="minitile">
        <div className="mt-label">{tr("r_after")}</div>
        <div className="mt-val">
          {v.leftAfter < 0 ? fmt0(-v.leftAfter) + " short" : wholeDollars(v.leftAfter)}
        </div>
        <div className="mt-note">
          {v.leftAfter < 0 ? "past what's left" : "of " + wholeDollars(vLeftShown)}
        </div>
      </div>
      <div className="minitile">
        <div className="mt-label">{tr("r_perday")}</div>
        <div className="mt-val">{rcPerDayAfter != null ? wholeDollars(rcPerDayAfter) : "\u2014"}</div>
        <div className="mt-note">{rcDaysNote}</div>
      </div>
      <div className="minitile">
        <div className="mt-label">{tr("r_fine")}</div>
        <div className="mt-val">{wholeDollars(rcFine)}</div>
        <div className="mt-note">{rcFineNote}</div>
      </div>
    </div>
  );
  // Close the loop: the verdict becomes an action. GREEN logs the purchase,
  // RED stashes the amount toward the goal instead, AMBER offers both — every
  // answer leaves a mark instead of evaporating.
  const BUCKET_CAT = {
    emergency: "gen",
    food: "gro",
    gas: "trans",
    bills: "bills",
    general: "gen",
    fun: "dine",
  };
  const logAsk = () => {
    if (!(cents > 0) || !addTxn) return;
    const cat = BUCKET_CAT[bucket] || "gen";
    const bl = (
      C.SPEND_BUCKETS.find((b) => b.id === bucket) || {
        label: "Spend",
      }
    ).label;
    addTxn({
      date: TODAY,
      merchant: "Asked · " + bl,
      amount: (cents / 100).toFixed(2),
      categoryId: (p.categories || []).some((c) => c.id === cat) ? cat : "gen",
    });
    buzz(8);
    setAmt("");
    setBucket(null);
  };
  const stashAsk = () => {
    if (!(cents > 0) || !addTxn) return;
    const sc = (p.categories || []).find((c) => c.class === "SAVING");
    addTxn({
      date: TODAY,
      merchant: "Stashed instead",
      amount: (cents / 100).toFixed(2),
      categoryId: sc ? sc.id : null,
    });
    buzz([8, 30, 8]);
    setAmt("");
    setBucket(null);
  };
  const buckets = C.SPEND_BUCKETS;
  // jar levels: savings fills toward the goal; the month's jar drains as
  // spending eats the income (empty + red once overspent)
  const savingsLevel =
    (settings.savingsGoal || 0) > 0 ? savedTotal / settings.savingsGoal : savedTotal > 0 ? 0.55 : 0;
  const goSet = (grp) => {
    try {
      localStorage.setItem("stash.open", grp);
    } catch (e) {}
    p.setTab("settings");
  };
  // "Make answers real": the onboarding's closing checklist, carried onto Home
  // until each item is done or the person hides it (a synced setting, so it
  // hides on every device).
  const ckItems = [];
  if (!(settings.bankLinks || []).length && availableNow == null && !(monthIncomeC > 0))
    ckItems.push({
      k: "in",
      t: "Log your income, or connect a bank",
      s: "Tap + to log a deposit, or connect a bank so it tracks itself.",
      go: () => goSet("banks"),
    });
  if ((settings.incomeMode || "paycheck") !== "freelance" && !(settings.paycheck || {}).payDate)
    ckItems.push({
      k: "pay",
      t: "Set your payday",
      s: "Paces every answer to your next check.",
      go: () => goSet("plan"),
    });
  if (!(settings.commitments || []).length)
    ckItems.push({
      k: "bills",
      t: "Add your bills",
      s: "Rent and the must-pays get held back before anything is called safe to spend.",
      go: () => goSet("bills"),
    });
  if (!(settings.lock && settings.lock.enabled))
    ckItems.push({
      k: "lock",
      t: "Turn on a PIN",
      s: "Keeps balances private if someone picks up your phone.",
      go: () => goSet("privacy"),
    });
  const checklistCard =
    !settings.checklistHidden && ckItems.length ? (
      <section className="card" aria-label="Next steps">
        {ckItems.map((it) => (
          <button
            key={it.k}
            className="row"
            style={{
              display: "block",
              width: "100%",
              textAlign: "left",
              background: "none",
              border: 0,
              padding: "9px 0",
              cursor: "pointer",
              color: "inherit",
              font: "inherit",
            }}
            onClick={it.go}
          >
            <div className="row-line">
              <span className="row-name">{it.t}</span>
              <span className="row-amt">›</span>
            </div>
            <div className="sub">{it.s}</div>
          </button>
        ))}
        <div
          className="btn-row"
          style={{
            marginTop: 4,
          }}
        >
          <button className="btn quiet" onClick={() => setSetting("checklistHidden", true)}>
            Hide this
          </button>
        </div>
      </section>
    ) : null;
  const leftLevel = monthIncomeC > 0 ? monthNet / monthIncomeC : 0;
  return (
    <div className="bankish">
      {false && (
        <Swiper labels={["In the bank", "Left over", "On pace"]}>
          <div className="bubble">
            <div className="bub-label">In the bank</div>
            {availableNow != null ? (
              <AnimatedMoneySplit
                cents={availableNow}
                className={"bank-val" + (availableNow < 0 ? " overspent" : "")}
              />
            ) : (
              <button
                className="pill-link"
                style={{
                  marginTop: 10,
                }}
                onClick={() => p.setTab("settings")}
              >
                Set your balance in Settings →
              </button>
            )}
          </div>
          <div className="bubble">
            <div className="bub-label">
              {"Left over \xB7 "}
              {monthLabel(month)}
            </div>
            <div className="jarhero">
              <AnimatedFmt0 cents={monthNet} className={"bank-val" + (monthNet < 0 ? " overspent" : "")} />
              <Jar level={leftLevel} size={30} tint={monthNet < 0 ? "var(--crit)" : void 0} tid="left" />
            </div>
            <div className="bub-cap">
              {fmt0(monthIncomeC)}
              {" in \xB7 "}
              {fmt0(outC)}
              {" out"}
              {savedMTD > 0 ? " \xB7 " + fmt0(savedMTD) + " saved" : ""}
            </div>
            {perDay != null && (
              <div className="perday">
                {"\u2248 "}
                {money(perDay)}
                {"/day \xB7 "}
                {daysLeft}d left
              </div>
            )}
          </div>
          <div className="bubble">
            <div className="bub-label">
              {"On pace \xB7 "}
              {monthLabel(month)}
            </div>
            {projectedEnd != null ? (
              <AnimatedFmt0
                cents={projectedEnd}
                plus={true}
                className={"bank-val" + (projectedEnd < 0 ? " overspent" : "")}
              />
            ) : (
              <div>
                <div
                  className="bank-val"
                  style={{
                    opacity: 0.5,
                  }}
                >
                  —
                </div>
                <div className="bub-cap">
                  {"a few days of spending and this shows where "}
                  {monthLabel(month)}
                  {" is headed"}
                </div>
              </div>
            )}
          </div>
        </Swiper>
      )}
      {(freelance ? inProgress : nextPay) && (
        <section
          className="card paypocket"
          aria-label={freelance ? "Safe to spend this month" : "Spendable until payday"}
        >
          <div
            className="pp-val"
            style={
              untilPay == null
                ? {
                    opacity: 0.5,
                  }
                : null
            }
          >
            {untilPay != null ? money(untilPay) : "\u2014"}
          </div>
          <div className="pp-cap">
            {untilPay != null
              ? freelance
                ? "safe to spend \u00b7 rest of " + monthLabel(month)
                : "to spend before payday"
              : (freelance ? "safe to spend" : "to spend before payday") +
                " \u00b7 waiting for your bank's balance\u2026"}
          </div>
        </section>
      )}
      <section className={"card center ask-card" + (v ? " open" : "")}>
        <div className="eyebrow ask-title">
          <FlipWord verdict={v && v.verdict} />
          <button className="info-i" aria-label="How this works" onClick={() => setHelpOpen(!helpOpen)}>
            i
          </button>
        </div>
        {helpOpen && (
          <div className="ask-help">
            Type a price and pick its category — needs get more slack than fun. In My Stash checks it against
            your bank and goals, then answers.
          </div>
        )}
        <div
          className="ask-wrap"
          onClick={() => {
            if (askRef.current) askRef.current.focus();
          }}
        >
          <span className="ask-ghost">${amt ? "" : "0"}</span>
          <input
            ref={askRef}
            className="ask-input"
            type="text"
            inputMode="decimal"
            aria-label="Amount"
            value={amt}
            style={{
              width: amt.length
                ? amt.replace(/\./g, "").length + (amt.indexOf(".") !== -1 ? 0.4 : 0) + "ch"
                : "2px",
            }}
            onChange={(e) => {
              const clean = e.target.value.replace(/[^0-9.]/g, "");
              const di = clean.indexOf(".");
              setAmt(
                di === -1
                  ? clean
                  : clean.slice(0, di + 1) +
                      clean
                        .slice(di + 1)
                        .replace(/\./g, "")
                        .slice(0, 2),
              );
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.target.blur();
            }}
            onFocus={() => setAskFocus(true)}
            onBlur={() => setTimeout(() => setAskFocus(false), 150)}
          />
          <span className={"ask-ghost" + (amt.indexOf(".") !== -1 ? " faded" : "")}>
            {amt.indexOf(".") === -1 ? ".00" : "00".slice(amt.length - amt.indexOf(".") - 1)}
          </span>
        </div>
        {askFocus && !amt && (
          <div className="quickrow">
            {[500, 2000, 5000, 10000].map((q) => (
              <button
                key={q}
                type="button"
                className="quickamt"
                onPointerDown={() => setAmt(String(q / 100))}
                onClick={() => setAmt(String(q / 100))}
              >
                ${q / 100}
              </button>
            ))}
          </div>
        )}
        {cents != null && cents > 0 && (
          <div className="buckets">
            {buckets.map((b) => (
              <button
                key={b.id}
                type="button"
                className={"bucket" + (bucket === b.id ? " on" : "")}
                aria-pressed={bucket === b.id}
                onClick={() => {
                  buzz(6);
                  setBucket(b.id);
                }}
              >
                <span className="b-ic">{b.icon}</span>
                {b.label}
              </button>
            ))}
          </div>
        )}
        {cents != null && cents > 0 && !bucket && (
          <div
            className="hint"
            style={{
              textAlign: "center",
              marginTop: 8,
            }}
          >
            Pick the category that fits — essentials get more slack, fun gets less.
          </div>
        )}
        {reservedC > 0 && !v && (
          <div
            className="hint"
            style={{
              textAlign: "center",
              marginTop: 8,
            }}
          >
            {money(reservedC)}
            {" held back for bills due later this month."}
          </div>
        )}
        {v && vLeftShown > 0 && cents > 0 && (
          <div className="impact">
            <div
              className={
                "meter " + (v.verdict === "RED" ? "crit-track" : v.verdict === "AMBER" ? "warn-track" : "")
              }
            >
              <i
                style={{
                  transform: "scaleX(" + Math.max(0, Math.min(1, v.leftAfter / vLeftShown)).toFixed(4) + ")",
                }}
              />
            </div>
          </div>
        )}
        {v && (v.verdict !== "RED" || bucket === "emergency" || bucket === "bills") && (
          <div className="verdict-stage" key={"stage-" + v.verdict + "-" + v.reason}>
            {v.verdict === "RED" ? <StashAnim /> : v.verdict === "GREEN" ? <SwipeAnim /> : <CoinAnim />}
          </div>
        )}
        {v && (
          <div key={"vd-" + v.verdict} className={"verdict " + v.verdict.toLowerCase()} role="status">
            <span className="v-ic">{copy.ic}</span>
            <span>
              <b>{copy.head}</b>
              <span className="v-sub">{copy.sub}</span>
            </span>
          </div>
        )}
        {receipt}
        {v && availableNow == null && (
          <div
            className="hint"
            style={{
              textAlign: "center",
              marginTop: 8,
            }}
          >
            {"Based on what you\u2019ve logged this month. "}
            <button className="linklike" onClick={() => goSet("banks")}>
              Connect a bank
            </button>
            {" for an answer from your real balance."}
          </div>
        )}
        {v && (
          <div
            className="btn-row"
            style={{
              justifyContent: "center",
              marginTop: 10,
            }}
          >
            {(v.verdict === "GREEN" || v.verdict === "AMBER") && (
              <button className="btn primary" onClick={logAsk}>
                Log it
              </button>
            )}
            {(v.verdict === "RED" || v.verdict === "AMBER") && (
              <button className={"btn " + (v.verdict === "RED" ? "primary" : "quiet")} onClick={stashAsk}>
                Stash it instead
              </button>
            )}
          </div>
        )}
        {false}
      </section>
      {false && (
        <div className="tilerow jar-center">
          <div className="minitile">
            <div className="mt-label">Saved up</div>
            <AnimatedFmt0 className="mt-val" cents={savedTotal} />
          </div>
          <Jar level={savingsLevel} size={46} tid="saved" />
          <div className="minitile">
            <div className="mt-label">Safety net</div>
            <div className="mt-val">{runway === Infinity ? "\u2014" : runway.toFixed(1) + "mo"}</div>
          </div>
        </div>
      )}
      {dataMonths.length > 1 ? null : false ? (
        <section className="card center">
          <div className="empty">
            <span className="e-ic">💵</span>
            {"Tap "}
            <b>+</b>
            {" and log your first deposit."}
          </div>
        </section>
      ) : null}
      {checklistCard}
    </div>
  );
}
function EnvelopeRow({ r, compact, onTap }) {
  const pct = r.planned > 0 ? r.spent / r.planned : r.spent > 0 ? 1 : 0;
  const track = pct >= 1 ? "crit-track" : pct >= 0.8 ? "warn-track" : "";
  return (
    <div
      className="row"
      onClick={onTap}
      style={
        onTap
          ? {
              cursor: "pointer",
            }
          : void 0
      }
    >
      <div className="row-line">
        <span className="row-name">
          <span className="ic">{r.cat.icon}</span>
          {r.cat.name}
        </span>
        <span className="row-amt">
          {r.left < 0 ? fmt0(-r.left) : fmt0(r.left)} <small>{r.left < 0 ? "over" : "left"}</small>
        </span>
      </div>
      <div className={"meter " + track}>
        <i
          style={{
            width: Math.min(100, Math.max(0, pct * 100)) + "%",
          }}
        />
      </div>
      {!compact && (
        <div className="row-meta">
          <span>
            {money(r.spent)}
            {" of "}
            {money(r.planned)}
          </span>
          {pct >= 1 ? (
            <span className="tag over">over budget</span>
          ) : pct >= 0.8 ? (
            <span className="tag close">getting close</span>
          ) : null}
        </div>
      )}
    </div>
  );
}
function AffordCheck({ categories, txns, month, planned, settings, burn }) {
  const [amt, setAmt] = useState("");
  const wantDefault = categories.find((c) => c.class === "WANT");
  const [catId, setCatId] = useState(wantDefault ? wantDefault.id : categories[0] && categories[0].id);
  const cents = C.parseDollars(amt);
  const v = useMemo(() => {
    if (cents == null || cents <= 0 || !catId) return null;
    return C.canAfford(
      cents,
      planned(catId),
      C.spentForEnvelope(txns, month, catId),
      settings.liquidCushion,
      burn,
      settings.targetRunway,
    );
  }, [cents, catId, planned, txns, month, settings.liquidCushion, burn, settings.targetRunway]);
  const cat = categories.find((c) => c.id === catId);
  const copy =
    v &&
    {
      GREEN: {
        ic: "\u2713",
        head: "Yes \u2014 comfortably.",
        sub: "Fits your " + (cat ? cat.name : "") + " budget with " + money(v.envelopeAfter) + " to spare.",
      },
      AMBER: {
        ic: "\u25B3",
        head: "Yes, but it'll be snug.",
        sub:
          "It fits the budget (" +
          money(v.envelopeAfter) +
          " left after), but your safety net is below target \u2014 worth it only if it matters.",
      },
      RED: {
        ic: "\u2715",
        head: v.fitsEnvelope ? "This would dent your safety net." : "This blows the budget.",
        sub: v.fitsEnvelope
          ? "It fits the category, but drops your safety net below your " +
            settings.targetRunway +
            "-month goal."
          : "You'd go " + money(-v.envelopeAfter) + " over " + (cat ? cat.name : "") + " this month.",
      },
    }[v.verdict];
  return (
    <section className="card">
      <h3>Can I afford this?</h3>
      <div className="afford-grid">
        <input
          type="number"
          inputMode="decimal"
          step="0.01"
          placeholder="Amount $"
          value={amt}
          onChange={(e) => setAmt(e.target.value)}
        />
        <select value={catId} onChange={(e) => setCatId(e.target.value)}>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.icon} {c.name}
            </option>
          ))}
        </select>
      </div>
      {v ? (
        <div className={"verdict " + v.verdict.toLowerCase()}>
          <span className="v-ic">{copy.ic}</span>
          <span>
            <b>{copy.head}</b>
            <span className="v-sub">{copy.sub}</span>
          </span>
        </div>
      ) : (
        <div
          className="sub"
          style={{
            marginTop: 8,
          }}
        >
          Type a price to get a straight answer before you buy.
        </div>
      )}
    </section>
  );
}
