// The stash over time, from the entries that built it.
function SavingsLine({ src }) {
  const pts = useMemo(() => I.stashLine(src), [src]);
  if (pts.length < 2) return null;
  const W = 320,
    H = 92,
    P = 6;
  const vs = pts.map((x) => x.v),
    mn = Math.min(...vs),
    span = Math.max(1, Math.max(...vs) - mn);
  const all = Math.max(1, I.dayDiff(pts[0].d, pts[pts.length - 1].d));
  const xy = pts.map((x) => [P + (I.dayDiff(pts[0].d, x.d) * (W - 2 * P)) / all, H - P - ((x.v - mn) / span) * (H - 2 * P)]);
  const line = xy.map((a) => a[0].toFixed(1) + " " + a[1].toFixed(1)).join("L");
  const first = pts[0],
    last = pts[pts.length - 1],
    end = xy[xy.length - 1];
  return (
    <section className="g" style={{ marginTop: 16 }}>
      <h2 className="card-h2">Your stash over time</h2>
      <svg className="trendline" viewBox={"0 0 " + W + " " + H} role="img" aria-label={"From " + fmt0(first.v) + " to " + fmt0(last.v)}>
        <path d={"M" + line + "L" + end[0] + " " + H + "L" + P + " " + H + "Z"} fill="rgb(var(--stash) / .25)" />
        <path d={"M" + line} fill="none" stroke="var(--accent)" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
        <circle cx={end[0]} cy={end[1]} r="5" fill="rgb(var(--coin))" stroke="var(--sheet)" strokeWidth="2" />
      </svg>
      <p className="hint">
        It was {fmt0(first.v)} on {shortDay(first.d)} and is {fmt0(last.v)} now.
      </p>
    </section>
  );
}
/* ---- The Stash tab: what is set aside, one more thing to do about it, and
   every setting below. (Its tab id is still "settings".) ---- */
