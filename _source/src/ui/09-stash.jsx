/* ---- What Set aside is made of. The total is what is there now: the bank's
   balance, else the amount the person gave, else a count of the entries. The
   rules live in PL.saved ---- */
function StashParts({ p }) {
  const { settings, savedTotal, invested, setSetting, say, rev } = p;
  const a = settings.savingsAnchor,
    said = !a && settings.savedNow,
    act = useLaterActions(p),
    later = settings.laterAnchor || {},
    over = (settings.later || {}).accts;
  const rows = [];
  if (a) {
    (a.list && a.list.length ? a.list : [["Your savings account", a.cents]]).forEach((x) => rows.push([x[0], "In the bank on " + shortDay(a.asOf), x[1]]));
    if (savedTotal !== a.cents) rows.push(["Not in that balance", "Other places and new entries", savedTotal - a.cents]);
  } else if (said) {
    rows.push(["You said", "On " + shortDay(said.asOf), said.cents]);
    if (savedTotal !== said.cents) rows.push(["Since then", "From your transfers", savedTotal - said.cents]);
  } else if (savedTotal > 0) {
    const ids = new Set((p.categories || []).filter((c) => c.class === "SAVING").map((c) => c.id));
    const start = settings.savedStart || 0,
      went = p.src.txns.reduce((s, t) => (!t.isTransfer && !t.old && ids.has(t.categoryId) && t.amount > 0 ? s + t.amount : s), 0);
    if (start) rows.push(["You started with", "", start]);
    rows.push(["Went in", "Counted from your transfers", went]);
    if (savedTotal !== start + went) rows.push(["Came back out", "", savedTotal - start - went]);
  }
  const line = ([name, sub, cents], i) => (
    <div className="field" key={name + i}>
      <label>
        {name}
        {sub && <span className="f-sub">{sub}</span>}
      </label>
      <b className="num">{cents < 0 ? "\u2212" + money(-cents) : money(cents)}</b>
    </div>
  );
  return (
    <section className="card setpage" aria-label="What is in Set aside">
      <h2 className="later-h">Set aside is {fmt0(savedTotal)} now</h2>
      {rows.map(line)}
      {(later.names || []).map((n) => (
        <div className="field" key={"l" + n}>
          <label>
            {n}
            <span className="f-sub">Left out because it's for later.</span>
          </label>
          {SL.isLater(n) ? (
            <span className="dim num">{fmt0(((later.list || []).find((x) => x[0] === n) || [0, 0])[1])}</span>
          ) : (
          <button className="btn quiet" onClick={() => act.put({ accts: { ...(over || {}), [n]: 0 } }, n + " counts in Set aside now.")} aria-label={"Count " + n + " in Set aside"}>
            Count it
          </button>
          )}
        </div>
      ))}
      {!a && (
        <div className="field">
          <label>
            In savings now<span className="f-sub">Type what is there today and we count from here.</span>
          </label>
          <MoneyInput
            key={"sn" + rev + savedTotal}
            aria-label="In savings now"
            defaultValue={centsToField(savedTotal)}
            onBlur={(e) => {
              const c = C.parseDollars(e.target.value);
              if (c == null || c < 0 || c === savedTotal) return;
              const was = settings.savedNow;
              setSetting("savedNow", { cents: c, inv: Math.min(invested || 0, c), asOf: TODAY, _ts: Date.now() });
              say("Set aside is " + fmt0(c) + " now.", () => setSetting("savedNow", was));
            }}
          />
        </div>
      )}
    </section>
  );
}
// An account filed under later that doesn't look like retirement money.
function LaterDoubt({ p }) {
  const { settings } = p,
    act = useLaterActions(p),
    later = settings.laterAnchor || {},
    over = (settings.later || {}).accts;
  const name = SL.doubt(later.names, over)[0];
  if (!name) return null;
  const cents = ((later.list || []).find((x) => x[0] === name) || [0, 0])[1];
  const put = (v, msg) => act.put({ accts: { ...over, [name]: v } }, msg);
  return (
    <WatchCard
      label="Check this account"
      kind="need"
      icon="shield"
      title={"Is " + name + " savings or retirement?"}
      buttons={
        <>
          <button className="act" onClick={() => put(0, name + " counts in Set aside now.")}>
            It's savings
          </button>
          <button className="act soft" onClick={() => put(2, name + " stays under For later.")}>
            It's retirement
          </button>
        </>
      }
    >
      <p className="dim">{cents > 0 ? "Its " + fmt0(cents) + " is left out of Set aside right now." : "It is left out of Set aside right now."}</p>
    </WatchCard>
  );
}
