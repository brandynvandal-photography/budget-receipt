function Onboarding({ settings, setSetting, setTab }) {
  const [step, setStep] = useState(0);
  const [floor, setFloor] = useState(settings.balanceFloor ? (settings.balanceFloor / 100).toFixed(0) : "");
  const pay0 = settings.paycheck || {};
  const [payDate, setPayDate] = useState(pay0.payDate || "");
  const [sched, setSched] = useState(pay0.schedule || "biweekly");
  const [payAmt, setPayAmt] = useState(pay0.amount ? (pay0.amount / 100).toFixed(0) : "");
  // How money comes in: regular paycheck / hourly (varies) / freelance (no payday)
  const [iMode, setIMode] = useState(settings.incomeMode || "paycheck");
  const [hrRate, setHrRate] = useState("");
  const [hrHours, setHrHours] = useState("");
  // hours × rate → estimated take-home per check (≈12% withholding haircut,
  // stated as an estimate — the user can overwrite it)
  const hrEst = (() => {
    const r = parseFloat(hrRate),
      h = parseFloat(hrHours);
    if (!(r > 0) || !(h > 0)) return null;
    const weeks =
      sched === "weekly" ? 1 : sched === "biweekly" ? 2 : sched === "semimonthly" ? 52 / 24 : 52 / 12;
    return Math.round(r * h * weeks * 0.88);
  })();
  const N = 5;
  const finish = (goSettings) => {
    const c = C.parseDollars(floor);
    if (c != null && c >= 0) setSetting("balanceFloor", c);
    setSetting("incomeMode", iMode);
    const pa = iMode === "freelance" ? null : C.parseDollars(payAmt);
    // paycheck amount seeds the monthly plan too (×26/12 biweekly, ×52/12
    // weekly, ×2 semimonthly) so a brand-new user's first verdict has real
    // numbers behind it instead of a $0 month. Freelance mode has no payday
    // and no per-check amount — deposits are the plan.
    if (iMode !== "freelance" && (payDate || (pa != null && pa > 0)))
      setSetting("paycheck", {
        ...(settings.paycheck || {}),
        ...(payDate
          ? {
              payDate,
            }
          : {}),
        schedule: sched,
        ...(pa != null && pa > 0
          ? {
              amount: pa,
            }
          : {}),
      });
    if (pa != null && pa > 0 && !(settings.monthlyIncome > 0)) {
      const mult =
        sched === "weekly" ? 52 / 12 : sched === "biweekly" ? 26 / 12 : sched === "semimonthly" ? 2 : 1;
      setSetting("monthlyIncome", Math.round(pa * mult));
    }
    setSetting("onboarded", true);
    setTab(goSettings ? "settings" : "home");
  };
  const dots = (
    <div className="ob-dots">
      {Array.from({
        length: N,
      }).map((_, i) => (
        <span key={i} className={"ob-dot" + (i === step ? " on" : "")} />
      ))}
    </div>
  );
  const back =
    step > 0 ? (
      <button className="ob-back" onClick={() => setStep(step - 1)}>
        {tr("btn_back")}
      </button>
    ) : null;
  let body;
  if (step === 0) {
    body = (
      <div className="ob-card ob-welcome">
        <div className="ob-jar">
          <PocketMark size={52} />
        </div>
        {(() => {
          const _w = tr("ob_welcome_h").split("In My Stash");
          return (
            <h1 className="ob-h">
              {_w[0]}
              <span className="ob-wm">
                inmy<span className="logo-accent">stash.</span>
              </span>
              {_w.slice(1).join("In My Stash")}
            </h1>
          );
        })()}
        <div className="ob-hello-tag">
          <TypeOn text={tr("ask_ghost")} />
        </div>
        <p className="ob-p">{tr("ob_welcome_p")}</p>
        <div className="ob-actions">
          <button className="btn primary" onClick={() => setStep(1)}>
            {tr("ob_getstarted")}
          </button>
        </div>
      </div>
    );
  } else if (step === 1) {
    body = (
      <div className="ob-card">
        <div className="ob-eyebrow">{tr("ob_privacy_eyebrow")}</div>
        <h1 className="ob-h">{tr("ob_privacy_h")}</h1>
        <ul className="ob-ul">
          <li>{tr("ob_priv1")}</li>
          <li>{tr("ob_priv2")}</li>
          <li>{tr("ob_priv3")}</li>
          <li>{tr("ob_priv4")}</li>
        </ul>
        <a className="ob-legal-link" href="https://inmystash.com/privacy" target="_blank" rel="noopener">
          {tr("ob_read_privacy")}
        </a>
        <div className="ob-actions">
          <button className="btn primary" onClick={() => setStep(2)}>
            {tr("ob_iunderstand")}
          </button>
          {back}
        </div>
      </div>
    );
  } else if (step === 2) {
    body = (
      <div className="ob-card">
        <div className="ob-eyebrow">{tr("ob_bank_eyebrow")}</div>
        <h1 className="ob-h">{tr("ob_bank_h")}</h1>
        <p className="ob-p">{tr("ob_bank_p")}</p>
        <ul className="ob-ul">
          <li>{tr("ob_bank_r1")}</li>
          <li>{tr("ob_bank_r2")}</li>
        </ul>
        <BankConnect settings={settings} setSetting={setSetting} />
        <div className="ob-actions">
          <button
            className={"btn " + ((settings.bankLinks || []).length ? "primary" : "quiet")}
            onClick={() => setStep(3)}
          >
            {(settings.bankLinks || []).length ? tr("btn_continue") : tr("ob_bank_skip")}
          </button>
          {back}
        </div>
      </div>
    );
  } else if (step === 3) {
    body = (
      <div className="ob-card">
        <h1 className="ob-h">{tr("ob_basics_h")}</h1>
        <p className="ob-p">All optional — change anything later in Settings.</p>
        <div className="ob-fields">
          <div className="ob-field">
            <label>
              How does money come in?
              <span className="f-sub">This sets how In My Stash paces your answers.</span>
            </label>
            <div
              className="seg"
              role="group"
              aria-label="How does money come in?"
              style={{
                marginTop: 6,
              }}
            >
              <button
                type="button"
                className={iMode === "paycheck" ? "on" : ""}
                aria-pressed={iMode === "paycheck"}
                onClick={() => setIMode("paycheck")}
              >
                Paycheck
              </button>
              <button
                type="button"
                className={iMode === "hourly" ? "on" : ""}
                aria-pressed={iMode === "hourly"}
                onClick={() => setIMode("hourly")}
              >
                Hourly
              </button>
              <button
                type="button"
                className={iMode === "freelance" ? "on" : ""}
                aria-pressed={iMode === "freelance"}
                onClick={() => setIMode("freelance")}
              >
                Freelance
              </button>
            </div>
          </div>
          <div className="ob-field">
            <label>
              Never let my bank drop below
              <span className="f-sub">We'll warn you before a buy crosses it.</span>
            </label>
            <input
              type="number"
              inputMode="decimal"
              placeholder="$  e.g. 200"
              value={floor}
              onChange={(e) => setFloor(e.target.value)}
            />
          </div>
          {iMode !== "freelance" && (
            <div className="ob-field">
              <label>
                Next payday<span className="f-sub">Paces every answer to your next check.</span>
              </label>
              <input
                type="date"
                className={payDate ? void 0 : "date-empty"}
                placeholder="Pick a date"
                value={payDate}
                onChange={(e) => setPayDate(e.target.value)}
              />
              <select
                value={sched}
                onChange={(e) => setSched(e.target.value)}
                style={{
                  marginTop: 8,
                }}
              >
                <option value="weekly">Weekly</option>
                <option value="biweekly">Every 2 weeks</option>
                <option value="semimonthly">Twice a month</option>
                <option value="monthly">Monthly</option>
              </select>
            </div>
          )}
          {iMode === "hourly" && (
            <div className="ob-field">
              <label>
                Hourly rate × hours<span className="f-sub">Optional — estimates your typical check.</span>
              </label>
              <div
                style={{
                  display: "flex",
                  gap: 8,
                }}
              >
                <input
                  type="number"
                  inputMode="decimal"
                  placeholder="$/hr"
                  value={hrRate}
                  onChange={(e) => setHrRate(e.target.value)}
                  style={{
                    flex: 1,
                  }}
                />
                <input
                  type="number"
                  inputMode="decimal"
                  placeholder="hrs/week"
                  value={hrHours}
                  onChange={(e) => setHrHours(e.target.value)}
                  style={{
                    flex: 1,
                  }}
                />
              </div>
              {hrEst != null && (
                <button
                  type="button"
                  className="pill-link"
                  style={{
                    marginTop: 6,
                  }}
                  onClick={() => setPayAmt(String(hrEst))}
                >
                  {"Use ≈$" + hrEst.toLocaleString() + " per check (after ~12% withholding)"}
                </button>
              )}
            </div>
          )}
          {iMode !== "freelance" ? (
            <div className="ob-field">
              <label>
                {iMode === "hourly" ? "Typical take-home per check" : "Paycheck amount"}
                <span className="f-sub">
                  {iMode === "hourly"
                    ? "Your checks vary — a typical one is enough to start."
                    : "Take-home per check — makes your first answers real."}
                </span>
              </label>
              <input
                type="number"
                inputMode="decimal"
                placeholder="$  e.g. 1,500"
                value={payAmt}
                onChange={(e) => setPayAmt(e.target.value)}
              />
            </div>
          ) : (
            <div className="ob-field">
              <div
                className="f-sub"
                style={{
                  lineHeight: 1.5,
                }}
              >
                No payday needed. In My Stash paces what's really in your bank across the month — every
                payment that lands stretches the answer further. Log income with the + button, or connect your
                bank and deposits count themselves.
              </div>
            </div>
          )}
        </div>
        <div className="ob-actions">
          <button className="btn primary" onClick={() => setStep(4)}>
            {tr("btn_continue")}
          </button>
          {back}
        </div>
      </div>
    );
  } else {
    const hasBank = (settings.bankLinks || []).length > 0;
    body = (
      <div className="ob-card">
        <div className="ob-check">✓</div>
        <h1 className="ob-h">{tr("ob_ready_h")}</h1>
        <p className="ob-p">When you're ready, finish these in Settings:</p>
        <div className="ob-note">
          <div>{"🔒  Turn on a PIN lock to keep balances private."}</div>
          {hasBank ? (
            <div>{"🏦  Your bank is connected — spending will track itself."}</div>
          ) : (
            <div>{"🏦  Connect a bank anytime so spending tracks itself."}</div>
          )}
        </div>
        <div className="ob-actions">
          <button className="btn primary" onClick={() => finish(false)}>
            {tr("ob_start")}
          </button>
          <button className="btn quiet" onClick={() => finish(true)}>
            Set these up in Settings
          </button>
          {back}
        </div>
      </div>
    );
  }
  return (
    <div className="onboard">
      {dots}
      {body}
    </div>
  );
}
/* ---- Recurring & upcoming: bills/subscriptions/insurance the decider holds
   back. Each has an amount + a day of the month it's due; the "Stash or spend?"
   algorithm reserves what's still due this month before it says you can spend. ---- */
