function Acc({ title, cap, children, defaultOpen }) {
  const [open, setOpen] = useState(!!defaultOpen);
  return (
    <section className={"card acc" + (open ? " open" : "")}>
      <button className="acc-head" onClick={() => setOpen((o) => !o)}>
        <span className="acc-txt">
          <span className="acc-title">{title}</span>
          {cap ? <span className="acc-cap">{cap}</span> : null}
        </span>
        <svg className="acc-chev" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
          <path
            d="M4 6l4 4 4-4"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
      {open && <div className="acc-body">{children}</div>}
    </section>
  );
}
function Settings(p) {
  // Reconnect deep-link: open the bank panels so the flow lands ready.
  const [reconnOpen] = useState(() => {
    try {
      return localStorage.getItem("stash.reconnect") === "1";
    } catch (e) {
      return false;
    }
  });
  // Home's "Make answers real" card lands on the right group (stash.open = plan | bills | banks | privacy).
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
  } = p;
  const [check, setCheck] = useState(null);
  const [importErr, setImportErr] = useState(false);
  const [resetArmed, setResetArmed] = useState(false);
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
      "Plans around the lower of your recent average and your slowest month. Best for uneven income.",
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
    const a = window.runBudgetTests(C, window.BudgetTestSeed || SEED);
    const b = window.runReceiptTests
      ? window.runReceiptTests(window.BudgetReceipt, (window.BudgetTestSeed || SEED).categories)
      : {
          pass: 0,
          fail: 0,
          log: [],
        };
    const s =
      window.runSyncTests && window.BudgetSync
        ? window.runSyncTests(window.BudgetSync)
        : {
            pass: 0,
            fail: 0,
            log: [],
          };
    setCheck({
      pass: a.pass + b.pass + s.pass,
      fail: a.fail + b.fail + s.fail,
      log: a.log.concat(b.log, s.log),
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
  return (
    <div>
      <h2 className="screen-title">Settings</h2>
      <Acc
        title="Your plan"
        cap="income · savings · bills"
        defaultOpen={openGroup === "plan" || openGroup === "bills"}
      >
        <Acc title="Monthly plan" cap={planCap} defaultOpen={openGroup === "plan"}>
          <Acc
            title="Income"
            cap={
              (settings.incomeMode || "paycheck") === "freelance"
                ? "freelance · paced by your bank"
                : (settings.monthlyIncome || 0) > 0
                  ? (pay.amount || 0) > 0
                    ? money(pay.amount) +
                      " " +
                      SCHED_LABEL[paySched] +
                      " \xB7 " +
                      fmt0(settings.monthlyIncome) +
                      "/mo"
                    : fmt0(settings.monthlyIncome) + "/mo take-home"
                  : "off"
            }
          >
            <div className="field">
              <label>
                How money comes in<span className="f-sub">sets what Home paces against</span>
              </label>
              <select
                className="statepick"
                value={settings.incomeMode || "paycheck"}
                onChange={(e) => setSetting("incomeMode", e.target.value)}
              >
                <option value="paycheck">Regular paycheck</option>
                <option value="hourly">Hourly · checks vary</option>
                <option value="freelance">Freelance · no payday</option>
              </select>
            </div>
            {(settings.incomeMode || "paycheck") === "freelance" && (
              <div
                className="hint"
                style={{
                  marginTop: 2,
                }}
              >
                Home paces what's in the bank across the rest of the month — every payment that lands
                stretches the answer. The payday fields below are ignored in this mode.
              </div>
            )}
            {(settings.incomeMode || "paycheck") !== "freelance" && (
              <div className="field">
                <label>
                  {(settings.incomeMode || "paycheck") === "hourly"
                    ? "Typical take-home per check"
                    : "Direct deposit per paycheck"}
                </label>
                <input
                  key={"pc" + rev}
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  defaultValue={pay.amount ? (pay.amount / 100).toFixed(2) : ""}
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
            {(settings.incomeMode || "paycheck") !== "freelance" && (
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
            {(settings.incomeMode || "paycheck") !== "freelance" && (
              <div className="field">
                <label>
                  Next payday<span className="f-sub">powers “left until payday” on the home screen</span>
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
          </Acc>
          <Acc
            title="Savings"
            cap={
              (settings.monthlySavings || 0) > 0
                ? fmt0(settings.monthlySavings) +
                  "/mo" +
                  ((settings.savingsGoal || 0) > 0 ? " \xB7 goal " + fmt0(settings.savingsGoal) : "")
                : "off"
            }
          >
            <div className="field">
              <label>
                Amount per month<span className="f-sub">set aside on the 1st, before anything else</span>
              </label>
              <input
                key={"ms" + rev}
                type="number"
                inputMode="decimal"
                defaultValue={((settings.monthlySavings || 0) / 100).toFixed(0)}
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
                Savings goal<span className="f-sub">shows progress on the Saved up tile</span>
              </label>
              <input
                key={"sg" + rev}
                type="number"
                inputMode="decimal"
                defaultValue={((settings.savingsGoal || 0) / 100).toFixed(0)}
                onBlur={setMoney("savingsGoal")}
              />
            </div>
          </Acc>
          {null}
        </Acc>
        <Acc
          title="Safety net"
          cap={
            (settings.bankAnchor ? fmt0(settings.bankAnchor.cents) + " in the bank \xB7 " : "") +
            settings.targetRunway +
            "-mo goal"
          }
        >
          <div className="field">
            <label>
              Savings starting point
              <span className="f-sub">{`what's in savings before any "set aside" entries`}</span>
            </label>
            <input
              key={"ss" + rev}
              type="number"
              inputMode="decimal"
              defaultValue={((settings.savedStart || 0) / 100).toFixed(0)}
              onBlur={setMoney("savedStart")}
            />
          </div>
          <div className="field">
            <label>
              Keep at least<span className="f-sub">a bank floor the decider won't let you drop under</span>
            </label>
            <input
              key={"bf" + rev}
              type="number"
              inputMode="decimal"
              defaultValue={((settings.balanceFloor || 0) / 100).toFixed(0)}
              onBlur={setMoney("balanceFloor")}
            />
          </div>
          <div className="field">
            <label>
              Goal<span className="f-sub">months it should cover</span>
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
        </Acc>
        <Acc
          defaultOpen={openGroup === "bills"}
          title={"Recurring & upcoming"}
          cap={
            (settings.commitments || []).length
              ? settings.commitments.length + " item" + (settings.commitments.length === 1 ? "" : "s")
              : "auto"
          }
        >
          <CommitmentsSetup settings={settings} setSetting={setSetting} />
        </Acc>
      </Acc>
      <Acc
        title={"Banks & sync"}
        cap="connections · your devices"
        defaultOpen={reconnOpen || openGroup === "banks"}
      >
        <Acc
          defaultOpen={reconnOpen || openGroup === "banks"}
          title={tr("set_banks")}
          cap={
            (settings.bankLinks || []).length
              ? settings.bankLinks.length + " bank" + (settings.bankLinks.length === 1 ? "" : "s")
              : tr("set_banks_none")
          }
        >
          <div
            className="sub"
            style={{
              marginTop: 0,
              marginBottom: 12,
            }}
          >
            Read-only connections. In My Stash can see balances and transactions — it can never move your
            money, and your data stays encrypted on this device.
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
                "The app is free, always. SimpleFIN sync is free from us (SimpleFIN itself charges $1.50/mo, paid to them directly). Plaid links use an at-cost Plaid Pass because Plaid bills us per connected bank — "
              }
              <a href="https://inmystash.com/pricing" target="_blank" rel="noopener">
                pricing
              </a>
              {". Step-by-step: "}
              <a href="https://inmystash.com/connect" target="_blank" rel="noopener">
                how to connect
              </a>
              .
            </div>
            <div className="hint">
              Adding or removing a bank takes effect on this device right away; other devices catch up at the
              next sync.
            </div>
          </details>
          <BankConnect settings={settings} setSetting={setSetting} disconnectBank={disconnectBank} />
        </Acc>
        <Acc title="Sync across devices" cap="automatic">
          <div
            className="hint"
            style={{
              marginTop: 0,
            }}
          >
            Your devices stay in sync automatically in the background — nothing to set up. The synced copy is
            encrypted on this device before it leaves, so the server only ever holds ciphertext it cannot
            read.
          </div>
        </Acc>
      </Acc>
      <Acc defaultOpen={openGroup === "privacy"} title={"Privacy & data"} cap="lock · export · self-check">
        <Acc title="Your data" cap="export · import · start over">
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
              Numbers look wrong? This copies (and downloads) this month’s ledger exactly as the app sees it —
              every counted and excluded row. It stays on your device unless you choose to share it.
            </div>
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
              Walks you through the welcome again — your transactions, income, savings, and settings stay
              exactly as they are.
            </div>
            <button
              className="btn danger-quiet"
              onClick={() => {
                if (resetArmed) {
                  setResetArmed(false);
                  try {
                    localStorage.removeItem("budget:sync:v1");
                  } catch (e) {}
                  STORE.wipe().finally(() => location.reload());
                } else {
                  setResetArmed(true);
                  setTimeout(() => setResetArmed(false), 3e3);
                }
              }}
            >
              {resetArmed ? "Tap again to erase everything" : "Start over"}
            </button>
          </div>
          {importErr && (
            <div
              className="verdict red"
              style={{
                marginTop: 10,
              }}
            >
              <span className="v-ic">✕</span>
              <span>
                <b>Couldn't read that file</b>
                <span className="v-sub">It wasn't a valid backup — your current data is untouched.</span>
              </span>
            </div>
          )}
        </Acc>
        <Acc
          title="Self-check"
          cap={
            check
              ? check.fail === 0
                ? "\u2713 all " + check.pass + " passed"
                : "\u2715 " + check.fail + " failed"
              : "verify the app's math"
          }
        >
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
                  {"\u2713 all "}
                  {check.pass}
                  {" checks passed"}
                </span>
              ) : (
                <span>
                  <span className="tag over">
                    {"\u2715 "}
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
        </Acc>
        <Acc
          defaultOpen={openGroup === "privacy"}
          title="App lock"
          cap={settings.lock && settings.lock.enabled ? "On · 6-digit PIN" : "Off"}
        >
          <LockSetup settings={settings} setSetting={setSetting} data={data} />
        </Acc>
      </Acc>
      <Acc title="App" cap="language · text size · about">
        <Acc title={"App & data"} cap={"build " + BUILD_ID}>
          <div
            className="lock-row"
            style={{
              marginTop: 0,
              marginBottom: 10,
            }}
          >
            <span
              style={{
                fontSize: "var(--t-body)",
                fontWeight: 700,
                letterSpacing: "-.01em",
                color: "var(--ink)",
              }}
            >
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
                  {LANG_NAMES[code]}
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
            Translated so far: the welcome and lock screens. Everything else is in English for now.
          </div>
          <div
            className="lock-row"
            style={{
              marginTop: 0,
              marginBottom: 10,
            }}
          >
            <span
              style={{
                fontSize: "var(--t-body)",
                fontWeight: 700,
                letterSpacing: "-.01em",
                color: "var(--ink)",
              }}
            >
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
        </Acc>
        <Acc title="About">
          <div
            className="sub"
            style={{
              marginTop: 0,
            }}
          >
            In My Stash is a decision-support tool, not licensed financial advice. Money is stored as exact
            cents; totals are always recomputed from your transactions, never stored.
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
        </Acc>
      </Acc>
      {(STORE.corrupted || STORE.saveFailed) && (
        <div className="footnote">
          {STORE.corrupted
            ? "\u26A0 previous save was unreadable \u2014 a backup copy was kept"
            : "\u26A0 saving to this browser failed \u2014 use Export to keep your data"}
        </div>
      )}
    </div>
  );
}
