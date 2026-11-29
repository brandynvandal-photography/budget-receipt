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
  // ONE basis for every number on Home: "free to spend" = what the horizon
  // has (bank − floor until payday / rest of month, or the month's in − out
  // without a bank) MINUS the bills still due. The headline, the "after
  // this" tile, the per-day tile and every verdict sentence are measured
  // against it, so the screen never shows two different "what's left"s.
  // Month horizon with a real bank used to ignore the bill hold in the month
  // math (only the bank check saw it) — feed the engine the same free figure.
  const monthWithBank = !payHorizon && !flHorizon && availableNow != null;
  const vLeftIn = monthWithBank ? vLeft - reservedC : vLeft;
  const vProjIn = monthWithBank && vProjected != null ? vProjected - reservedC : vProjected;
  const v =
    cents != null && cents > 0 && bucket ? C.simpleVerdict(cents, vLeftIn, vProjIn, vPerDay, leniency, vCtx) : null;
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
  // Whole dollars everywhere on this screen's answers. Amounts you HAVE are
  // floored (never overstate); amounts you're SHORT are rounded up (never
  // understate). Real account and transaction amounts keep their cents.
  const wholeDollars = (c) => fmt0(Math.floor(Math.max(0, c || 0) / 100) * 100);
  const shortBy = (c) => fmt0(Math.ceil(Math.max(0, c || 0) / 100) * 100);
  const leftOrShort = (c) => (c < 0 ? shortBy(-c) + " short" : wholeDollars(c) + " left");
  const freeNow = vLeft - reservedC;
  const vLeftShown = freeNow;
  const freeAfter = v ? freeNow - cents : null;
  // Two rates make the pace actionable: what you're spending per day now
  // (the projection's own rate) and what's left per day for the stretch.
  const paceNow = dayNum >= 3 ? C.paceRate(variableSpendMTD, dayNum, burn) : null;
  const perDayLeft = periodDaysN > 0 ? Math.floor(Math.max(0, freeNow) / periodDaysN) : vPerDay;
  const rcDays = periodDaysN > 0 ? periodDaysN : null;
  const rcPerDayAfter = v && rcDays ? Math.max(0, Math.floor(freeAfter / rcDays)) : null;
  const billsNote = reservedC > 0 ? " That's after " + wholeDollars(reservedC) + " for bills still due." : "";
  const copy =
    v &&
    {
      bank: {
        ic: "✕",
        head: tr("v_stash"),
        sub:
          floorC > 0
            ? "That would drop your bank to " +
              fmt0(v.bankAfter || 0) +
              " — under the " +
              wholeDollars(floorC) +
              " floor you set."
            : "That's more than what's in the bank — you have " + wholeDollars(v.bank || 0) + " right now.",
      },
      cushion: {
        ic: "✕",
        head: tr("v_stash"),
        sub:
          "Even your safety net can't cover this — bank + savings comes to " + wholeDollars(totalCushion) + ".",
      },
      net: {
        ic: "△",
        head: tr("v_safetynet"),
        sub:
          "An emergency is what it's for — you'd have " +
          wholeDollars(v.netAfter || 0) +
          " of cover left" +
          (v.runwayAfter != null && v.runwayAfter !== Infinity ? " (≈ " + v.runwayAfter.toFixed(1) + " mo)" : "") +
          ".",
      },
      dent: {
        ic: "△",
        head: tr("v_pinch"),
        sub: "It fits, but it drops your safety net below your " + settings.targetRunway + "-month goal.",
      },
      squeeze: {
        ic: "△",
        head: tr("v_pinch"),
        sub:
          "It fits, but it cuts what you can spend each day from " +
          wholeDollars(perDayLeft) +
          " to " +
          wholeDollars(rcPerDayAfter) +
          " for the " +
          periodDaysN +
          " days " +
          (payHorizon ? "until payday" : "left in " + monthLabel(month)) +
          ".",
      },
      left: {
        ic: "✕",
        head: tr("v_stash"),
        sub:
          "That's more than you have free — you'd be " +
          shortBy(-freeAfter) +
          " short " +
          periodTail +
          (reservedC > 0 ? ", counting " + wholeDollars(reservedC) + " for bills still due." : "."),
      },
      pace: {
        ic: "✕",
        head: tr("v_stash"),
        sub:
          (payHorizon ? "It would tip you into the red: " : "It would tip the month into the red: ") +
          (paceNow != null ? "at about " + fmt0(paceNow) + "/day" : "at your pace") +
          (payHorizon
            ? " you'd be " + leftOrShort(v.projAfter) + " at payday."
            : " you'd end " + monthLabel(month) + " " + leftOrShort(v.projAfter) + ".") +
          (perDayLeft != null ? " Skip it and " + wholeDollars(perDayLeft) + "/day keeps you even." : ""),
      },
      mostleft: {
        ic: "△",
        head: tr("v_pinch"),
        sub:
          "It's most of what's free — only " +
          wholeDollars(freeAfter) +
          " would stay free " +
          (payHorizon ? "until payday" : "for the rest of " + monthLabel(month)) +
          ".",
      },
      trend: {
        ic: v.verdict === "RED" ? "✕" : "△",
        head: v.verdict === "RED" ? tr("v_stash") : tr("v_need"),
        sub:
          (paceNow != null
            ? "You're spending about " +
              fmt0(paceNow) +
              "/day. " +
              wholeDollars(perDayLeft) +
              "/day is what's free " +
              periodTail +
              ", so even"
            : "Even") +
          " without this you'd " +
          (payHorizon
            ? "be " + leftOrShort(vProjIn == null ? 0 : vProjIn) + " at payday."
            : "end " + monthLabel(month) + " " + leftOrShort(vProjIn == null ? 0 : vProjIn) + "."),
      },
      bigday: {
        ic: "△",
        head: tr("v_pinch"),
        sub:
          "That's " +
          (perDayLeft ? Math.round(cents / perDayLeft) : 0) +
          " days of budget in one go — about " +
          wholeDollars(perDayLeft) +
          "/day is free " +
          periodTail +
          ".",
      },
      want: {
        ic: "△",
        head: tr("v_pinch"),
        sub:
          "That's a big bite for a want — " +
          (freeNow > 0 ? Math.round((cents / freeNow) * 100) + "% of the " + wholeDollars(freeNow) + " you have free " + periodTail : "more than you have free " + periodTail) +
          ".",
      },
      float: {
        ic: v.verdict === "RED" ? "✕" : "△",
        head: v.verdict === "RED" ? tr("v_stash") : tr("v_need"),
        sub: "That would leave " + fmt0(v.bankAfter || 0) + " in the bank — under what next month's bills need.",
      },
      reserved: {
        ic: v.verdict === "RED" ? "✕" : "△",
        head: v.verdict === "RED" ? tr("v_stash") : tr("v_need"),
        sub:
          "This dips into the " +
          wholeDollars(reservedC) +
          " held for bills still due — you'd be " +
          shortBy(-freeAfter) +
          " short when they come out.",
      },
      ok: {
        ic: "✓",
        head: tr("v_spend"),
        sub:
          (freeAfter < 0
            ? "Emergencies come first — this dips " + shortBy(-freeAfter) + " into money held for bills."
            : (leniency > 1 && cents > (vPerDay || 0) * 3 ? "Essentials get some slack — you'd" : "You'd") +
              " still have " +
              wholeDollars(freeAfter) +
              " free " +
              periodTail +
              "." +
              billsNote) +
          (leniency <= 1 && (settings.savingsGoal || 0) > 0 && savedTotal < settings.savingsGoal
            ? " Or stash it — " + fmt0(cents) + " closer to your " + fmt0(settings.savingsGoal) + " goal."
            : ""),
      },
    }[v.reason];
  // Survival stance: say plainly why the answer is firmer than the month math.
  if (copy && v.stance === "survival") {
    if (v.tier === "hard" && v.verdict === "AMBER") copy.sub += " Your safety net is thin right now — plan for it.";
    else if (v.tier === "soft") copy.sub += " Money's tight this stretch.";
  }
  // The receipt under every answer: the same three numbers each time, so the
  // answer turns into a plan — what's free after this, the pace to hold for
  // the days that remain, and the largest amount that would still get a
  // green answer.
  const rcFine = v ? C.maxGreen(vLeftIn, vProjIn, vPerDay, leniency, vCtx, Math.max(cents, vLeftIn, 0)) : null;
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
        <div className={"mt-val" + (freeAfter < 0 ? " neg" : "")}>
          {freeAfter < 0 ? shortBy(-freeAfter) + " short" : wholeDollars(freeAfter)}
        </div>
        <div className="mt-note">
          {freeAfter < 0
            ? reservedC > 0
              ? "for bills due"
              : "past what's free"
            : "of " + wholeDollars(freeNow) + " free"}
        </div>
      </div>
      <div className="minitile">
        <div className="mt-label">{tr("r_perday")}</div>
        <div className="mt-val">{rcPerDayAfter != null ? wholeDollars(rcPerDayAfter) : "—"}</div>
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
    const bl = (C.SPEND_BUCKETS.find((b) => b.id === bucket) || { label: "Spend" }).label;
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
  const goSet = (grp) => {
    try {
      localStorage.setItem("stash.open", grp);
    } catch (e) {}
    p.setTab("settings");
  };
  const hasBankLink = (settings.bankLinks || []).length > 0;
  // "Make answers real": the onboarding's closing checklist, carried onto Home
  // until each item is done or the person hides it (a synced setting, so it
  // hides on every device).
  const ckItems = [];
  if (!hasBankLink && availableNow == null && !(monthIncomeC > 0))
    ckItems.push({
      k: "in",
      t: "Log your income, or connect a bank",
      s: "Tap + to log a deposit, or connect a bank so it tracks itself.",
      go: () => goSet("banks"),
    });
  if ((settings.incomeMode || "paycheck") !== "freelance" && !(settings.paycheck || {}).payDate)
    ckItems.push({ k: "pay", t: "Set your payday", s: "Paces every answer to your next check.", go: () => goSet("plan") });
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
      <section className="card listcard" aria-labelledby="ck-h">
        <h3 className="card-h" id="ck-h">
          Next steps
        </h3>
        {ckItems.map((it) => (
          <button key={it.k} className="navrow" onClick={it.go}>
            <span className="navrow-txt">
              <span className="navrow-t">{it.t}</span>
              <span className="navrow-s">{it.s}</span>
            </span>
            <span className="navrow-chev" aria-hidden="true">
              ›
            </span>
          </button>
        ))}
        <div className="btn-row">
          <button className="btn quiet" onClick={() => setSetting("checklistHidden", true)}>
            Hide this
          </button>
        </div>
      </section>
    ) : null;

  // ── Hero: free to spend, with the arithmetic that produced it ──────────
  const heroMode = payHorizon ? "pay" : flHorizon ? "fl" : "month";
  const heroLabel =
    heroMode === "pay"
      ? "Free to spend until payday"
      : heroMode === "fl"
        ? "Free to spend · rest of " + monthLabel(month)
        : "Left to spend · " + monthLabel(month);
  const heroParts =
    heroMode === "month"
      ? [
          [moneyTight(monthIncomeC), "in"],
          [moneyTight(monthSpendC), "spent"],
          reservedC > 0 ? [moneyTight(reservedC), "bills due"] : null,
        ]
      : [
          [moneyTight(availableNow), "in the bank"],
          floorC > 0 ? [moneyTight(floorC), "floor"] : null,
          reservedC > 0 ? [moneyTight(reservedC), "bills due"] : null,
        ];
  // Nothing to measure yet (no bank, nothing logged): say how to get a number
  // instead of showing a confident $0.00.
  const heroEmpty = availableNow == null && monthIncomeC === 0 && monthSpendC === 0;
  const heroBreakdown = heroParts.filter(Boolean);
  const payDateLabel = nextPay ? shortDate(nextPay) : null;
  const heroPace =
    periodDaysN > 0 && freeNow > 0
      ? "≈ " +
        wholeDollars(perDayLeft) +
        "/day for " +
        (heroMode === "pay"
          ? daysToPay + (daysToPay === 1 ? " day" : " days") + " · payday " + payDateLabel
          : periodDaysN + (periodDaysN === 1 ? " day" : " days") + " left in " + monthLabel(month))
      : freeNow < 0
        ? "Bills still due are more than what's free right now."
        : null;
  const hero = (
    <section className="card hero-free" aria-label={heroLabel}>
      <div className="hf-label">{heroLabel}</div>
      {heroEmpty ? (
        <div className="hf-empty">
          Log income with <b>+</b> or connect a bank, and this shows what's free to spend.
        </div>
      ) : freeNow < 0 ? (
        <div className="hf-val neg">{shortBy(-freeNow) + " short"}</div>
      ) : (
        <AnimatedMoneySplit cents={Math.max(0, freeNow)} className="hf-val" />
      )}
      {!heroEmpty && heroBreakdown.length > 1 && (
        <div className="hf-math" aria-label="How this is worked out">
          {heroBreakdown.map(([val, lab], i) => (
            <span key={lab} className="hf-term">
              {i > 0 && <span className="hf-op">{"−"}</span>}
              <b>{val}</b> {lab}
            </span>
          ))}
        </div>
      )}
      {!heroEmpty && heroPace && <div className="hf-pace">{heroPace}</div>}
      {availableNow == null && !heroEmpty && (
        <div className="hf-note">
          {"From what you’ve logged. "}
          {!hasBankLink && (
            <button className="linklike" onClick={() => goSet("banks")}>
              Connect a bank
            </button>
          )}
          {!hasBankLink && " for your real balance."}
        </div>
      )}
      {heroEmpty && !hasBankLink && (
        <div className="btn-row">
          <button className="btn primary" onClick={() => goSet("banks")}>
            Connect a bank
          </button>
        </div>
      )}
    </section>
  );

  // ── Coming up: what the hero is holding back, in date order ───────────
  const upcoming = [];
  commitList.forEach((c) => {
    if (!(c.amount > 0) || (c.dueDay || 1) < todayDay) return;
    const d = Math.min(c.dueDay || 1, daysInMo);
    upcoming.push({ key: c.id, date: CURRENT_MONTH + "-" + String(d).padStart(2, "0"), name: c.name, cents: c.amount, kind: "bill" });
  });
  if (nextPay && !freelance)
    upcoming.push({ key: "pay", date: nextPay, name: "Payday", cents: rcPayAmt > 0 ? rcPayAmt : null, kind: "pay" });
  upcoming.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  if (autoBillsC > 0)
    upcoming.push({ key: "auto", date: null, name: "Usual bills, from your history", cents: autoBillsC, kind: "bill" });
  const comingCard =
    upcoming.length > 0 ? (
      <section className="card listcard" aria-labelledby="cu-h">
        <div className="card-hrow">
          <h3 className="card-h" id="cu-h">
            Coming up
          </h3>
          <button className="linklike" onClick={() => goSet("bills")}>
            Edit bills
          </button>
        </div>
        <ul className="minilist">
          {upcoming.map((u) => (
            <li key={u.key} className={"ml-row" + (u.kind === "pay" ? " ml-pay" : "")}>
              <span className="ml-ic" aria-hidden="true">
                {u.kind === "pay" ? "\u{1F4B5}" : "\u{1F9FE}"}
              </span>
              <span className="ml-main">
                <span className="ml-name">{u.name}</span>
                <span className="ml-sub">{u.date ? relDate(u.date) : "later this month"}</span>
              </span>
              <span className={"ml-amt" + (u.kind === "pay" ? " pos" : "")}>
                {u.cents == null ? "" : (u.kind === "pay" ? "+" : "") + money(u.cents)}
              </span>
            </li>
          ))}
        </ul>
        {reservedC > 0 && (
          <div className="card-foot">
            <span>Held back from free to spend</span>
            <b>{wholeDollars(reservedC)}</b>
          </div>
        )}
      </section>
    ) : null;

  // ── Recent: the last few real entries (plan placeholders skipped) ─────
  const catById = p.catById || {};
  const recent = []
    .concat(
      txns
        .filter((t) => !String(t.id || "").startsWith("rec") && !t.isTransfer)
        .map((t) => ({ t, inc: false })),
      (income || []).filter((e) => !String(e.id || "").startsWith("rec")).map((e) => ({ t: e, inc: true })),
    )
    .sort((a, b) => (a.t.date < b.t.date ? 1 : a.t.date > b.t.date ? -1 : (b.t._m || 0) - (a.t._m || 0)))
    .slice(0, 3);
  const recentCard =
    recent.length > 0 ? (
      <section className="card listcard" aria-labelledby="rc-h">
        <div className="card-hrow">
          <h3 className="card-h" id="rc-h">
            Recent
          </h3>
          <button className="linklike" onClick={() => p.setTab("activity")}>
            See all
          </button>
        </div>
        <ul className="minilist">
          {recent.map(({ t, inc }) => {
            const cat = !inc && catById[t.categoryId];
            return (
              <li key={(inc ? "i" : "t") + t.id} className="ml-row">
                <span className="ml-ic" aria-hidden="true">
                  {inc ? "\u{1F4B5}" : cat ? cat.icon : "\u{1F9FE}"}
                </span>
                <span className="ml-main">
                  <span className="ml-name">{inc ? t.source || "Deposit" : t.merchant || (cat ? cat.name : "Spending")}</span>
                  <span className="ml-sub">{relDate(t.date)}</span>
                </span>
                <span className={"ml-amt" + (inc || t.amount < 0 ? " pos" : "")}>
                  {inc ? "+" + money(t.amount) : t.amount < 0 ? "+" + money(-t.amount) : money(t.amount)}
                </span>
              </li>
            );
          })}
        </ul>
      </section>
    ) : null;

  return (
    <div className="bankish">
      {hero}
      <section className={"card center ask-card" + (v ? " open" : "")}>
        <div className="eyebrow ask-title">
          <FlipWord verdict={v && v.verdict} />
          <button
            className="info-i"
            aria-label="How this works"
            aria-expanded={helpOpen}
            onClick={() => setHelpOpen(!helpOpen)}
          >
            i
          </button>
        </div>
        {helpOpen && (
          <div className="ask-help">
            Type a price and pick what it's for — needs get more slack than fun. In My Stash checks it against
            what's free to spend, your bills and your goals, then answers.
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
              width: amt.length ? amt.replace(/\./g, "").length + (amt.indexOf(".") !== -1 ? 0.4 : 0) + "ch" : "2px",
            }}
            onChange={(e) => setAmt(cleanMoneyInput(e.target.value))}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.target.blur();
            }}
          />
          <span className={"ask-ghost" + (amt.indexOf(".") !== -1 ? " faded" : "")}>
            {amt.indexOf(".") === -1 ? ".00" : "00".slice(amt.length - amt.indexOf(".") - 1)}
          </span>
        </div>
        {!amt && (
          <div className="quickrow" role="group" aria-label="Quick amounts">
            {[500, 2000, 5000, 10000].map((q) => (
              <button key={q} type="button" className="quickamt" onClick={() => setAmt(String(q / 100))}>
                ${q / 100}
              </button>
            ))}
          </div>
        )}
        {cents != null && cents > 0 && (
          <div className="buckets" role="group" aria-label="What is it for?">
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
          <div className="hint center">What's it for? Essentials get more slack, fun gets less.</div>
        )}
        {v && freeNow > 0 && cents > 0 && (
          <div className="impact">
            <div className={"meter " + (v.verdict === "RED" ? "crit-track" : v.verdict === "AMBER" ? "warn-track" : "")}>
              <i style={{ transform: "scaleX(" + Math.max(0, Math.min(1, freeAfter / freeNow)).toFixed(4) + ")" }} />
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
        {v && (
          <div className="btn-row center">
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
      </section>
      {comingCard}
      {recentCard}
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
