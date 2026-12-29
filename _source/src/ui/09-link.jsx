/* ---- Link a device: "Show a code" on the device to keep and "Enter a code"
   on the other. The code logic and what joining does to the data live in
   link.js. Both sheets are real sheets, so device sync holds incoming changes
   while they are open. ---- */
const LINK_DROP = "stash.link.drop"; // { bearer, exp } of a package we left on the relay
// Remove a package nobody picked up. Runs with every device sync.
function sweepLinkDrop(now) {
  try {
    const d = JSON.parse(localStorage.getItem(LINK_DROP) || "null");
    if (!d || (!now && Date.now() < d.exp)) return;
    window.BankProviderRelay.dropClear(d.bearer).then(
      () => {
        const c = JSON.parse(localStorage.getItem(LINK_DROP) || "null");
        if (c && c.bearer === d.bearer) localStorage.removeItem(LINK_DROP);
      },
      () => {},
    );
  } catch (e) {}
}
function linkErrorText(e) {
  const code = String((e && e.message) || e || "");
  if (code === "link_missing") return "We can't find that code so wait a moment or make a new one.";
  if (code === "link_expired") return "That code has expired so make a new one.";
  if (code === "link_unreadable") return "That code doesn't open so make a new one.";
  if (code === "link_same") return "These two devices are already linked.";
  if (code === "link_empty") return "The other device has nothing saved yet so open it and make a new code.";
  if (code === "link_newer") return "The other device has a newer version so update the app here first.";
  if (code === "link_nothing") return "There is nothing on this device to share yet.";
  if (/^(offline|relay_unreachable)$/.test(code)) return relayErrorText(code).replace("bank service can't be reached but your bank and login are fine", "sync service can't be reached");
  return relayErrorText(e, "That didn't work.").replace("The bank service", "The sync service");
}
const linkWait = (ms) => new Promise((r) => setTimeout(r, ms));

