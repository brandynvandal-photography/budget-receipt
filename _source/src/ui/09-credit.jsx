/* ---- Credit cards and advances on Home. The rules live in credit.js. ---- */
const cardList = (names) => (names.length > 2 ? names.length + " cards" : names.map((n) => I.cleanName(n) || n).join(" and "));
// The view behind the "You owe" button. Only money the app can act on is
// here: what is owed, what was added this pay cycle and the next payment.
function OweView({ n, see, q, off }) {
  const since = n.horizon === "pay" ? "payday" : "the start of this pay cycle";
  const list = n.cards.filter((c) => c.owed != null || n.cardParts[c.name]);
  const pay = n.due.filter((d) => d.card);
  return (
    <div>
      <h2>{n.owed != null ? "You owe " + wholeUp(n.owed) + " on " + cardList(n.cards.map((c) => c.name)) : "You put " + wholeUp(n.onCards) + " on cards since " + since}</h2>
      <p className="dim">
        {n.onCards >= 100
          ? n.owed != null
            ? "You added " + wholeUp(n.onCards) + " since " + since + " and we hold that back for you."
            : "We hold that back so you can pay it."
          : n.owed > 0
            ? "You added nothing since " + since + "."
            : "Your cards are paid off."}
      </p>
      {list.length > 1 && <Split parts={list.map((c) => [I.cleanName(c.name) || c.name, Math.ceil((c.owed != null ? c.owed : n.cardParts[c.name]) / 100) * 100, "spend"])} />}
      <DebtLine q={q} />
      {pay.map((d) => (
        <p key={d.skip}>
          We expect your {d.name} of {fmt0(d.cents)} {d.late ? "any day now" : soonDay(d.date)}.
        </p>
      ))}
      <div className="btn-row">
        <button className="act soft" onClick={see}>
          See card purchases
        </button>
        {!q && (
          <button className="act soft" onClick={off}>
            I'm not using credit
          </button>
        )}
      </div>
    </div>
  );
}
/* ---- "I'm not using credit": a switch, a day count and the debt going down.
   CR.quit works it all out from the card rows. ---- */
const lastRead = (settings) => (((settings.bankAnchor || {})._ts || 0) > 0 ? todayISO(new Date(settings.bankAnchor._ts)) : null);
function DebtLine({ q }) {
  if (!q || Math.abs(q.down) < 100) return null;
  const since = "since " + shortDay(q.since);
  if (q.start == null) return q.down > 0 ? <p>You paid {fmt0(q.down)} more than you charged {since}.</p> : null;
  return (
    <div className="debt">
      {q.down > 0 && (
        <div className="meter" aria-hidden="true">
          <i style={{ width: Math.min(100, Math.round((q.down / Math.max(1, q.start)) * 100)) + "%" }} />
        </div>
      )}
      <p>{q.owed === 0 ? "You paid off all " + fmt0(q.start) + " " + since + "." : "Your debt is " + (q.down > 0 ? "down " : "up ") + fmt0(Math.abs(q.down)) + " " + since + "."}</p>
    </div>
  );
}
const payLine = (pay) =>
  "You can pay " + fmt0(pay.cents) + (pay.planned > 0 ? " more" : "") + (pay.card ? " on " + (I.cleanName(pay.card) || pay.card) : " toward your cards");