function CommitmentsSetup({ settings, setSetting }) {
  const list = settings.commitments || [];
  const [name, setName] = useState("");
  const [amt, setAmt] = useState("");
  const [day, setDay] = useState("1");
  const add = () => {
    const cents = C.parseDollars(amt);
    if (!name.trim() || cents == null || cents <= 0) return;
    const d = Math.max(1, Math.min(31, parseInt(day, 10) || 1));
    setSetting("commitments", [
      ...list,
      {
        id: "cm" + Date.now(),
        name: name.trim().slice(0, 40),
        amount: cents,
        dueDay: d,
      },
    ]);
    setName("");
    setAmt("");
    setDay("1");
  };
  const remove = (id) =>
    setSetting(
      "commitments",
      list.filter((c) => c.id !== id),
    );
  const total = list.reduce((s, c) => s + c.amount, 0);
  return (
    <div>
      <div
        className="sub"
        style={{
          marginTop: 0,
          marginBottom: 12,
        }}
      >
        For upcoming or one-off costs the bank hasn't seen yet. Recurring bills you already pay are detected
        automatically from your Bills category — no need to re-enter those.
      </div>
      {list.length > 0 && (
        <div className="cm-list">
          {list.map((c) => (
            <div key={c.id} className="cm-row">
              <span className="cm-name">{c.name}</span>
              <span className="cm-meta">
                {money(c.amount)}
                {" · day "}
                {c.dueDay}
              </span>
              <button className="cm-del" onClick={() => remove(c.id)} aria-label={"Remove " + c.name}>
                ×
              </button>
            </div>
          ))}
        </div>
      )}
      <div className="cm-add">
        <input
          className="cm-in cm-name-in"
          placeholder="Name (e.g. Rent)"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <input
          className="cm-in cm-amt-in"
          type="number"
          inputMode="decimal"
          placeholder="$"
          value={amt}
          onChange={(e) => setAmt(e.target.value)}
        />
        <input
          className="cm-in cm-day-in"
          type="number"
          inputMode="numeric"
          min={1}
          max={31}
          placeholder="Day"
          value={day}
          onChange={(e) => setDay(e.target.value)}
        />
        <button className="btn primary cm-addbtn" onClick={add}>
          Add
        </button>
      </div>
      {total > 0 && (
        <div
          className="hint"
          style={{
            marginTop: 10,
          }}
        >
          {money(total)}
          {"/mo committed across "}
          {list.length}
          {" item"}
          {list.length === 1 ? "" : "s"}.
        </div>
      )}
    </div>
  );
}
