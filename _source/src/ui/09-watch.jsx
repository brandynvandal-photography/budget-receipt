/* ---- Heads up: what watch.js noticed, one card at a time on Home. "Got it"
   hides a card through settings.tipsOff with a date, so nothing piles up. ---- */
const W = window.makeStashWatch(I, C);
function useWatchActions({ settings, setSetting, say }) {
  const off = settings.tipsOff || {};
  const refunds = settings.refunds || {};
  const put = (next, msg) => {
    setSetting("refunds", next);
    if (msg) say(msg, () => setSetting("refunds", refunds));
  };
  return {
    seen: (id) => {
      const keep = {}; // notes from long ago have nothing left to hide
      Object.keys(off).forEach((k) => off[k] >= TODAY && (keep[k] = off[k]));
      setSetting("tipsOff", { ...keep, [id]: I.addDays(TODAY, 60) });
    },
    isNew: (id) => !((off[id] || "") > TODAY),
    watchRefund: (t) => {
      const name = I.cleanName(t.merchant) || "this store";
      put(
        { ...refunds, [t.id]: { name, place: I.placeKey(t.merchant), cents: t.amount, at: t.date, on: TODAY, ask: I.addDays(TODAY, 14) } },
        "We'll tell you when " + name + " pays you back.",
      );
    },
    dropRefund: (id, quiet) => put(without(refunds, id), quiet ? null : "We stopped watching for that refund."),
    waitRefund: (id) => put({ ...refunds, [id]: { ...refunds[id], ask: I.addDays(TODAY, 7) } }, "We'll keep watching."),
  };
}
function WatchCard({ label, kind, icon, title, children, buttons }) {
  return (
    <section className="g tip swap" aria-label={label}>
      <IconChip kind={kind} icon={icon} />
      <div>
        <h2>{title}</h2>
        {children}
      </div>
      <div className="btn-row">{buttons}</div>
    </section>
  );
}
const GotIt = ({ onClick, main }) => (
  <button className={main ? "act" : "act soft"} onClick={onClick}>
    Got it
  </button>
);
// A day by name when it is close and by date when it is not.
const soonDay = (iso) => (iso === TODAY ? "today" : I.dayDiff(TODAY, iso) === 1 ? "tomorrow" : "on " + (I.dayDiff(TODAY, iso) < 7 ? weekday(iso, true) : shortDay(iso)));
function LowCard({ low: w, act, see }) {
  const under = w.broke || !w.floor ? "short" : "under your floor";
  return (
    <WatchCard
      label="Low balance warning"
      kind="spend"
      icon="shield"
      title={w.name ? w.name + " " + soonDay(w.date) + " could leave you " + wholeUp(w.short) + " " + under : "You could be " + wholeUp(w.short) + " " + under + " " + soonDay(w.date)}
      buttons={
        <>
          {see && (
            <button className="act" onClick={see}>
              See what's coming
            </button>
          )}
          <GotIt main={!see} onClick={() => act.seen(w.id)} />
        </>
      }
    >
      <p className="dim">
        {w.perDay ? "Keeping to " + fmt0(w.perDay) + " a day until then avoids it." : w.name ? "Ask for a later due date or move money over before then." : "Moving some money over before then avoids it."}
      </p>
    </WatchCard>
  );
}
// The check that just landed, already split up.
function PaydayCard({ check, n, stash, act, planAct, stashIt, settings }) {
  const parts = [["Bills", n.held, "bill"], ["Basics", n.basics, "need"], ["Stash", stash, "stash"], ["Free", n.free - stash, "spend"]].filter((x) => x[1] >= 100);
  const id = "paid:" + check.date;
  const go = () => {
    settings.savePlan ? planAct.stash(stash) : stashIt(stash);
    act.seen(id);
  };
  return (
    <WatchCard
      label="Your payday plan"
      kind="stash"
      icon="down"
      title={"Your " + fmt0(check.cents) + " check is in"}
      buttons={
        <>
          {stash > 0 && (
            <button className="act" onClick={go}>
              Stash {fmt0(stash)}
            </button>
          )}
          <GotIt main={!(stash > 0)} onClick={() => act.seen(id)} />
        </>
      }
    >
      <p className="dim">Here is your money until {shortDay(n.payEnd)}.</p>
      <Split parts={parts} />
    </WatchCard>
  );
}
function LateBill({ d, act, notDue }) {
  return (
    <WatchCard
      label="A bill is late"
      kind="bill"
      icon="bill"
      title={d.name + " hasn't come out yet"}
      buttons={
        <>
          <button className="act" onClick={() => notDue(d)}>
            It's not due
          </button>
          <GotIt onClick={() => act.seen("late:" + d.skip)} />
        </>
      }
    >
      <p className="dim">
        We expected it around {shortDay(d.was)} and {money(d.cents)} is still held.
      </p>
    </WatchCard>
  );
}
function HighBill({ b, act, find }) {
  return (
    <WatchCard
      label="A bill is higher than usual"
      kind="bill"
      icon="bill"
      title={b.name + " is " + fmt0(b.more) + " higher this time"}
      buttons={
        <>
          <button className="act" onClick={() => find({ key: b.key, name: b.q }, { start: b.first, end: I.addDays(TODAY, 1) })}>
            See the charges
          </button>
          <GotIt onClick={() => act.seen(b.id)} />
        </>
      }
    >
      <p className="dim">
        It was {money(b.cents)} and is usually about {fmt0(b.usual)}.
      </p>
    </WatchCard>
  );
}
function RefundCard({ r, act }) {
  if (r.got)
    return (
      <WatchCard label="Refund landed" kind="stash" icon="star" title={"Your " + r.name + " refund landed"} buttons={<GotIt main onClick={() => act.dropRefund(r.id, true)} />}>
        <p className="dim">
          {r.got.cents < r.cents * 0.95 ? money(r.got.cents) + " of " + money(r.cents) + " came back on " : money(r.got.cents) + " came back on "}
          {shortDay(r.got.date)}.
        </p>
      </WatchCard>
    );
  return (
    <WatchCard
      label="Refund still missing"
      kind="spend"
      icon="bag"
      title={r.name + " hasn't refunded you yet"}
      buttons={
        <>
          <button className="act" onClick={() => act.waitRefund(r.id)}>
            Keep watching
          </button>
          <button className="act soft" onClick={() => act.dropRefund(r.id)}>
            Stop
          </button>
        </>
      }
    >
      <p className="dim">
        You have waited {plural(r.days, "day")} for {money(r.cents)}.
      </p>
    </WatchCard>
  );
}
// Last week as seven small columns with one thing to do about it.
function RecapCard({ r, act, safe, stashIt, openMap }) {
  const max = Math.max(1, ...r.days),
    keep = Math.floor(Math.min(-r.diff, safe) / 500) * 500;
  return (
    <WatchCard
      label="Your week"
      kind={r.diff > 1000 ? "spend" : "stash"}
      icon="star"
      title={"You spent " + fmt0(r.cents) + " last week"}
      buttons={
        <>
          {keep >= 500 ? (
            <button className="act" onClick={() => { stashIt(keep); act.seen(r.id); }}>
              Stash {fmt0(keep)}
            </button>
          ) : (
            <button className="act" onClick={openMap}>
              See where it went
            </button>
          )}
          <GotIt onClick={() => act.seen(r.id)} />
        </>
      }
    >
      <p className="dim">
        {Math.abs(r.diff) <= 1000
          ? "That is about your usual week."
          : "That is " + fmt0(Math.abs(r.diff)) + (r.diff < 0 ? " less than usual." : " more than usual" + (r.moved && r.moved.more >= 500 ? " and " + r.moved.name + " grew the most." : "."))}
      </p>
      <div className="week" role="img" aria-label={"Spending by day was " + r.days.map((c) => fmt0(Math.max(0, c))).join(" then ")}>
        {r.days.map((c, i) => (
          <span key={i}>
            <i style={{ height: 4 + 40 * Math.max(0, c / max) }} />
            {"MTWTFSS"[i]}
          </span>
        ))}
      </div>
    </WatchCard>
  );
}
