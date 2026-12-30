/* ---- Credit cards and advances on Home. The rules live in credit.js. ---- */
const cardList = (names) => (names.length > 2 ? names.length + " cards" : names.map((n) => I.cleanName(n) || n).join(" and "));
// The view behind the "You owe" button. Only money the app can act on is
// here: what is owed, what was added this pay cycle and the next payment.
function OweView({ n, see }) {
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
      {pay.map((d) => (
        <p key={d.skip}>
          We expect your {d.name} of {fmt0(d.cents)} {d.late ? "any day now" : soonDay(d.date)}.
        </p>
      ))}
      <button className="act soft" onClick={see}>
        See card purchases
      </button>
    </div>
  );
}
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