function QuitView({ q, pay, see }) {
  const name = q.last && (I.cleanName(q.last.merchant) || "a store");
  return (
    <div>
      <h2>{q.days ? plural(q.days, "day") + " without a card purchase" : "Your count starts again today"}</h2>
      <p className="dim">{q.last ? "The last one was " + fmt0(q.last.amount) + " at " + name + " on " + shortDay(q.last.date) + "." : "We haven't seen a card purchase."}</p>
      {q.old && <p>Your bank last synced on {shortDay(q.read)} so newer purchases may be missing.</p>}
      <DebtLine q={q} />
      {pay && <p>{payLine(pay)} and still cover bills and basics.</p>}
      {q.last && (
        <button className="act soft" onClick={see}>
          See card purchases
        </button>
      )}
    </div>
  );
}
function CardUsed({ q, n, see, done }) {
  const list = q.fresh,
    t = list[0],
    one = list.length === 1,
    again = n.series.some((s) => s.charges.some((c) => list.some((x) => x.id === c.id)));
  const total = list.reduce((s, x) => s + x.amount, 0);
  return (
    <WatchCard
      label="New card purchase"
      kind="spend"
      icon="cart"
      title={one ? (I.cleanName(t.merchant) || "A store") + " charged " + fmt0(t.amount) + " to " + (I.cleanName(t.card) || t.card) : list.length + " new card purchases add up to " + fmt0(total)}
      buttons={
        <>
          <GotIt main onClick={done} />
          <button className="act soft" onClick={see}>
            {one ? "See it" : "See them"}
          </button>
        </>
      }
    >
      <p className="dim">
        {again
          ? (one ? "It repeats" : "Some of these repeat") + " so switch " + (one ? "it" : "them") + " to your debit card."
          : q.ran > 1
            ? "You went " + q.ran + " days before " + (one ? "it" : "these") + " and you can do it again."
            : "We took " + (one ? "it" : "them") + " out of Free to spend."}
      </p>
    </WatchCard>
  );
}
function QuitMark({ q, done }) {
  return (
    <WatchCard label="Days without credit" kind="stash" icon="star" title={plural(q.days, "day") + " without a card purchase"} buttons={<GotIt main onClick={done} />}>
      {q.down >= 100 ? <DebtLine q={q} /> : <p className="dim">Keep it going.</p>}
    </WatchCard>
  );
}
function PayCard({ pay, done }) {
  return (
    <WatchCard label="A card payment that fits" kind="stash" icon="down" title={payLine(pay)} buttons={<GotIt main onClick={done} />}>
      <p className="dim">
        {pay.all ? "That pays off what you owe." : "Your bills and basics are still covered."}
        {!pay.card && !pay.all && " Pick the card with the highest interest."}
      </p>
    </WatchCard>
  );
}
function CreditPage({ p }) {
  const { settings, setSetting, say, now: n, src } = p;
  const set = settings.noCredit,
    q = CR.quit(src, set, lastRead(settings)),
    pay = q && CR.canPay(src, n);
  const flip = () => {
    setSetting("noCredit", set ? null : { on: TODAY, seen: {} });
    say(set ? "Your day count is off." : "We'll tell you when a card is used.", () => setSetting("noCredit", set || null));
  };
  return (
    <section className="card setpage">
      <button type="button" role="switch" aria-checked={!!set} className="switchrow" onClick={flip}>
        <span>I'm not using credit</span>
        <i aria-hidden="true" />
      </button>
      {!set && <p className="hint">We'll tell you about new card purchases and count the days without one.</p>}
      {set && !q && (
        <>
          <p>We don't see a credit card yet.</p>
          <p className="hint">Connect your card so we can spot new purchases.</p>
          <button className="act soft" onClick={p.openBanks}>
            Connected banks
          </button>
        </>
      )}
      {q && <QuitView q={q} pay={pay} see={() => p.find(onCardQuery(n.cards), n.period)} />}
      {set && <p className="hint">Pay at least the minimum on every card. Secured cards and pay advances don't change your count.</p>}
    </section>
  );
}
const onCardQuery = (cards) => ({ name: "on card" + (cards.length === 1 ? " " + cards[0].name : "") });
// Before .63 a card without "credit" in its name was read as a bank account.
function CardAsk({ name, setRole, no, say }) {
  const nice = I.cleanName(name) || name;
  return (
    <WatchCard
      label="Check this account"
      kind="spend"
      icon="bill"
      title={"Is " + nice + " a credit card?"}
      buttons={
        <>
          <button
            className="act"
            onClick={() => {
              setRole(name, "credit");
              say(nice + " counts as a credit card now.");
            }}
          >
            It's a credit card
          </button>
          <button className="act soft" onClick={no}>
            It's a bank account
          </button>
        </>
      }
    >
      <p className="dim">It counts as money in the bank right now.</p>
    </WatchCard>
  );
}
function CardsNew({ names, done }) {
  return (
    <WatchCard label="How card purchases count" kind="spend" icon="cart" title="Your card purchases count now" buttons={<GotIt main onClick={done} />}>
      <p className="dim">What you buy on {cardList(names)} comes out of Free to spend and the payment is not counted again.</p>
    </WatchCard>
  );
}
function AdvanceCard({ a, left, act }) {
  return (
    <WatchCard
      label="Your next check"
      kind="spend"
      icon="down"
      title={"Your next check will be about " + fmt0(a.cents) + " smaller"}
      buttons={<GotIt main onClick={() => act.seen("adv:" + a.name + a.date)} />}
    >
      <p className="dim">{left > 0 ? "Your " + a.name + " advance comes out first and leaves about " + fmt0(left) + "." : "Your " + a.name + " advance comes out of it first."}</p>
    </WatchCard>
  );
}
