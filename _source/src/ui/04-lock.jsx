const LOCK_LEN = 6;
function LockGate({ lockRec, verify, onUnlock, onForgot, sub }) {
  const [pin, setPin] = useState("");
  const [err, setErr] = useState(false);
  const [busy, setBusy] = useState(false);
  const [wipe, setWipe] = useState(false);
  // Brute-force throttle: after 3 wrong PINs, each further miss doubles a
  // cooldown (2s → 4s → … capped 30s). The fail count persists so a reload
  // doesn't reset it. Cleared on success.
  const [cool, setCool] = useState(false);
  // Native Face ID / Touch ID: after a successful pad unlock the PIN is
  // escrowed in the iOS Keychain behind biometrics (BioLockPlugin). A
  // biometric success releases the PIN and runs the exact same verify path,
  // so the PIN stays the only key. A stale escrow (PIN changed) fails verify
  // once, clears itself, and the pad takes over.
  const bio = nativeBioLock();
  const [bioKind, setBioKind] = useState("");
  const bioSaved = () => {
    try {
      return localStorage.getItem("stash.bio.saved") === "1";
    } catch (e) {
      return false;
    }
  };
  const tryBio = () => {
    if (!bio || busy) return;
    bio
      .load()
      .then((r) => {
        const secret = (r && r.secret) || "";
        return Promise.resolve(verify ? verify(secret) : PinLock.verify(secret, lockRec)).then((ok) => {
          if (ok) {
            try {
              localStorage.removeItem("stash.lock.fails");
            } catch (e) {}
            buzz(8);
            onUnlock && onUnlock();
          } else {
            bio.clear().catch(() => {});
            try {
              localStorage.removeItem("stash.bio.saved");
            } catch (e) {}
          }
        });
      })
      .catch(() => {});
  };
  useEffect(() => {
    if (!bio) return;
    bio
      .available()
      .then((r) => {
        if (r && r.available) {
          setBioKind(r.biometryType === "touchid" ? "Touch ID" : "Face ID");
          if (bioSaved()) tryBio();
        }
      })
      .catch(() => {});
  }, []);
  // auto-check when the 6th digit lands — kept out of the setState updater so
  // it stays pure (and reliable under React's double-invoke).
  useEffect(() => {
    if (pin.length !== LOCK_LEN) return;
    let cancelled = false;
    setBusy(true);
    Promise.resolve(verify ? verify(pin) : PinLock.verify(pin, lockRec)).then((ok) => {
      if (cancelled) return;
      setBusy(false);
      if (ok) {
        try {
          localStorage.removeItem("stash.lock.fails");
        } catch (e) {}
        // pad unlock succeeded on a biometric-capable device: (re)escrow the
        // PIN so the next unlock can be Face ID / Touch ID
        if (bio && bioKind) {
          bio
            .save({
              secret: pin,
            })
            .then(() => {
              try {
                localStorage.setItem("stash.bio.saved", "1");
              } catch (e2) {}
            })
            .catch(() => {});
        }
        buzz(8);
        onUnlock && onUnlock();
      } else {
        let f = 1;
        try {
          f = (+localStorage.getItem("stash.lock.fails") || 0) + 1;
          localStorage.setItem("stash.lock.fails", String(f));
        } catch (e) {}
        if (f >= 3) {
          setCool(true);
          setTimeout(() => setCool(false), Math.min(3e4, 1e3 * Math.pow(2, f - 2)));
        }
        setErr(true);
        setPin("");
        buzz([10, 40, 10]);
        setTimeout(() => setErr(false), 500);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [pin]);
  const push = (d) => {
    if (!busy && !cool) setPin((p) => (p.length >= LOCK_LEN ? p : p + d));
  };
  const back = () => {
    if (!busy && !cool) setPin((p) => p.slice(0, -1));
  };
  // hardware keyboard: number keys type the PIN, Backspace/Delete removes a
  // digit (mirrors the on-screen pad). Numpad keys report the same e.key.
  useEffect(() => {
    const onKey = (e) => {
      if (busy || wipe || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key >= "0" && e.key <= "9") {
        e.preventDefault();
        push(e.key);
      } else if (e.key === "Backspace" || e.key === "Delete") {
        e.preventDefault();
        back();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, wipe]);
  const keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "⌫"];
  return (
    <div className="lockgate">
      <div className="lock-brand">
        <PocketMark size={44} />
      </div>
      <div className="lock-title">{tr("lock_title")}</div>
      <div className="lock-sub">{sub || tr("lock_sub")}</div>
      <div className={"lock-dots" + (err ? " shake" : "")}>
        {Array.from({
          length: LOCK_LEN,
        }).map((_, i) => (
          <span key={i} className={"lock-dot" + (i < pin.length ? " on" : "") + (err ? " err" : "")} />
        ))}
      </div>
      <div
        className="lock-sub"
        role="status"
        aria-live="polite"
        style={{
          minHeight: "1.2em",
        }}
      >
        {cool ? "Too many tries — hold on a moment…" : err ? "Wrong PIN — try again." : ""}
      </div>
      <div className="lock-pad">
        {keys.map((k, i) =>
          k === "" ? (
            <span key={i} />
          ) : (
            <button
              key={i}
              className={"lock-key" + (k === "⌫" ? " ghost" : "")}
              onClick={k === "⌫" ? back : () => push(k)}
              disabled={busy}
              aria-label={k === "⌫" ? "Delete" : k}
            >
              {k}
            </button>
          ),
        )}
      </div>
      {bioKind && bioSaved() && !wipe && (
        <button className="lock-link" onClick={tryBio} disabled={busy}>
          {"Unlock with " + bioKind}
        </button>
      )}
      {wipe ? (
        <div className="lock-forgot">
          <div className="lock-warn">{tr("lock_erase_q")}</div>
          <div className="lock-forgot-row">
            <button className="btn quiet" onClick={() => setWipe(false)}>
              {tr("btn_cancel")}
            </button>
            <button className="btn danger-quiet" onClick={onForgot}>
              {tr("lock_erase")}
            </button>
          </div>
        </div>
      ) : (
        <button className="lock-link" onClick={() => setWipe(true)}>
          {tr("lock_forgot")}
        </button>
      )}
    </div>
  );
}
function LockSetup({ settings, setSetting, data }) {
  const rec = settings.lock;
  const on = !!(rec && rec.enabled);
  const [mode, setMode] = useState(null);
  const [cur, setCur] = useState("");
  const [p1, setP1] = useState("");
  const [p2, setP2] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const reset = () => {
    setMode(null);
    setCur("");
    setP1("");
    setP2("");
    setMsg("");
  };
  const okPin = (s) => /^\d{6}$/.test(s);
  const withLock = (lock) => ({
    ...data,
    settings: {
      ...(data.settings || {}),
      lock,
    },
  });
  // Native Face ID / Touch ID escrow controls (see BioLockPlugin + LockGate).
  // Web builds have no bridge, so bioKind stays "" and the section never shows.
  const bio = nativeBioLock();
  const [bioKind, setBioKind] = useState("");
  const [bioOn, setBioOn] = useState(() => {
    try {
      return localStorage.getItem("stash.bio.saved") === "1";
    } catch (e) {
      return false;
    }
  });
  const [bioPin, setBioPin] = useState("");
  useEffect(() => {
    if (!bio) return;
    bio
      .available()
      .then((r) => {
        if (r && r.available) setBioKind(r.biometryType === "touchid" ? "Touch ID" : "Face ID");
      })
      .catch(() => {});
  }, []);
  const bioTurnOn = async () => {
    setBusy(true);
    const ok = await PinLock.verify(bioPin, rec);
    setBusy(false);
    if (!ok) return setMsg("Wrong PIN.");
    try {
      await bio.save({
        secret: bioPin,
      });
      try {
        localStorage.setItem("stash.bio.saved", "1");
      } catch (e) {}
      setBioOn(true);
      setBioPin("");
      setMsg("");
    } catch (e) {
      setMsg(bioKind + " isn't available right now — check it's set up in your device Settings.");
    }
  };
  const bioTurnOff = () => {
    if (bio) bio.clear().catch(() => {});
    try {
      localStorage.removeItem("stash.bio.saved");
    } catch (e) {}
    setBioOn(false);
    setBioPin("");
  };
  const enable = async () => {
    if (!okPin(p1)) return setMsg("Choose a 6-digit PIN.");
    if (p1 !== p2) return setMsg("Those PINs don't match.");
    setBusy(true);
    const r = await PinLock.create(p1);
    // encrypt the store at rest with this PIN — persist the encrypted copy
    // (with the lock) immediately so a reload can't leave plaintext behind.
    await STORE.enableEncryption(p1, withLock(r));
    setBusy(false);
    setSetting("lock", r);
    reset();
  };
  const change = async () => {
    setBusy(true);
    const ok = await PinLock.verify(cur, rec);
    setBusy(false);
    if (!ok) return setMsg("Current PIN is wrong.");
    if (!okPin(p1)) return setMsg("New PIN must be 6 digits.");
    if (p1 !== p2) return setMsg("New PINs don't match.");
    setBusy(true);
    const r = {
      ...(await PinLock.create(p1)),
      autoLockSec: rec.autoLockSec == null ? 30 : rec.autoLockSec,
    };
    await STORE.enableEncryption(p1, withLock(r)); // re-key the at-rest encryption
    setBusy(false);
    // keep the biometric escrow in step with the new PIN
    if (bio && bioOn)
      bio
        .save({
          secret: p1,
        })
        .catch(() => {});
    setSetting("lock", r);
    reset();
  };
  const disable = async () => {
    setBusy(true);
    const ok = await PinLock.verify(cur, rec);
    setBusy(false);
    if (!ok) return setMsg("Wrong PIN.");
    await STORE.disableEncryption(withLock(null)); // rewrite store as plaintext
    bioTurnOff(); // no PIN, nothing to escrow
    setSetting("lock", null);
    reset();
  };
  const pinInput = (val, set, ph) => (
    <input
      className="lk-input"
      type="password"
      inputMode="numeric"
      autoComplete="off"
      maxLength={6}
      placeholder={ph}
      value={val}
      onChange={(e) => {
        set(e.target.value.replace(/\D/g, ""));
        setMsg("");
      }}
    />
  );
  const errEl = msg ? (
    <div
      className="hint"
      style={{
        color: "var(--crit)",
      }}
    >
      {msg}
    </div>
  ) : null;
  if (!on) {
    return mode === "create" ? (
      <div className="lock-setup">
        {pinInput(p1, setP1, "New 6-digit PIN")}
        {pinInput(p2, setP2, "Confirm PIN")}
        <button className="btn primary" onClick={enable} disabled={busy}>
          Turn on app lock
        </button>
        <button className="btn quiet" onClick={reset}>
          Cancel
        </button>
        {errEl}
      </div>
    ) : (
      <div>
        <div
          className="sub"
          style={{
            marginTop: 0,
            marginBottom: 10,
          }}
        >
          Lock In My Stash behind a 6-digit PIN so balances stay private if your phone is lost or borrowed.
        </div>
        <button className="btn primary" onClick={() => setMode("create")}>
          Turn on app lock
        </button>
      </div>
    );
  }
  if (mode === "change")
    return (
      <div className="lock-setup">
        {pinInput(cur, setCur, "Current PIN")}
        {pinInput(p1, setP1, "New PIN")}
        {pinInput(p2, setP2, "Confirm new PIN")}
        <button className="btn primary" onClick={change} disabled={busy}>
          Save new PIN
        </button>
        <button className="btn quiet" onClick={reset}>
          Cancel
        </button>
        {errEl}
      </div>
    );
  if (mode === "off")
    return (
      <div className="lock-setup">
        {pinInput(cur, setCur, "Enter PIN to turn off")}
        <button className="btn danger-quiet" onClick={disable} disabled={busy}>
          Turn off app lock
        </button>
        <button className="btn quiet" onClick={reset}>
          Cancel
        </button>
        {errEl}
      </div>
    );
  return (
    <div>
      <div
        className="sub"
        style={{
          marginTop: 0,
        }}
      >
        ✓ App lock is on — In My Stash asks for your PIN when you come back.
      </div>
      <div className="lock-row">
        <span>Auto-lock</span>
        <select
          value={rec.autoLockSec == null ? 30 : rec.autoLockSec}
          onChange={(e) =>
            setSetting("lock", {
              ...rec,
              autoLockSec: +e.target.value,
            })
          }
        >
          <option value={0}>Immediately</option>
          <option value={30}>After 30s away</option>
          <option value={60}>After 1 min</option>
          <option value={300}>After 5 min</option>
        </select>
      </div>
      {bioKind && bioOn ? (
        <div className="lock-row">
          <span>
            {bioKind + " unlock "}
            <span
              style={{
                color: "var(--good-text)",
              }}
            >
              · on
            </span>
          </span>
          <button className="btn quiet" onClick={bioTurnOff}>
            Turn off
          </button>
        </div>
      ) : null}
      {bioKind && !bioOn ? (
        <div
          className="lock-setup"
          style={{
            marginTop: 10,
          }}
        >
          <div
            className="hint"
            style={{
              marginTop: 0,
            }}
          >
            {"Unlock with " +
              bioKind +
              " instead of typing your PIN. Your PIN stays the key — " +
              bioKind +
              " just releases it from this device's Keychain."}
          </div>
          {pinInput(bioPin, setBioPin, "Enter PIN to turn on " + bioKind)}
          <button className="btn primary" onClick={bioTurnOn} disabled={busy || !okPin(bioPin)}>
            {"Turn on " + bioKind}
          </button>
        </div>
      ) : null}
      <div
        className="btn-row"
        style={{
          marginTop: 12,
        }}
      >
        <button className="btn quiet" onClick={() => setMode("change")}>
          Change PIN
        </button>
        <button className="btn danger-quiet" onClick={() => setMode("off")}>
          Turn off
        </button>
      </div>
    </div>
  );
}
// Mandatory app lock: once a real bank is connected, financial data is present,
// so the app requires a PIN before it can be opened. Full-screen, unskippable —
// the only alternatives are to set a PIN or to remove the bank connection. Uses
// the same PIN-creation + at-rest-encryption path as the optional LockSetup.
function LockRequired({ data, setSetting, onRemoveBanks }) {
  const [p1, setP1] = useState("");
  const [p2, setP2] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const okPin = (s) => /^\d{6}$/.test(s);
  const enable = async () => {
    if (!okPin(p1)) return setMsg("Choose a 6-digit PIN.");
    if (p1 !== p2) return setMsg("Those PINs don't match.");
    setBusy(true);
    try {
      const r = await PinLock.create(p1);
      await STORE.enableEncryption(p1, {
        ...data,
        settings: {
          ...(data.settings || {}),
          lock: r,
        },
      });
      setSetting("lock", r);
    } catch (e) {
      setBusy(false);
      setMsg("Couldn't set the PIN — try again.");
      return;
    }
    setBusy(false);
  };
  const field = (val, set, ph) => (
    <input
      className="lk-input"
      type="password"
      inputMode="numeric"
      autoComplete="off"
      maxLength={6}
      placeholder={ph}
      value={val}
      onChange={(e) => {
        set(e.target.value.replace(/\D/g, ""));
        setMsg("");
      }}
    />
  );
  return (
    <div className="onboard">
      <div className="ob-card">
        <PocketMark size={44} />
        <div className="ob-eyebrow">Required</div>
        <h1 className="ob-h">Lock your bank data</h1>
        <p className="ob-p">
          You've connected a bank, so In My Stash needs a 6-digit PIN. Your data is encrypted with it and
          stays on this device.
        </p>
        <div className="ob-fields">
          {field(p1, setP1, "New 6-digit PIN")}
          {field(p2, setP2, "Confirm PIN")}
        </div>
        {msg ? (
          <div
            className="hint"
            style={{
              color: "var(--crit)",
              textAlign: "center",
            }}
          >
            {msg}
          </div>
        ) : null}
        <div className="ob-actions">
          <button className="btn primary" onClick={enable} disabled={busy}>
            {busy ? "Setting…" : "Set PIN & continue"}
          </button>
          {confirmRemove ? (
            <button className="btn danger-quiet" onClick={onRemoveBanks}>
              {"Tap again to remove bank & skip"}
            </button>
          ) : (
            <button
              className="ob-back"
              onClick={() => {
                setConfirmRemove(true);
                setTimeout(() => setConfirmRemove(false), 3000);
              }}
            >
              Remove bank connections instead
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
