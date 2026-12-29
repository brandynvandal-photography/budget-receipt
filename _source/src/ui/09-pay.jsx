/* ---- Paychecks found in bank deposits (payday.js). The app asks once. After a
   yes the amount and payday are worked out from the deposits on every render and
   never written back. settings.payAuto = { on, key, amount, no }. ---- */
const SCHED_WORDS = { weekly: "every week", biweekly: "every 2 weeks", semimonthly: "twice a month", monthly: "every month" };
function usePayActions({ data, found, settings, setSetting, say }) {
  const saved = data.settings,
    auto = saved.payAuto || {};
  const put = (next, msg) => {
    const was = Object.fromEntries(Object.keys(next).map((k) => [k, saved[k]]));
    Object.entries(next).forEach(([k, v]) => setSetting(k, v));
    if (msg) say(msg, () => Object.entries(was).forEach(([k, v]) => setSetting(k, v)));
  };
  const no = (key) => ({ ...(auto.no || {}), [key]: 1 });
  return {
    use: (m) => {
      const { [m.key]: _, ...rest } = auto.no || {};
      put(
        {
          paycheck: m.pay,
          monthlyIncome: m.month,
          planTs: Date.now(),
          payAuto: { on: 1, key: m.key, amount: m.pay.amount, no: rest },
          ...(!m.steady ? { incomeMode: "hourly" } : {}),
        },
        "Your payday now updates itself.",
      );
    },
    no: (m) => put({ payAuto: { ...auto, no: no(m.key) } }, "We won't ask about that again."),
    // keep today's numbers and hand the fields back
    manual: () => {
      const { more, ...pay } = settings.paycheck || {};
      put({ paycheck: pay, payAuto: { ...auto, on: 0, no: no(auto.key) } }, "You set your payday now.");
    },
    seen: () => put({ payAuto: { ...auto, amount: found.main.pay.amount } }),
  };
}
const checkLine = (m) => (m.steady ? fmt0(m.pay.amount) : "About " + fmt0(m.pay.amount)) + " " + SCHED_WORDS[m.pay.schedule];
const nextCheck = (pay) => shortDay(C.payNext(pay, I.addDays(TODAY, 1)));
function PayAsk({ m, act }) {
  return (
    <section className="g tip swap" aria-label="We found a paycheck">
      <IconChip kind="stash" icon="down" />
      <div>
        <h2>{m.name ? "Is " + m.name + " your paycheck?" : "Is this your paycheck?"}</h2>
        <p className="dim">
          {checkLine(m)}. The next one looks like {nextCheck(m.pay)}.
        </p>
      </div>
      <div className="btn-row">
        <button className="act" onClick={() => act.use(m)}>
          Yes it is
        </button>
        <button className="act soft" onClick={() => act.no(m)}>
          No
        </button>
      </div>
    </section>
  );
}
function PayChanged({ change, act }) {
  return (
    <section className="g tip swap" aria-label="Your pay changed">
      <IconChip kind="stash" icon="down" />
      <div>
        <h2>
          Your check went {change.to > change.from ? "up" : "down"} to {fmt0(change.to)}
        </h2>
        <p className="dim">It was {fmt0(change.from)} and your plan now uses the new amount.</p>
      </div>
      <div className="btn-row">
        <button className="act" onClick={act.seen}>
          Got it
        </button>
      </div>
    </section>
  );
}
// What the bank tells us on the Income & payday page.
function PayAuto({ found, settings, act }) {
  const no = (settings.payAuto || {}).no || {};
  return (
    <>
      {[found.main].concat(found.more.filter((x) => !no[x.key])).map((m, i) => (
        <div className="field" key={m.key}>
          <label>
            {m.name || "Your paycheck"}
            <span className="f-sub">
              {checkLine(m)}. Next is {nextCheck(m.pay)}.
            </span>
          </label>
          {i > 0 && (
            <button className="btn quiet" onClick={() => act.no(m)} aria-label={"Stop counting " + (m.name || "this") + " as pay"}>
              Not pay
            </button>
          )}
        </div>
      ))}
      <div className="field">
        <label>
          Updates itself<span className="f-sub">Your bank deposits keep this current.</span>
        </label>
        <button className="btn quiet" onClick={act.manual}>
          Set it myself
        </button>
      </div>
    </>
  );
}
// The safety net grows a step at a time.
const stepName = (s) => (s.months === 0 ? "A month of basics" : s.months === 1 ? "A month of everything" : s.months + " months of everything");
function NetSteps({ plan }) {
  return (
    <ol className="netsteps" aria-label="Your safety net steps">
      {plan.steps.map((s, i) => {
        const got = i < plan.met,
          on = i === plan.met;
        return (
          <li key={s.months} className={got ? "got" : on ? "on" : ""} aria-current={on ? "step" : void 0}>
            <i aria-hidden="true">{got ? "✓" : i + 1}</i>
            <span>
              {stepName(s)}
              <span className="f-sub">{got ? "Saved" : on ? fmt0(Math.max(0, plan.saved)) + " of " + fmt0(s.cents) : fmt0(s.cents)}</span>
              {on && (
                <span className="fill" aria-hidden="true">
                  <b style={{ width: Math.max(3, Math.min(100, (plan.saved / s.cents) * 100)) + "%" }} />
                </span>
              )}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
function NetReached({ plan, setSetting }) {
  const s = plan.steps[plan.met - 1];
  return (
    <section className="g tip swap" aria-label="Safety net step reached">
      <IconChip kind="stash" icon="shield" />
      <div>
        <h2>You saved {stepName(s).replace("A month", "a month")}</h2>
        <p className="dim">{plan.goal ? "Your next step is " + fmt0(plan.goal.cents) + "." : "That is your whole safety net."}</p>
      </div>
      <div className="btn-row">
        <button className="act" onClick={() => setSetting("netStep", plan.met)}>
          Got it
        </button>
      </div>
    </section>
  );
}
