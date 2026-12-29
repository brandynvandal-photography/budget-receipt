/* ---- A plan that fits: a floor, an amount to stash and a first goal, worked
   out by BudgetInsights.plan. They are suggestions. Nothing changes until one is
   tapped and every tap can be undone. What was accepted lives in settings:
     balanceFloor, savingsGoal      the same settings a person can type
     savePlan  { cents, from, done }  a reminder each payday. It records nothing
                                      until the person taps Stash. ---- */
function usePlanActions({ settings, setSetting, say, stashIt, now: n }) {
  const set = (key, val, msg) => {
    const was = settings[key];
    setSetting(key, val);
    say(msg, () => setSetting(key, was));
  };
  return {
    floor: (cents) => set("balanceFloor", cents, "Your floor is now " + fmt0(cents) + "."),
    goal: (cents) => set("savingsGoal", cents, "Your goal is now " + fmt0(cents) + "."),
    save: (cents, unit) => set("savePlan", { cents, from: n.period.start }, "We'll remind you each " + unit + "."),
    stop: () => set("savePlan", null, "Your reminder is off."),
    hide: (id) => set("tipsOff", { ...(settings.tipsOff || {}), [id]: "9999" }, "You won't see that tip again."),
    stash: (cents) => {
      setSetting("savePlan", { ...settings.savePlan, done: n.period.start });
      stashIt(cents);
    },
    skip: () => set("savePlan", { ...settings.savePlan, done: n.period.start }, "Skipped this time."),
  };
}
// "You reach it in June." or nothing when there is no honest date to give.
function reachLine(plan, goal, settings, savedTotal) {
  const rate = (settings.savePlan || {}).cents * plan.checks || settings.monthlySavings || (plan.save || {}).month || 0;
  const m = I.reach(TODAY, goal, savedTotal, rate);
  if (!m) return "";
  return "You could reach it in " + monthLabel(m) + (m.slice(0, 4) === TODAY.slice(0, 4) ? "." : " " + m.slice(0, 4) + ".");
}
const GOAL_WHY = { basics: "That is about a month of basics.", month: "That is about a month of everything you pay for.", three: "That is about three months of everything you pay for." };
// The words and the button for each suggestion, shared by Home and settings.
function planItem(kind, plan, n, settings, savedTotal, act) {
  if (kind === "floor") {
    const f = plan.floor;
    if (f.covered) return { icon: "shield", chip: "floor", title: "Your " + fmt0(f.have) + " floor covers most rough stretches" };
    if (!f.step) return { icon: "shield", chip: "floor", title: "A " + fmt0(f.target) + " floor would cover most rough stretches", line: "There isn't room for it before " + horizonEnd(n) + " and that's okay." };
    return {
      icon: "shield", chip: "floor", go: "Use " + fmt0(f.to), run: () => act.floor(f.to),
      title: f.to >= f.target ? "A " + fmt0(f.to) + " floor covers most rough stretches" : "Start with a " + fmt0(f.to) + " floor",
      line: "Free to spend goes from " + whole(n.free) + " to " + whole(f.freeAfter) + ".",
    };
  }
  if (kind === "save") {
    const s = plan.save;
    if (!s) return null;
    if (!s.each) return { icon: "tuck", chip: "stash", title: "Nothing is spare to save right now", line: "That's okay and we'll keep checking." };
    return { icon: "tuck", chip: "stash", go: "Remind me", run: () => act.save(s.each, plan.unit), title: "You can stash " + fmt0(s.each) + " each " + plan.unit, line: "That still leaves room for bills and a rough stretch." };
  }
  const g = plan.goal;
  return g && { icon: "star", chip: "need", go: "Use " + fmt0(g.cents), run: () => act.goal(g.cents), title: (savedTotal > 0 ? "Your next goal could be " : "Your first goal could be ") + fmt0(g.cents), line: GOAL_WHY[g.what] + " " + reachLine(plan, g.cents, settings, savedTotal) };
}
// The one suggestion worth showing on Home, most protective first.
function nextPlan(plan, settings) {
  if (!plan) return null;
  const off = settings.tipsOff || {};
  if (!off["plan:floor"] && plan.floor.step && plan.floor.have < plan.floor.target / 2) return "floor";
  if (!off["plan:save"] && !settings.savePlan && !(settings.monthlySavings > 0) && plan.save && plan.save.each) return "save";
  if (!off["plan:goal"] && !(settings.savingsGoal > 0) && plan.goal && (settings.savePlan || settings.monthlySavings > 0)) return "goal";
  return null;
}
function PlanTip({ kind, plan, n, settings, savedTotal, act }) {
  const x = planItem(kind, plan, n, settings, savedTotal, act);
  return (
    <section className="g tip swap" aria-label="A plan that fits">
      <IconChip kind={x.chip} icon={x.icon} />
      <div>
        <h2>{x.title}</h2>
        <p className="dim">{x.line}</p>
      </div>
      <div className="btn-row">
        <button className="act" onClick={x.run}>
          {x.go}
        </button>
        <button className="act soft" onClick={() => act.hide("plan:" + kind)}>
          Hide tip
        </button>
      </div>
    </section>
  );
}
// This payday's stash: the planned amount or as much of it as fits.
function PlanDue({ due, plan, act }) {
  return (
    <section className="g tip swap" aria-label="Your savings plan">
      <IconChip kind="stash" icon="tuck" />
      <div>
        <h2>Stash {fmt0(due.cents)} this {plan ? plan.unit : "payday"}</h2>
        <p className="dim">{due.less ? "That is as much of your plan as fits right now." : "This is the plan you set."}</p>
      </div>
      <div className="btn-row">
        <button className="act" onClick={() => act.stash(due.cents)}>
          Stash {fmt0(due.cents)}
        </button>
        <button className="act soft" onClick={act.skip}>
          Skip it
        </button>
      </div>
    </section>
  );
}
// The same suggestion inside its settings page.
function PlanHint({ kind, plan, n, settings, savedTotal, act }) {
  const x = plan && planItem(kind, plan, n, settings, savedTotal, act);
  if (!x) return null;
  return (
    <div className="planhint" role="group" aria-label="Suggested for you">
      <IconChip kind={x.chip} icon={x.icon} />
      <div>
        <b>{x.title}</b>
        {x.line && <span className="f-sub">{x.line}</span>}
      </div>
      {x.go && (
        <button className="act soft" onClick={x.run}>
          {x.go}
        </button>
      )}
    </div>
  );
}
