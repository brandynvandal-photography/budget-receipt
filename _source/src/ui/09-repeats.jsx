/* ---- Repeats: everything that keeps charging, in three groups, and the ways
   to save that come out of it. All of it is worked out by BudgetInsights
   (repeating / tips); what the person chose lives in settings:
     repeatsOff  { id: 1 }                    "not recurring"
     cancels     { id: {name, cents, every, at, next} }   "I'm cancelling it"
     habitCaps   { place: {name, was, week, start, end} } a weekly cap, 4 weeks
     notDue      { "id@date": 1 }             one expected charge that is not coming
     tipsOff     { tipId: ISO date }          hidden until then ("9999" = for good) ---- */
const without = (map, key) => {
  const m = { ...(map || {}) };
  delete m[key];
  return m;
};
// Every way a repeat or a tip can be acted on, shared by Home and Repeats.
function useRepeatActions({ settings, setSetting, say, find }) {
  const put = (name, key, val) => setSetting(name, val == null ? without(settings[name], key) : { ...(settings[name] || {}), [key]: val });
  return {
    hideTip: (t) => {
      put("tipsOff", t.id, "9999");
      say("You won't see that tip again.", () => setSetting("tipsOff", settings.tipsOff || {}));
    },
    drop: (c) => {
      put("repeatsOff", c.id, 1);
      say(c.name + " is off your list.", () => setSetting("repeatsOff", settings.repeatsOff || {}));
    },
    cancel: (c) => {
      put("cancels", c.id, { name: c.name, cents: c.cents, every: c.every, at: TODAY, next: c.next });
      say("Cancel it with " + c.name + " and we'll watch for new charges.", () => setSetting("cancels", settings.cancels || {}));
    },
    keep: (id) => put("cancels", id, null),
    capHabit: (t) => {
      put("habitCaps", t.item.place, { name: t.name, was: t.was, week: t.week, start: TODAY, end: I.addDays(TODAY, 28) });
      say("Your cap is " + t.week + " a week for four weeks.", () => setSetting("habitCaps", settings.habitCaps || {}));
    },
    uncap: (place) => put("habitCaps", place, null),
    notDue: (d) => {
      const keep = {}; // dates long gone have nothing left to hide
      Object.keys(settings.notDue || {}).forEach((k) => (k.slice(-10) >= I.addDays(TODAY, -60) ? (keep[k] = 1) : 0));
      setSetting("notDue", { ...keep, [d.skip]: 1 });
      say(d.name + " is not held this time.", () => setSetting("notDue", settings.notDue || {}));
    },
    see: (c) => find({ key: c.key, name: c.q || c.name }, { start: c.charges[0].date, end: I.addDays(TODAY, 1) }),
  };
}
const per = (c) => (c.every === "year" ? " a year" : " a month");
// One way to save: what we noticed, what it is worth, one thing to do.
function TipCard({ tip: t, act, stashIt, safe, openRepeats }) {
  const stash = t.cents >= 100 && t.cents <= safe && (
    <button className="act" onClick={() => { stashIt(t.cents); t.type === "stopped" ? act.keep(t.id) : act.uncap(t.id); }}>
      Stash {fmt0(t.cents)}
    </button>
  );
  const done = (label, fn) => (
    <button className="act soft" onClick={fn}>
      {label}
    </button>
  );
  const no = done("Hide tip", () => act.hideTip(t));
  const V = {
    again: () => ["spend", "loop", t.name + " charged you again", "It took " + money(t.cents) + " on " + shortDay(t.date) + " after you planned to cancel.",
      <button className="act" onClick={() => act.see(t.item)}>See the charges</button>, done("I'm keeping it", () => act.keep(t.id))],
    stopped: () => ["stash", "star", "You keep " + moneyTight(t.cents) + per(t), t.name + " has stopped charging you.", stash, done("Done", () => act.keep(t.id))],
    result: () =>
      t.cents > 0
        ? ["stash", "star", "You kept " + fmt0(t.cents), "You spent that much less at " + t.name + " in four weeks.", stash, done("Done", () => act.uncap(t.id))]
        : ["floor", "star", "Your " + t.name + " cap is finished", "Spending there stayed about the same and that is okay.", done("Done", () => act.uncap(t.id))],
    up: () => ["spend", "loop", t.name + " went up " + moneyTight(t.cents) + per(t), "It was " + money(t.was) + " and now it is " + money(t.now) + ".",
      <button className="act" onClick={() => act.see(t.item)}>See the charges</button>, no],
    same: () => ["bill", "loop", "You pay for " + (["", "", "two", "three", "four", "five"][t.count] || t.count) + " " + t.word, "Together they cost " + moneyTight(t.cents) + " a month.",
      <button className="act" onClick={openRepeats}>Compare them</button>, no],
    habit: () => ["spend", catIcon(t.item.key), (t.fewer === 1 ? "One fewer stop" : "Two fewer stops") + " a week keeps " + fmt0(t.cents) + " a month", "You went to " + t.name + " " + t.item.times + " times in the last 30 days.",
      <button className="act" onClick={() => act.capHabit(t)}>Cap it at {t.week} a week</button>, no],
  };
  const [kind, icon, title, line, ...buttons] = V[t.type]();
  return (
    <section className="g tip swap" aria-label="Way to save">
      <IconChip kind={kind} icon={icon} />
      <div>
        <h2>{title}</h2>
        <p className="dim">{line}</p>
      </div>
      <div className="btn-row">{buttons.map((b, i) => (b ? <React.Fragment key={i}>{b}</React.Fragment> : null))}</div>
    </section>
  );
}
// The last charges as small columns so a price rise is visible at a glance.
function ChargeBars({ charges }) {
  const list = charges.slice(-6),
    max = Math.max(...list.map((t) => t.amount));
  return (
    <div className="cbars" role="img" aria-label={"Last charges were " + list.map((t) => money(t.amount)).join(" then ")}>
      {list.map((t) => (
        <span key={t.id}>
          <b>{moneyTight(t.amount)}</b>
          <i style={{ height: 6 + 40 * (t.amount / max) }} />
          {shortDay(t.date)}
        </span>
      ))}
    </div>
  );
}
function RepeatRow({ c, open, toggle, act, src, n, settings, goBills }) {
  const habit = c.group === "habit";
  const cap = habit && (settings.habitCaps || {})[c.place];
  const goal = cap && I.goalNow(src, n, c.place, cap);
  const going = !habit && (settings.cancels || {})[c.id];
  const year = c.every === "year" ? c.cents : c.monthly * 12;
  const tag = going ? ["Cancelling", ""] : goal && !goal.over ? [goal.week + " of " + cap.week + " this week", goal.week > cap.week ? " over" : ""] : c.up ? ["Up " + moneyTight(c.up), " over"] : c.fresh ? ["New", ""] : null;
  return (
    <div className="reprow">
      <button type="button" className="row" aria-expanded={open} onClick={toggle}>
        <IconChip kind={habit ? "spend" : c.group === "bill" ? "bill" : "need"} icon={habit ? catIcon(c.key) : c.group === "bill" ? "bill" : "loop"} />
        <span>
          <span className="row-t">{c.name}</span>
          <span className="row-s">{habit ? plural(c.times, "visit") + " in 30 days" : (c.next ? (c.next === TODAY ? "Today" : shortDay(c.next)) + " · " : "") + fmt0(year) + " a year"}</span>
          {tag && <span className={"tag" + tag[1]}>{tag[0]}</span>}
        </span>
        <span className="row-a">
          {(c.about ? "~" : "") + money(c.cents)}
          {c.every === "year" && <small> yearly</small>}
        </span>
      </button>
      {open && (
        <div className="repmore swap">
          {c.charges && !habit && <ChargeBars charges={c.charges} />}
          <p className="dim">
            {c.typed
              ? "You added this bill."
              : habit
                ? "That is about " + moneyTight(c.each) + " each time."
                : c.up
                  ? "It went from " + money(c.was) + " to " + money(c.cents) + "."
                : c.about
                  ? "The amount changes so this is your recent average."
                  : c.group === "sub" && c.easy && !going
                    ? "Do you still use it?"
                    : going
                      ? "We'll tell you if it charges again."
                      : "It charges about the same each time."}
          </p>
          <div className="btn-row">
            {c.typed ? (
              <button className="act soft" onClick={goBills}>Edit bills</button>
            ) : (
              <button className="act soft" onClick={() => act.see(c)}>See the charges</button>
            )}
            {c.group === "sub" &&
              (going ? (
                <button className="act soft" onClick={() => act.keep(c.id)}>I'm keeping it</button>
              ) : (
                <button className="act soft" onClick={() => act.cancel(c)}>I'm cancelling it</button>
              ))}
            {cap && <button className="act soft" onClick={() => act.uncap(c.place)}>Remove the cap</button>}
            {!c.typed && <button className="act soft" onClick={() => act.drop(c)}>{habit ? "Hide this" : "Not recurring"}</button>}
          </div>
        </div>
      )}
    </div>
  );
}
function Repeats(p) {
  const { now: n, src, settings, setSetting, setTab } = p;
  const act = useRepeatActions(p);
  const [open, setOpen] = useState(null);
  const r = useMemo(() => I.repeating(src, n), [src, n]);
  const hidden = Object.keys(settings.repeatsOff || {}).length;
  const goBills = () => openSettings(setTab, "bills");
  const groups = [
    ["subs", "Subscriptions", "need", "Subs"],
    ["bills", "Bills", "bill"],
    ["habits", "Habits", "spend"],
  ].filter(([k]) => r[k].length);
  return (
    <div>
      <h1 className="screen-title">What repeats</h1>
      {groups.length ? (
        <section className="g rephero">
          <span className="dim">Repeats every month</span>
          <span className="big">{whole(r.monthly)}</span>
          <Split min={0.36} parts={groups.map(([k, l, kind, short]) => [short || l, r.sums[k], kind])} />
          <p className="dim">That is {whole(r.monthly * 12)} a year.</p>
        </section>
      ) : (
        <div className="g empty">
          <span className="e-ic">
            <Icon d="loop" />
          </span>
          Repeats show up after about two months of purchases.
        </div>
      )}
      {groups.map(([k, label]) => (
        <section key={k} aria-labelledby={"rp-" + k}>
          <div className="head">
            <h2 id={"rp-" + k}>{label}</h2>
            <span className="dim">{whole(r.sums[k])} a month</span>
          </div>
          <div className="g list">
            {r[k].map((c) => (
              <RepeatRow key={c.id} {...{ c, act, src, n, settings, goBills }} open={open === c.id} toggle={() => setOpen(open === c.id ? null : c.id)} />
            ))}
          </div>
        </section>
      ))}
      {hidden > 0 && (
        <p className="hint" style={{ textAlign: "center" }}>
          <button className="linklike" onClick={() => setSetting("repeatsOff", {})}>
            Show {plural(hidden, "hidden repeat")}
          </button>
        </p>
      )}
    </div>
  );
}
