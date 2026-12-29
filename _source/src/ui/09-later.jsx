/* ---- For later: 401(k), IRA and pension money (rules in later.js). It has its
   own card and page and stays out of every other number. The balance comes from
   the bank. One pay stub, as a photo or a PDF, fills in the rest. It is read on the
   phone and never kept. ---- */
const SL = window.StashLater;
// How many checks landed after `from`.
function paydaysSince(settings) {
  return (from, to) => {
    let n = 0;
    for (let d = C.payNext(settings.paycheck || {}, I.addDays(from, 1)); d && d <= to && n < 400; d = C.payNext(settings.paycheck, I.addDays(d, 1))) n++;
    return n;
  };
}
// Money sent to a place they called retirement, less what came back.
const laterSent = (src) => (after) => {
  const sum = (list) => (list || []).reduce((s, t) => (t.later && t.date > after ? s + t.amount : s), 0);
  return sum(src && src.txns) - sum(src && src.income);
};
const laterView = (settings, src) => SL.view({ today: TODAY, settings, paydays: paydaysSince(settings), days: I.dayDiff, sent: laterSent(src) });
const pctText = (n) => String(Math.round(n * 10) / 10) + "%";
function useLaterActions({ settings, setSetting, say, setTab }) {
  const was = settings.later || {};
  return {
    put: (patch, msg) => {
      setSetting("later", { ...was, ...patch });
      if (msg) say(msg, () => setSetting("later", was));
    },
    open: () => {
      try {
        localStorage.setItem("stash.open", "later");
      } catch (e) {}
      setTab("settings");
    },
  };
}
// Home: this money moved out of Set aside.
function LaterMoved({ cents, act }) {
  return (
    <WatchCard
      label="Money for later"
      kind="need"
      icon="grow"
      title={"Your " + fmt0(cents) + " for later has its own spot"}
      buttons={
        <>
          <button className="act" onClick={() => { act.put({ seen: 1 }); act.open(); }}>
            See it
          </button>
          <GotIt onClick={() => act.put({ seen: 1 })} />
        </>
      }
    >
      <p className="dim">It stays out of Set aside because it's hard to use right now.</p>
    </WatchCard>
  );
}
const matchLines = (v) => [
  v.pct > 0 ? "You put in " + pctText(v.pct) + " and your job matches up to " + pctText(v.match.upTo) + "." : "Your job matches up to " + pctText(v.match.upTo) + " of your pay.",
  ...(v.match.safe ? ["The usual safe harbor match is all of the first 3% and half of the next 2%."] : []),
  "Going to " + pctText(v.match.upTo) + " takes about " + fmt0(v.match.cost) + " from your check.",
];
function MatchTip({ v, act, hide }) {
  return (
    <WatchCard
      label="Your job's match"
      kind="stash"
      icon="grow"
      title={"Your job could add up to " + fmt0(v.match.adds) + " more a check"}
      buttons={
        <>
          <button className="act" onClick={act.open}>
            See how
          </button>
          <button className="act soft" onClick={hide}>
            Hide tip
          </button>
        </>
      }
    >
      <p className="dim">{matchLines(v).join(" ")}</p>
    </WatchCard>
  );
}
// The Stash tab's front page.
function LaterCard({ v, onClick }) {
  const m = v.match || {};
  const line =
    m.state === "gap" ? "Your job could add up to " + fmt0(m.adds) + " more a check."
    : m.state === "full" ? "You get the full match from your job."
    : v.stale ? "Add a new pay stub to update this."
    : v.gross ? "You put in " + pctText(v.pct) + " of your pay."
    : "Add a pay stub to check your match.";
  return (
    <button type="button" className="g latercard" onClick={onClick} aria-label="Money for later">
      <IconChip kind="need" icon="grow" />
      <span>
        <span className="dim">For later</span>
        <strong>{v.bal ? (v.bal.est ? "About " : "") + fmt0(v.bal.cents) : fmt0(v.mine + v.job) + " a check"}</strong>
        <span className="dim">{line}</span>
      </span>
      <span className="navrow-chev" aria-hidden="true">
        ›
      </span>
    </button>
  );
}
const Pick = ({ options, onPick }) => (
  <div className="btn-row picks">
    {options.map(([label, val]) => (
      <button key={label} className="act soft" onClick={() => onPick(val)}>
        {label}
      </button>
    ))}
  </div>
);
function LaterPage({ p }) {
  const { settings, rev } = p;
  const act = useLaterActions(p),
    v = laterView(settings, p.src),
    L = settings.later || {},
    m = v.match || {};
  const [scan, setScan] = useState(null); // { busy, pct } | { error } | { form }
  const accounts = [];
  (settings.bankLinks || []).forEach((l) => (l.accounts || []).forEach((a) => a && a.name && (p.sfMap || {})[a.name] === "save" && !accounts.includes(a.name) && accounts.push(a.name)));
  const live = (settings.laterAnchor || {}).names || [];
  const read = async (file) => {
    if (!file) return;
    setScan({ busy: true, pct: 0 });
    try {
      const pct = (n) => setScan({ busy: true, pct: n }),
        stub = (text) => SL.readStub(text, TODAY);
      const got = /pdf$/i.test(file.type || file.name) ? await readPdf(file, pct, 2400, stub) : stub(await readPhoto(file, pct, 2400));
      setScan(got ? { form: got, read: true } : { error: "We couldn't find pay on that one. Try another file or type it in." });
    } catch (e) {
      setScan({
        error:
          e.message === "password" ? "That PDF has a password. Add a screenshot of it instead."
          : e.message === "image" ? "We couldn't open that file. Try a photo or a PDF."
          : "The first one needs internet to download the reader.",
      });
    }
  };
  const form = scan && scan.form;
  const field = (key, label, sub) => (
    <div className="field" key={key}>
      <label>
        {label}
        {sub && <span className="f-sub">{sub}</span>}
      </label>
      <MoneyInput aria-label={label} defaultValue={centsToField(form[key])} onChange={(e) => (form[key] = C.parseDollars(e.target.value) || 0)} />
    </div>
  );
  const scanBtn = (cls, text) => (
    <label className={cls + " filebtn"}>
      <input type="file" accept="image/*,application/pdf,.pdf" onChange={(e) => { read(e.target.files[0]); e.target.value = ""; }} />
      {text}
    </label>
  );
  const scanCard = (
    <section className="card setpage">
      {form ? (
        <>
          <h2 className="later-h">{scan.read ? "Does this look right?" : "Copy these from your pay stub"}</h2>
          <p className="dim">{scan.read && !form.found ? "We didn't see a 401(k) line so check that one." : "Use the amounts for one check."}</p>
          {field("gross", "Pay before tax", "It is often called gross pay.")}
          {field("mine", "You put in")}
          {field("job", "Your job put in", "Leave it at 0 if your stub doesn't show it.")}
          <div className="btn-row">
            <button
              className="act"
              disabled={!form}
              onClick={() => {
                if (!(form.gross > 0)) return setScan({ ...scan, need: 1 });
                act.put({ gross: form.gross, mine: Math.min(form.mine, form.gross), job: form.job, pay: (settings.paycheck || {}).amount || 0, on: form.on || TODAY, seen: 1 }, "Saved.");
                setScan(null);
              }}
            >
              Save
            </button>
            <button className="act soft" onClick={() => setScan(null)}>
              Cancel
            </button>
          </div>
          {scan.need && <p className="fine">Add your pay before tax first.</p>}
        </>
      ) : (
        <>
          <h2 className="later-h">{v.stale ? "Time for a new pay stub" : v.gross ? "Keep it current" : "Check for free money from your job"}</h2>
          <p className="dim">{v.gross ? (v.stale ? "Your numbers may be out of date." : "Add a new pay stub if you change what you put in.") : "A photo or PDF of your pay stub fills this in."} It is read on this device and isn't kept.</p>
          {scan && scan.error && <p className="fine" role="alert">{scan.error}</p>}
          {scan && scan.busy ? (
            <p className="fine" role="status">Reading your pay stub{scan.pct ? " " + scan.pct + "%" : ""}…</p>
          ) : (
            <div className="btn-row">
              {scanBtn(v.gross && !v.stale ? "act soft" : "act", "Add a pay stub")}
              <button className="act soft" onClick={() => setScan({ form: { gross: L.gross || 0, mine: L.mine || 0, job: L.job || 0, found: true } })}>
                Type it in
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
  return (
    <div>
      {(v.bal || v.gross) && (
        <section className="card setpage">
          {v.bal && (
            <div className="laterbal">
              <span className="dim">For later</span>
              <strong>{(v.bal.est ? "About " : "") + fmt0(v.bal.cents)}</strong>
              <p className="dim">{v.bal.live ? "Your bank keeps this current." : v.bal.est ? "Each check adds to the balance you typed." : "You typed this balance."} It stays out of every other number.</p>
            </div>
          )}
          {v.gross > 0 && (
            <>
              <h2 className="later-h">Each check</h2>
              {v.mine + v.job > 0 ? <Split parts={[["You", v.mine, "need"], ["Your job", v.job, "stash"]].filter((x) => x[1] > 0)} /> : <p className="dim">Nothing goes in yet.</p>}
              {v.mine > 0 && <p className="dim">You put in {pctText(v.pct)} of your pay before tax.</p>}
              {v.moved && <p className="dim">We updated this when your pay changed.</p>}
            </>
          )}
        </section>
      )}
      {(form || v.stale || !v.gross) && scanCard}
      {v.gross > 0 && !form && (
        <section className="card setpage" aria-label="Your job's match">
          {m.state === "ask-rate" && (
            <>
              <h2 className="later-h">Does your job add money too?</h2>
              <p className="dim">This is called a match.</p>
              <Pick options={[["Same as I put in", 1], ["Half as much", 0.5], ["No", 0], ["Not sure", null]]} onPick={(x) => act.put(x == null ? { upTo: -1 } : { rate: x })} />
            </>
          )}
          {m.state === "ask-top" && (
            <>
              <h2 className="later-h">What is the most your job matches?</h2>
              <p className="dim">It's a percent of your pay and your plan's website shows it. Pick safe harbor if your plan uses those words.</p>
              <Pick options={[2, 3, 4, 5, 6, 8, 10].map((x) => [x + "%", x]).concat([["Safe harbor", "safe"], ["Not sure", -1]])} onPick={(x) => act.put(x === "safe" ? { upTo: 5, safe: 1 } : { upTo: x, safe: 0 })} />
            </>
          )}
          {m.state === "unsure" && (
            <>
              <h2 className="later-h">Ask your job one question</h2>
              <p className="dim">“How much of my pay do you match?”</p>
              <Pick options={[["I know it now", null]]} onPick={() => act.put({ upTo: null, rate: null })} />
            </>
          )}
          {m.state === "gap" && (
            <>
              <h2 className="later-h">Your job could add up to {fmt0(m.adds)} more a check</h2>
              {matchLines(v).map((t) => (
                <p className="dim" key={t}>{t}</p>
              ))}
              {m.year > 0 && <p className="dim">That is up to {fmt0(m.year)} a year you aren't getting now.</p>}
              <p className="dim">You can change it on your plan's website.</p>
            </>
          )}
          {m.state === "full" && (
            <>
              <h2 className="later-h">You get the full match</h2>
              <p className="dim">{v.job > 0 ? "Your job adds " + fmt0(v.job) + " each check." : "You put in enough to get all of it."}</p>
            </>
          )}
          {m.state === "none" && (
            <>
              <h2 className="later-h">Your job doesn't match</h2>
              <p className="dim">What you put in is still yours for later.</p>
            </>
          )}
          {/^(gap|full|none)$/.test(m.state) && <Pick options={[["Change my answer", null]]} onPick={() => act.put({ upTo: null, rate: null, safe: 0 })} />}
        </section>
      )}
      {v.gross > 0 && !form && v.checks > 0 && !(L.status && !v.savers) && (
        <section className="card setpage" aria-label="Saver's Match">
          {!L.status ? (
            <>
              <h2 className="later-h">The government may add money too</h2>
              <p className="dim">The Saver's Match starts in 2027. How do you file taxes?</p>
              <Pick options={[["On my own", "single"], ["Married together", "couple"], ["Head of household", "head"]]} onPick={(x) => act.put({ status: x })} />
            </>
          ) : (
            <>
              <h2 className="later-h">{v.savers.now >= 500 ? "The government may add about " + fmt0(v.savers.now) + " a year" : "The government may add money too"}</h2>
              {v.savers.now < v.savers.most && <p className="dim">Putting in $2,000 a year could get you {fmt0(v.savers.most)}.</p>}
              {L.status === "couple" && <p className="dim">This counts only your pay so a partner's pay can lower it.</p>}
              <p className="dim">You claim it on your 2027 tax return. Students and dependents can't get it.</p>
              <div className="btn-row picks">
                <a className="act soft" href="https://www.irs.gov/newsroom/planning-to-save-for-retirement-in-2027-what-to-know-about-the-savers-match" target="_blank" rel="noopener noreferrer">
                  Read the rules
                </a>
                <button className="act soft" onClick={() => act.put({ status: null })}>
                  Change how I file
                </button>
              </div>
            </>
          )}
        </section>
      )}
      {!form && !v.stale && v.gross > 0 && scanCard}
      {(!v.bal || !v.bal.live || accounts.length > 0) && (
        <section className="card setpage">
          {accounts.map((name) => (
            <div className="field" key={name}>
              <label>
                {name}
                <span className="f-sub">What kind of account is this?</span>
              </label>
              <select className="statepick" aria-label={name} value={live.includes(name) ? "later" : "now"} onChange={(e) => act.put({ accts: { ...(L.accts || {}), [name]: e.target.value === "later" ? 2 : 0 } })}>
                <option value="later">Retirement</option>
                <option value="now">Savings</option>
              </select>
            </div>
          ))}
          {!(v.bal && v.bal.live) && (
            <div className="field">
              <label>
                Retirement balance<span className="f-sub">Add up your 401(k) and IRA. Each check adds to it.</span>
              </label>
              <MoneyInput
                key={"lb" + rev}
                aria-label="Retirement balance"
                defaultValue={centsToField(v.bal ? v.bal.cents : 0)}
                onBlur={(e) => {
                  const c = C.parseDollars(e.target.value) || 0;
                  if (c !== (v.bal ? v.bal.cents : 0)) act.put({ bal: c > 0 ? { cents: c, at: TODAY } : null, seen: 1 });
                }}
              />
            </div>
          )}
        </section>
      )}
      {(v.bal || v.gross) && (
        <details className="card setpage hint-more needit">
          <summary>What if I need it?</summary>
          <p className="dim">Taking out $1,000 could leave you about {fmt0(SL.early(100000, v.rate == null ? 0.12 : v.rate))}.</p>
          <p className="dim">That is after a 10% early tax{v.rate === 0 ? "" : " and about " + Math.round((v.rate == null ? 0.12 : v.rate) * 100) + "% income tax"}. State tax can take more.</p>
          <p className="dim">Most people pay the early tax before age 59½.</p>
          <p className="dim">Some plans allow one $1,000 emergency withdrawal a year without it.</p>
          <p className="dim">Some plans also lend you up to half of what is yours. You usually pay it back within five years.</p>
          <p className="dim">Ask your plan first because each one is different.</p>
        </details>
      )}
      {L.status && v.gross > 0 && v.checks > 0 && !v.savers && !form && (
        <p className="fine">
          Your pay is above the limit for the Saver's Match.{" "}
          <button className="linklike" onClick={() => act.put({ status: null })}>
            Change how I file
          </button>
        </p>
      )}
      <p className="fine">These are estimates and not financial advice.</p>
    </div>
  );
}