function Settings(p) {
  // Reconnect deep-link: open the bank panels so the flow lands ready.
  const [reconnOpen] = useState(() => {
    try {
      return localStorage.getItem("stash.reconnect") === "1";
    } catch (e) {
      return false;
    }
  });
  // Other screens land on the right page (stash.open = plan | savings | safety | bills | credit | banks | privacy).
  const [openGroup] = useState(() => {
    try {
      const g = localStorage.getItem("stash.open") || "";
      if (g) localStorage.removeItem("stash.open");
      return g;
    } catch (e) {
      return "";
    }
  });
  const {
    settings,
    baseline,
    setSetting,
    data,
    exportJSON,
    importJSON,
    rev,
    syncCfg,
    setSyncCfg,
    syncInfo,
    runSync,
    sfMap,
    setSfRole,
    disconnectBank,
    savedTotal,
    savedReady,
    invested,
    burn,
    now,
    stashIt,
  } = p;
  const [check, setCheck] = useState(null);
  const [importErr, setImportErr] = useState(false);
  const [startOver, setStartOver] = useState(false);
  const [sc, setSc] = useState(
    () =>
      syncCfg || {
        repo: "",
        token: "",
        pass: "",
        enabled: false,
      },
  );
  const applySync = (enabled) => {
    const cfg = {
      ...sc,
      repo: sc.repo.trim(),
      enabled,
    };
    setSc(cfg);
    setSyncCfg(cfg);
    if (enabled) setTimeout(runSync, 50);
  };
  const methods = [
    [
      "DEFAULT",
      "Cautious (recommended)",
      "Plans on the lower of your recent average and your slowest month.",
    ],
    ["AVERAGE_3M", "Recent average", "The average of your last three months of deposits."],
    ["TRAILING_LOW", "Slowest month +10%", "Your worst recent month with a small buffer."],
    ["MANUAL", "I'll set it myself", "Type the monthly amount you want to plan around."],
  ];
  const setMoney = (key) => (e) => {
    const cents = C.parseDollars(e.target.value);
    if (cents != null) setSetting(key, cents);
  };
  const runCheck = () => {
    const seed = window.BudgetTestSeed || SEED;
    const runs = [
      window.runBudgetTests(C, seed),
      window.runReceiptTests && window.runReceiptTests(window.BudgetReceipt, seed.categories),
      window.runSyncTests && window.BudgetSync && window.runSyncTests(window.BudgetSync),
      window.runInsightTests && window.runInsightTests(I, C),
      window.runWatchTests && window.runWatchTests(W, PD, C, I),
      window.runPaydayTests && window.runPaydayTests(PD, C, I),
      window.runLaterTests && window.runLaterTests(SL, PL),
      window.runPlaceTests && window.runPlaceTests(PL, I),
      window.runCreditTests && window.runCreditTests(CR, I, W),
    ].filter(Boolean);
    setCheck({
      pass: runs.reduce((n, x) => n + x.pass, 0),
      fail: runs.reduce((n, x) => n + x.fail, 0),
      log: [].concat(...runs.map((x) => x.log)),
    });
  };
  const PERIODS = {
    weekly: 52,
    biweekly: 26,
    semimonthly: 24,
    monthly: 12,
  };
  const SCHED_LABEL = {
    weekly: "weekly",
    biweekly: "every 2 weeks",
    semimonthly: "twice a month",
    monthly: "monthly",
  };
  const pay = settings.paycheck || {};
  const paySched = pay.schedule || "biweekly";
  const applyPaycheck = (next) => {
    const merged = {
      schedule: "biweekly",
      ...pay,
      ...next,
    };
    setSetting("paycheck", merged);
    const per = PERIODS[merged.schedule] || 26;
    setSetting("monthlyIncome", (merged.amount || 0) > 0 ? Math.round((merged.amount * per) / 12) : 0);
    setSetting("planTs", Date.now());
  };
  const payMonthly = (pay.amount || 0) > 0 ? Math.round((pay.amount * (PERIODS[paySched] || 26)) / 12) : 0;
  const planCap =
    [
      (settings.monthlyIncome || 0) > 0 ? fmt0(settings.monthlyIncome) + " in" : null,
      (settings.monthlySavings || 0) > 0 ? fmt0(settings.monthlySavings) + " saved" : null,
    ]
      .filter(Boolean)
      .join(" \xB7 ") || "income \xB7 savings";
  // One level: a list of rows; each opens its own page with a back button.
  // stash.open / stash.reconnect deep links (Home checklist, Reconnect) land
  // straight on the right page.
  const LINK_TO_PAGE = { later: "later", plan: "income", savings: "savings", safety: "safety", bills: "bills", credit: "credit", banks: "banks", privacy: "lock" };
  const [page, setPageRaw] = useState(() => (reconnOpen ? "banks" : LINK_TO_PAGE[openGroup] || null));
  const setPage = (pg) => {
    setPageRaw(pg);
    try {
      window.scrollTo(0, 0);
    } catch (e) {}
  };
  const deviceSync = deviceSyncStatus();
  const deviceSyncCap = deviceSync.err
    ? "problem syncing"
    : !settings.linked
      ? "not linked"
      : deviceSync.at
        ? "linked · synced " + relTime(deviceSync.at)
        : "linked";
  const deviceSyncLine = !deviceSync.on
    ? "Nothing is synced from this device yet."
    : deviceSync.err
    ? (/relay_unreachable|offline/.test(deviceSync.err)
        ? relayErrorText(deviceSync.err).replace(" bank service", " sync service")
        : relayErrorText(deviceSync.err, "The last sync failed.")
      ).replace(/\.$/, "") + (deviceSync.at ? " (last good sync " + relTime(deviceSync.at) + ")." : ".")
    : deviceSync.at
      ? (settings.linked ? "Last synced " : "Encrypted copy saved ") + relTime(deviceSync.at)
      : "Not synced from this device yet";
  const plan = useMemo(() => (now.empty ? null : I.plan(p.src, now)), [p.src, now]);
  const payAuto = PD.on(p.data.settings, p.found);
  const later = laterView(settings, p.src);
  const quit = CR.quit(p.src, settings.noCredit, lastRead(settings));
  const PAGES = {
    income: {
      title: "Income & payday",
      cap:
        (settings.incomeMode || "paycheck") === "freelance"
          ? "freelance · paced by your bank"
          : (pay.amount || 0) > 0
            ? (payAuto ? fmt0(pay.amount) : money(pay.amount)) + " " + SCHED_LABEL[paySched] + (payAuto ? " · updates itself" : "")
            : (settings.monthlyIncome || 0) > 0
              ? fmt0(settings.monthlyIncome) + "/mo"
              : "off",
    },
    savings: {
      title: "Savings plan",
      cap:
        (settings.monthlySavings || 0) > 0
          ? fmt0(settings.monthlySavings) +
            "/mo" +
            ((settings.savingsGoal || 0) > 0 ? " \xB7 goal " + fmt0(settings.savingsGoal) : "")
          : settings.savePlan
            ? fmt0(settings.savePlan.cents) + " each " + (now.period.mode === "cycle" ? "payday" : "month")
            : settings.savingsGoal > 0 || (plan && plan.goal)
              ? "goal " + fmt0(settings.savingsGoal > 0 ? settings.savingsGoal : plan.goal.cents)
              : "off",
    },
    safety: {
      title: "Floor & safety net",
      cap:
        ((settings.balanceFloor || 0) > 0 ? fmt0(settings.balanceFloor) + " floor · " : "") +
        (plan && plan.steps.length ? plan.met + " of " + plan.steps.length + " steps saved" : settings.targetRunway + "-month goal"),
    },
    later: {
      title: "401(k) & later money",
      cap: later.bal ? (later.bal.est ? "about " : "") + fmt0(later.bal.cents) : later.gross ? pctText(later.pct) + " of your pay" : "check your match",
    },
    credit: {
      title: "Staying off credit",
      cap: settings.noCredit ? (quit ? plural(quit.days, "day") + " without a card purchase" : "on") : "off",
    },
    bills: {
      title: "Bills",
      cap: (settings.commitments || []).length
        ? settings.commitments.length + " bill" + (settings.commitments.length === 1 ? "" : "s")
        : "found for you",
    },
    banks: {
      title: tr("set_banks"),
      cap: (settings.bankLinks || []).length
        ? settings.bankLinks.length + " bank" + (settings.bankLinks.length === 1 ? "" : "s")
        : tr("set_banks_none"),
    },
    sync: { title: "Sync across devices", cap: deviceSyncCap },
    lock: { title: "App lock", cap: settings.lock && settings.lock.enabled ? "On · 6-digit PIN" : "Off" },
    data: { title: "Backup & your data", cap: "export · import · start over" },
    display: {
      title: "Appearance & language",
      cap:
        ({ light: "Light", dark: "Dark" }[settings.theme] || "Matches your phone") +
        ({ 1.15: " · large text", 1.3: " · largest text" }[settings.uiScale] || ""),
    },
    about: { title: "About & self-check", cap: "build " + BUILD_ID },
  };
  const GROUPS = [
    ["Your plan", ["income", "savings", "safety", "bills", "credit", "later"]],
    ["Banks & sync", ["banks", "sync"]],
    ["Privacy & security", ["lock", "data"]],
    ["App", ["display", "about"]],
  ];
  const storageWarning = (STORE.corrupted || STORE.saveFailed) && (
    <div className="footnote">
      {STORE.corrupted
        ? "The last save was unreadable but a backup copy was kept."
        : "Saving to this browser failed so export a backup to keep your data."}
    </div>
  );
  // ---- front page: the stash itself ----
  // A typed goal wins. Otherwise the goal is the next safety net step.
  const steps = (plan && plan.steps) || [],
    own = settings.savingsGoal > 0,
    goal = own ? settings.savingsGoal : steps.length ? (plan.goal || steps[steps.length - 1]).cents : 0,
    toward = own ? savedTotal : savedReady,
    left = Math.max(0, goal - toward);
  const placeAct = usePlaceActions(p);
  const planAct = usePlanActions(p),
    savePlan = settings.savePlan,
    hint = (kind) => <PlanHint kind={kind} plan={plan} n={now} act={planAct} />;
  const payAct = usePayActions(p);
  const savePlaces = Object.entries(settings.savePlaces || {}).filter(([k, v]) => v && v.as !== "no" && k.indexOf("r:") !== 0);
  const days = I.covers(savedReady, burn);
  const more = Math.min(2500, now.safe);
  const front = (
    <div>
      <h1 className="screen-title">Your stash</h1>
      <button type="button" className="hero" onClick={() => setPage("savings")} aria-label={"Set aside " + fmt0(savedTotal) + " and change your goal"}>
        <Wave level={goal > 0 ? toward / goal : savedTotal > 0 ? 0.35 : 0.06} />
        <span className="t">
          Set aside
          <BigMoney cents={Math.round(savedTotal / 100) * 100} />
          <span className="hero-note">{goal > 0 ? (left > 0 ? (toward < savedTotal ? fmt0(left) + " to go to your " : "of your ") + fmt0(goal) + " goal" : "and past your " + fmt0(goal) + " goal") : "Tap to set a goal"}</span>
        </span>
      </button>
      <div className={"kpis" + (invested > 0 ? " odd" : "")} role="group" aria-label="Your stash numbers">
        <Kpi
          kind="need"
          icon="star"
          label={goal > 0 ? "To go" : "Goal"}
          value={goal > 0 ? (left > 0 ? fmt0(left) : "Done") : "Set one"}
          onClick={() => setPage("savings")}
        />
        <Kpi
          kind="bill"
          icon="shield"
          label="Covers"
          value={days == null ? "—" : days >= 60 ? (days / 30).toFixed(1) + " mo" : days + (days === 1 ? " day" : " days")}
          onClick={() => setPage("safety")}
        />
        {invested > 0 && <Kpi kind="stash" icon="grow" label="Invested" value={fmt0(invested)} onClick={() => setPage("savings")} />}
      </div>
      <LaterDoubt p={p} />
      {!settings.savingsAnchor && !settings.savedNow && savedTotal > 0 && (
        <p className="fine counted">
          Counted from your transfers.{" "}
          <button className="linklike" onClick={() => setPage("savings")}>
            Set the real total
          </button>
        </p>
      )}
      {more >= 500 ? (
        <button type="button" className="ask" onClick={() => stashIt(more)}>
          <PocketMark size={36} fill="var(--on-accent)" />
          Stash {fmt0(more)}
          <i>+</i>
        </button>
      ) : (
        !now.empty && <p className="fine">Nothing extra fits before {horizonEnd(now)}.</p>
      )}
      <SavingsLine src={p.src} />
      {later.has && <LaterCard v={later} onClick={() => setPage("later")} />}
    </div>
  );
  if (!page || !PAGES[page])
    return (
      <div>
        {front}
        <div className="head" style={{ marginBottom: 2 }}>
          <h2>Settings</h2>
        </div>
        {GROUPS.map(([g, keys]) => (
          <section key={g} className="g setgroup" aria-labelledby={"sg-" + keys[0]}>
            <h3 className="setgroup-h" id={"sg-" + keys[0]}>
              {g}
            </h3>
            {keys.map((k) => (
              <button key={k} className="navrow" onClick={() => setPage(k)}>
                <span className="navrow-txt">
                  <span className="navrow-t">{PAGES[k].title}</span>
                  <span className="navrow-s">{PAGES[k].cap}</span>
                </span>
                <span className="navrow-chev" aria-hidden="true">
                  ›
                </span>
              </button>
            ))}
          </section>
        ))}
        {storageWarning}
      </div>
    );
  return (
    <div>
      <button className="backlink" onClick={() => setPage(null)}>
        <span aria-hidden="true">‹</span> Back
      </button>
      <h1 className="screen-title">{PAGES[page].title}</h1>
      {page === "later" && <LaterPage p={p} />}
      {page === "credit" && <CreditPage p={{ ...p, openBanks: () => setPage("banks") }} />}
      {page === "income" && (
        <section className="card setpage">
          <div className="field">
            <label>
              How money comes in<span className="f-sub">This sets how Home paces your money.</span>
            </label>
            <select
              className="statepick"
              value={settings.incomeMode || "paycheck"}
              onChange={(e) => setSetting("incomeMode", e.target.value)}
            >
              <option value="paycheck">Paycheck</option>
              <option value="hourly">Hourly</option>
              <option value="freelance">Freelance</option>
            </select>
          </div>
          {payAuto && <PayAuto found={p.found} settings={settings} act={payAct} />}
          {!payAuto && p.found && settings.incomeMode !== "freelance" && (
            <div className="planhint" role="group" aria-label="Found in your bank">
              <IconChip kind="stash" icon="down" />
              <div>
                <b>{p.found.main.name ? "We found pay from " + p.found.main.name : "We found a paycheck"}</b>
                <span className="f-sub">{checkLine(p.found.main)}.</span>
              </div>
              <button className="act soft" onClick={() => payAct.use(p.found.main)}>
                Keep it updated
              </button>
            </div>
          )}
          {(settings.incomeMode || "paycheck") === "freelance" && (
            <div
              className="hint"
              style={{
                marginTop: 2,
              }}
            >
              Home paces your bank balance across the month and each payment that lands raises the answer.
            </div>
          )}
          {!payAuto && (settings.incomeMode || "paycheck") !== "freelance" && (
            <div className="field">
              <label>
                {(settings.incomeMode || "paycheck") === "hourly"
                  ? "Typical take-home per check"
                  : "Direct deposit per paycheck"}
              </label>
              <MoneyInput
                key={"pc" + rev}
                defaultValue={centsToField(pay.amount)}
                placeholder="e.g. 2500"
                onBlur={(e) => {
                  const c = C.parseDollars(e.target.value);
                  if (c != null)
                    applyPaycheck({
                      amount: c,
                    });
                }}
              />
            </div>
          )}
          {!payAuto && (settings.incomeMode || "paycheck") !== "freelance" && (
            <div className="field">
              <label>Pay schedule</label>
              <select
                className="statepick"
                value={paySched}
                onChange={(e) =>
                  applyPaycheck({
                    schedule: e.target.value,
                  })
                }
              >
                <option value="weekly">Weekly</option>
                <option value="biweekly">Every 2 weeks</option>
                <option value="semimonthly">Twice a month</option>
                <option value="monthly">Monthly</option>
              </select>
            </div>
          )}
          {!payAuto && (settings.incomeMode || "paycheck") !== "freelance" && (
            <div className="field">
              <label>
                Next payday<span className="f-sub">Every answer paces to this day.</span>
              </label>
              <input
                type="date"
                className={pay.payDate ? void 0 : "date-empty"}
                placeholder="Pick a date"
                style={{
                  width: 150,
                }}
                defaultValue={pay.payDate || ""}
                onChange={(e) =>
                  applyPaycheck({
                    payDate: e.target.value,
                  })
                }
              />
            </div>
          )}
          {(settings.incomeMode || "paycheck") !== "freelance" && payMonthly > 0 && (
            <div className="taxbox">
              <div className="tax-net">
                {fmt0(payMonthly)}
                <span>/mo take-home</span>
              </div>
            </div>
          )}
        </section>
      )}
      {page === "savings" && <StashParts p={p} />}
      {page === "savings" && (
        <section className="card setpage">
          {savePlan ? (
            <div className="field">
              <label>
                {fmt0(savePlan.cents)} each {now.period.mode === "cycle" ? "payday" : "month"}
                <span className="f-sub">Home reminds you and you tap to stash.</span>
              </label>
              <button className="btn quiet" onClick={planAct.stop}>
                Stop
              </button>
            </div>
          ) : (
            !(settings.monthlySavings > 0) && hint("save")
          )}
          <div className="field">
            <label>
              Amount per month<span className="f-sub">This is stashed on the 1st of each month.</span>
            </label>
            <MoneyInput
              key={"ms" + rev}
              defaultValue={centsToField(settings.monthlySavings)}
              onBlur={(e) => {
                const c = C.parseDollars(e.target.value);
                if (c != null) {
                  setSetting("monthlySavings", c);
                  setSetting("planTs", Date.now());
                }
              }}
            />
          </div>
          <div className="field">
            <label>
              Savings goal<span className="f-sub">{steps.length ? "Leave it blank and it grows as you save." : "The water line fills toward this."}</span>
            </label>
            <MoneyInput
              key={"sg" + rev + settings.savingsGoal}
              defaultValue={centsToField(settings.savingsGoal)}
              placeholder={own || !steps.length ? void 0 : "Automatic"}
              onBlur={(e) => {
                if (!e.target.value.trim()) return own && setSetting("savingsGoal", 0);
                setMoney("savingsGoal")(e);
              }}
            />
          </div>
          {plan && left > 0 && <p className="fine">{((own ? "" : "Your next step is " + fmt0(goal) + ". ") + reachLine(plan, goal, settings, toward)).trim()}</p>}
          {savePlaces.map(([k, v]) => (
            <div className="field" key={k}>
              <label>
                {v.name}
                <span className="f-sub">Transfers here go to {v.as === "later" ? "For later" : ((p.categories || []).find((c) => c.id === v.as) || PL.INVEST).name}.</span>
              </label>
              <button className="btn quiet" onClick={() => placeAct.no(k, v.name)} aria-label={"Stop counting " + v.name + " as savings"}>
                Remove
              </button>
            </div>
          ))}
        </section>
      )}
      {page === "safety" && (
        <section className="card setpage">
          {hint("floor")}
          {(settings.savingsAnchor || {}).cents != null && (
            <div className="field">
              <label>
                Savings account<span className="f-sub">Your bank keeps this current.</span>
              </label>
              <b className="num">{fmt0(settings.savingsAnchor.cents)}</b>
            </div>
          )}
          <div className="field">
            <label>
              Your floor<span className="f-sub">Answers keep your bank above this.</span>
            </label>
            <MoneyInput
              key={"bf" + rev + settings.balanceFloor}
              defaultValue={centsToField(settings.balanceFloor)}
              onBlur={setMoney("balanceFloor")}
            />
          </div>
          {steps.length > 0 && (
            <>
              <h2 className="netsteps-h">Your safety net</h2>
              <NetSteps plan={plan} />
            </>
          )}
          <div className="field">
            <label>
              {steps.length ? "Last step" : "Safety net goal"}
              <span className="f-sub">{steps.length ? "How many months to end up with." : "How many months your safety net should cover."}</span>
            </label>
            <input
              key={"tr" + rev}
              type="number"
              inputMode="numeric"
              defaultValue={settings.targetRunway}
              onBlur={(e) => {
                const n = parseInt(e.target.value, 10);
                if (isFinite(n) && n > 0) setSetting("targetRunway", n);
              }}
            />
          </div>
        </section>
      )}
      {page === "bills" && (
        <section className="card setpage">
          <CommitmentsSetup settings={settings} setSetting={setSetting} />
        </section>
      )}
      {page === "banks" && (
        <section className="card setpage">
          <div
            className="sub"
            style={{
              marginTop: 0,
              marginBottom: 12,
            }}
          >
            Read-only connections see balances and transactions but never move money.
          </div>
          <div className="bank-src">
            <span>Connection source</span>
            <select
              value={settings.bankProviderMode === "relay" ? "relay" : "plaid"}
              onChange={(e) => setSetting("bankProviderMode", e.target.value)}
              aria-label="Bank connection source"
            >
              <option value="plaid">{"Plaid (tap & log in) · at cost"}</option>
              <option value="relay">SimpleFIN (paste token) · $1.50/mo to SimpleFIN</option>
            </select>
          </div>
          <details className="hint-more">
            <summary>{"Pricing & how connections work"}</summary>
            <div
              className="hint"
              style={{
                marginTop: 8,
              }}
            >
              {
                "The app is free and connections cost $1.50/mo to SimpleFIN or an at-cost Plaid Pass ("
              }
              <a href="https://inmystash.com/pricing" target="_blank" rel="noopener">
                pricing
              </a>
              {" · "}
              <a href="https://inmystash.com/connect" target="_blank" rel="noopener">
                how to connect
              </a>
              ).
            </div>
            <div className="hint">
              Bank changes apply here at once and reach other devices at the next sync.
            </div>
          </details>
          <BankConnect settings={settings} setSetting={setSetting} disconnectBank={disconnectBank} sfMap={p.sfMap} setRole={p.setRole} />
        </section>
      )}
      {page === "sync" && (
        <section className="card setpage">
          <LinkDevices settings={settings} setSetting={setSetting} data={data} cloudSync={p.cloudSync} exportJSON={exportJSON} />
          <div className={"syncline" + (deviceSync.err ? " bad" : "")} role="status">
            <span className="sync-dot" aria-hidden="true" />
            <span className="sync-msg">{deviceSyncLine}</span>
          </div>
          <p className="hint">Our server can't read your synced copy.</p>
        </section>
      )}
      {page === "lock" && (
        <section className="card setpage">
          <LockSetup settings={settings} setSetting={setSetting} data={data} />
        </section>
      )}
      {page === "data" && (
        <section className="card setpage">
          <div
            className="btn-row"
            style={{
              marginTop: 0,
            }}
          >
            <button className="btn primary" onClick={exportJSON}>
              Export backup
            </button>
            <label className="btn quiet filelabel">
              Import backup
              <input
                type="file"
                accept="application/json"
                style={{
                  display: "none",
                }}
                onChange={(e) => {
                  const f = e.target.files[0];
                  if (f) {
                    setImportErr(false);
                    importJSON(f, () => setImportErr(true));
                  }
                }}
              />
            </label>
            <button
              className="btn quiet"
              style={{
                marginTop: 8,
                marginRight: 8,
              }}
              onClick={() => {
                const txt = p.makeDiag ? p.makeDiag() : "";
                const done = () => buzz(8);
                if (navigator.clipboard && navigator.clipboard.writeText)
                  navigator.clipboard.writeText(txt).then(done, done);
                const blob = new Blob([txt], {
                  type: "text/plain",
                });
                const a = document.createElement("a");
                a.href = URL.createObjectURL(blob);
                a.download = "inmystash-diagnostic.txt";
                a.click();
                setTimeout(() => URL.revokeObjectURL(a.href), 4000);
              }}
            >
              Copy diagnostic report
            </button>
            <div
              className="hint"
              style={{
                marginTop: 6,
                marginBottom: 2,
              }}
            >
              Copies and downloads this month’s full ledger and it stays on your device unless you share it.
            </div>
            {!startOver && (
              <button className="btn danger-quiet" onClick={() => setStartOver(true)}>
                Start over
              </button>
            )}
          </div>
          {startOver && <StartOver onCancel={() => setStartOver(false)} />}
          {importErr && (
            <div
              className="verdict red"
              style={{
                marginTop: 10,
              }}
            >
                            <span>
                <b>Couldn't read that file</b>
                <span className="v-sub">It isn't a valid backup and your data is untouched.</span>
              </span>
            </div>
          )}
        </section>
      )}
      {page === "display" && (
        <section className="card setpage">
          <div className="lock-row" style={{ marginTop: 0, marginBottom: 10 }}>
            <span>Appearance</span>
            <select value={settings.theme || "system"} onChange={(e) => setSetting("theme", e.target.value)} aria-label="Appearance">
              <option value="system">Match my phone</option>
              <option value="light">Light</option>
              <option value="dark">Dark</option>
            </select>
          </div>
          <div
            className="lock-row"
            style={{
              marginTop: 0,
              marginBottom: 10,
            }}
          >
            <span>
              {tr("set_language")}
            </span>
            <select
              value={settings.lang || "system"}
              onChange={(e) => setSetting("lang", e.target.value)}
              aria-label={tr("set_language")}
            >
              <option value="system">{tr("set_language_system")}</option>
              {Object.keys(LANG_NAMES).map((code) => (
                <option key={code} value={code}>
                  {LANG_NAMES[code] + (code === "en" ? "" : " \u00b7 partial")}
                </option>
              ))}
            </select>
          </div>
          <div
            className="hint"
            style={{
              marginTop: -4,
              marginBottom: 10,
            }}
          >
            Only the welcome and lock screens are translated so far.
          </div>
          <div
            className="lock-row"
            style={{
              marginTop: 0,
              marginBottom: 10,
            }}
          >
            <span>
              Text size
            </span>
            <select
              value={String(settings.uiScale || 1)}
              onChange={(e) => setSetting("uiScale", +e.target.value)}
              aria-label="Text size"
            >
              <option value="1">Default</option>
              <option value="1.15">Large</option>
              <option value="1.3">Largest</option>
            </select>
          </div>
        </section>
      )}
      {page === "about" && (
        <div>
          <section className="card setpage">
            <div
              className="sub"
              style={{
                marginTop: 0,
              }}
            >
              In My Stash is a decision-support tool and not licensed financial advice.
            </div>
            <div className="about-links">
              <a href="https://inmystash.com/pricing" target="_blank" rel="noopener">
                Pricing
              </a>
              {!nativePlaidBridge() && (
                <a href="https://inmystash.com/support" target="_blank" rel="noopener">
                  ♥ Keep it free
                </a>
              )}
              <a href="https://inmystash.com/privacy" target="_blank" rel="noopener">
                Privacy Policy
              </a>
              <a href="https://inmystash.com/terms" target="_blank" rel="noopener">
                Terms
              </a>
              <a href="https://inmystash.com/security-whitepaper" target="_blank" rel="noopener">
                Security
              </a>
            </div>
            <div className="btn-row">
              <button
                className="btn quiet"
                style={{
                  marginTop: 8,
                }}
                onClick={() => setSetting("onboarded", false)}
              >
                Replay welcome tour
              </button>
              <div
                className="hint"
                style={{
                  marginTop: 6,
                  marginBottom: 2,
                }}
              >
                Replays the welcome without touching your data.
              </div>
            </div>
          </section>
          <section className="card setpage">
            <h3 className="setgroup-h">Self-check</h3>
            <div className="hint" style={{ marginTop: 0, marginBottom: 10 }}>
              Re-runs the app's built-in tests on this device.
            </div>
            <div
              className="btn-row"
              style={{
                marginTop: 0,
              }}
            >
              <button className="btn quiet" onClick={runCheck}>
                Run self-check
              </button>
            </div>
            {check && (
              <div className="selfcheck">
                {check.fail === 0 ? (
                  <span className="tag ok">
                    {"All "}
                    {check.pass}
                    {" checks passed"}
                  </span>
                ) : (
                  <span>
                    <span className="tag over">
                                            {check.fail}
                      {" failed"}
                    </span>
                    <div className="fails">
                      {check.log
                        .filter((l) => l[0] === "fail")
                        .map((l) => l[1])
                        .join("\n")}
                    </div>
                  </span>
                )}
              </div>
            )}
          </section>
        </div>
      )}
      {storageWarning}
    </div>
  );
}
// "Start over": this device only, or everything including what the relay holds.
function StartOver({ onCancel }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const online = !!(window.__stashHasRelayId && window.__stashHasRelayId());
  const all = () => {
    if (!online) return eraseDevice();
    setBusy(true);
    setErr("");
    window.BankProviderRelay.eraseAccount().then(eraseDevice, (e) => {
      setBusy(false);
      setErr(
        /^offline$/.test(e && e.message)
          ? "You're offline so nothing was erased."
          : "We couldn't reach our server so nothing was erased.",
      );
    });
  };
  return (
    <div className="startover" role="group" aria-label="Start over">
      <h3>Erase everything?</h3>
      <p className="hint">
        {online
          ? "This erases this device and our encrypted copy and disconnects your banks."
          : "This erases everything on this device."}
      </p>
      {online && <p className="hint">Pick “This device only” if you still use the app on another one.</p>}
      {err && (
        <p className="hint err" role="alert">
          {err}
        </p>
      )}
      <div className="btn-row">
        <button className="btn danger" onClick={all} disabled={busy}>
          {busy ? "Erasing…" : "Erase everything"}
        </button>
        {online && (
          <button className="btn quiet" onClick={eraseDevice} disabled={busy}>
            This device only
          </button>
        )}
        <button className="btn quiet" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </div>
  );
}