function ShowCode({ close, cloudSync, settings, setSetting }) {
  const [st, setSt] = useState({ step: "busy" });
  const [copied, setCopied] = useState(false);
  const make = async (live) => {
    setSt({ step: "busy" });
    setCopied(false);
    try {
      const P = window.BankProviderRelay;
      const keys = P.keys();
      // the backup of these keys inside the store is what the other device gets
      if ((settings.relayKeys || {}).userSecret !== keys.userSecret) setSetting("relayKeys", keys);
      await linkWait(60);
      await cloudSync();
      if (!(await P.snapGet()).text) throw new Error("link_nothing");
      sweepLinkDrop(true);
      const code = BL.newCode();
      const pkg = await BL.seal(code, keys, Date.now());
      await P.dropPut(pkg.bearer, pkg.blob);
      try {
        localStorage.setItem(LINK_DROP, JSON.stringify({ bearer: pkg.bearer, exp: pkg.exp }));
      } catch (e) {}
      if (live.on) setSt({ step: "code", code, bearer: pkg.bearer, exp: pkg.exp });
      else sweepLinkDrop(true);
    } catch (e) {
      if (live.on) setSt({ step: "error", msg: linkErrorText(e) });
    }
  };
  const live = useRef({ on: true });
  useEffect(() => {
    const l = (live.current = { on: true });
    make(l);
    return () => {
      l.on = false;
    };
  }, []);
  // The other device removes the package once it has joined.
  useEffect(() => {
    if (st.step !== "code") return;
    let seen = false;
    const look = () => {
      if (Date.now() > st.exp) {
        sweepLinkDrop(true);
        return setSt({ step: "error", msg: "That code has expired." });
      }
      if (document.visibilityState !== "visible") return;
      window.BankProviderRelay.dropGet(st.bearer).then(
        (blob) => {
          if (blob) seen = true; // the relay can lag, so "gone" only counts after "there"
          else if (seen) {
            try {
              localStorage.removeItem(LINK_DROP);
            } catch (e) {}
            if (!settings.linked) setSetting("linked", 1);
            buzz([8, 30, 8]);
            setSt({ step: "done" });
          }
        },
        () => {},
      );
    };
    look();
    const t = setInterval(look, 8e3);
    return () => clearInterval(t);
  }, [st.step, st.bearer]);
  const done = () => {
    if (st.step === "code") sweepLinkDrop(true);
    close();
  };
  const copy = () => {
    const ok = () => {
      buzz(8);
      setCopied(true);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(BL.pretty(st.code)).then(ok, () => {});
  };
  return (
    <LinkSheet close={done}>
      <h3>{st.step === "done" ? "Your devices are linked" : "Link another device"}</h3>
      {st.step === "busy" && <p className="hint" role="status">Making your code…</p>}
      {st.step === "error" && <p className="hint err" role="alert">{st.msg}</p>}
      {st.step === "done" && <p className="hint">Both now share one copy of your data.</p>}
      {st.step === "code" && (
        <div>
          <p className="hint">The other device will take on the data from this one.</p>
          <ol className="linksteps">
            <li>Open In My Stash on the other device.</li>
            <li>
              Go to <b>Stash</b> and <b>Sync across devices</b>.
            </li>
            <li>
              Tap <b>Enter a code</b> and type this one.
            </li>
          </ol>
          <div className="linkcode" aria-label={"Your code is " + st.code.split("").join(" ")}>
            {BL.pretty(st.code).split("-").map((g, i) => (
              <span key={i} aria-hidden="true">
                {g}
              </span>
            ))}
          </div>
          <p className="hint">On a new install tap “I use it on another device” instead.</p>
          <p className="hint">
            It works until {new Date(st.exp).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.
          </p>
          <p className="hint">
            <b>Never share this code because it opens all of your data.</b>
          </p>
        </div>
      )}
      <div className="btn-row">
        {st.step === "code" && (
          <button className="btn primary" onClick={copy}>
            {copied ? "Copied" : "Copy code"}
          </button>
        )}
        {st.step === "error" && (
          <button className="btn primary" onClick={() => make(live.current)}>
            Make a new code
          </button>
        )}
        <button className={"btn " + (st.step === "done" ? "primary" : "quiet")} onClick={done}>
          {st.step === "code" ? "Cancel" : "Done"}
        </button>
      </div>
    </LinkSheet>
  );
}

// Reads the other device's synced copy with its keys.
async function readTheirs(keys) {
  const r = await window.BankProviderRelay.readAs(keys);
  const d = r.text ? JSON.parse(r.text) : null;
  if (!d) throw new Error("link_empty");
  if (!validShape(d)) throw new Error("link_unreadable");
  if ((d.schemaVersion || 1) > SCHEMA_VERSION) throw new Error("link_newer");
  return applyMigrations(d);
}
function EnterCode({ close, data, exportJSON }) {
  const [typed, setTyped] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState(null); // { keys, bearer, plan, entries, floor }
  const live = useRef(true);
  useEffect(
    () => () => {
      live.current = false;
    },
    [],
  );
  const code = BL.clean(typed);
  const mineId = () => (window.__stashHasRelayId && window.__stashHasRelayId() ? window.BankProviderRelay.keys().userSecret : null);
  const find = async () => {
    if (!BL.valid(code)) return setErr("Check the code because a letter looks wrong.");
    setBusy(true);
    setErr("");
    try {
      const d = await BL.derive(code);
      let blob = null;
      for (let i = 0; i < 4 && !blob; i++) {
        if (i) await linkWait(2500); // a brand new package can take a moment to appear
        blob = await window.BankProviderRelay.dropGet(d.bearer);
      }
      if (!blob) throw new Error("link_missing");
      const keys = await BL.open(d, blob, Date.now());
      if (keys.userSecret === mineId()) throw new Error("link_same");
      const theirs = await readTheirs(keys);
      if (!live.current) return;
      setFound({
        keys,
        bearer: d.bearer,
        plan: BL.join(theirs, data, keys, Date.now()),
        entries: theirs.txns.length + theirs.income.length,
        floor: (theirs.settings || {}).balanceFloor || 0,
      });
    } catch (e) {
      if (live.current) setErr(linkErrorText(e));
    }
    if (live.current) setBusy(false);
  };
  const join = async () => {
    setBusy(true);
    setErr("");
    let left = false; // past the point where nothing had changed
    try {
      const P = window.BankProviderRelay;
      const plan = BL.join(await readTheirs(found.keys), data, found.keys, Date.now());
      // This device's own account would be left behind with live bank access.
      // Other devices may still use it if this one was linked before.
      if (mineId() && !(data.settings || {}).linked) await P.eraseAccount();
      left = true;
      await STORE.replace(plan.data);
      const lockOn = !!(plan.data.settings.lock && plan.data.settings.lock.enabled);
      window.__stashInstallRelayKeys(found.keys, lockOn);
      try {
        ["stash.relay.lastSync", "stash.relay.lastSyncSig", "stash.snap.status"].forEach((k) => localStorage.removeItem(k));
        localStorage.setItem("stash.linked.note", "1");
      } catch (e) {}
      await Promise.race([P.dropClear(found.bearer).catch(() => {}), linkWait(4e3)]);
      location.reload();
    } catch (e) {
      setBusy(false);
      setErr(left ? "Linking stopped partway so try it again." : linkErrorText(e).replace(/\.$/, "") + " and nothing changed here.");
    }
  };
  const list = (a) => (a.length < 3 ? a.join(" and ") : a.length + " banks");
  const count = (n) => (n === 1 ? "1 entry" : n + " entries");
  return (
    <LinkSheet close={busy && found ? () => {} : close}>
      <h3>{found ? "Link this device?" : "Enter your code"}</h3>
      {!found ? (
        <div>
          <p className="hint">Get it on your other device under Stash and Sync across devices.</p>
          <input
            className="lk-input linkinput"
            type="text"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="characters"
            spellCheck={false}
            aria-label="Code from your other device"
            placeholder="XXXX-XXXX-XXXX-XXXX"
            value={BL.pretty(code)}
            onChange={(e) => {
              setTyped(e.target.value);
              setErr("");
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && code.length === 16 && !busy) find();
            }}
          />
          <p className="hint">
            <b>Only use a code from your own device.</b>
          </p>
        </div>
      ) : (
        <div>
          <p className="hint">
            The other device has{" "}
            {[found.plan.banks.length ? found.plan.banks.length + (found.plan.banks.length === 1 ? " bank" : " banks") : "", count(found.entries), found.floor ? "a " + fmt0(found.floor) + " floor" : ""]
              .filter(Boolean)
              .join(" and ")}
            .
          </p>
          <ul className="linksteps">
            <li>This device takes the bills and floor and history from there.</li>
            {found.plan.kept > 0 && <li>{count(found.plan.kept)} you typed here {found.plan.kept === 1 ? "comes" : "come"} along.</li>}
            {found.plan.dropped.length > 0 && !(data.settings || {}).linked && (
              <li>The separate connection to {list(found.plan.dropped)} on this device is removed.</li>
            )}
            {found.plan.missing.length > 0 && <li>You will need to connect {list(found.plan.missing)} again.</li>}
            {data.settings && data.settings.lock && data.settings.lock.enabled ? (
              <li>Your PIN here stays the same.</li>
            ) : (
              found.plan.banks.length > 0 && <li>You will set a PIN for this device next.</li>
            )}
          </ul>
        </div>
      )}
      {err && <p className="hint err" role="alert">{err}</p>}
      <div className="btn-row">
        {found ? (
          <button className="btn primary" onClick={join} disabled={busy}>
            {busy ? "Linking…" : "Link this device"}
          </button>
        ) : (
          <button className="btn primary" onClick={find} disabled={busy || code.length < 16}>
            {busy ? "Checking…" : "Continue"}
          </button>
        )}
        {found && exportJSON && (
          <button className="btn quiet" onClick={exportJSON} disabled={busy}>
            Export a backup first
          </button>
        )}
        <button className="btn quiet" onClick={close} disabled={busy && !!found}>
          Cancel
        </button>
      </div>
    </LinkSheet>
  );
}
function LinkSheet({ close, children }) {
  return ReactDOM.createPortal(
    <div>
      <div className="sheet-bg" onClick={close} />
      <DragSheetShell close={close}>{children}</DragSheetShell>
    </div>,
    document.body,
  );
}
// Settings > Sync across devices.
function LinkDevices({ settings, setSetting, data, cloudSync, exportJSON }) {
  const [open, setOpen] = useState("");
  const linked = !!settings.linked;
  return (
    <div>
      <p className="hint">
        {linked ? "Your linked devices share one copy of your data." : "Each device keeps its own copy until you link them."}
      </p>
      <div className="btn-row">
        <button className="btn primary" onClick={() => setOpen("show")}>
          Show a code
        </button>
        <button className="btn quiet" onClick={() => setOpen("enter")}>
          Enter a code
        </button>
      </div>
      <p className="hint">
        {linked ? "To unlink this one use Start over and pick “This device only”." : "Show the code on the device with the right numbers."}
      </p>
      {open === "show" && <ShowCode close={() => setOpen("")} cloudSync={cloudSync} settings={settings} setSetting={setSetting} />}
      {open === "enter" && <EnterCode close={() => setOpen("")} data={data} exportJSON={exportJSON} />}
    </div>
  );
}
