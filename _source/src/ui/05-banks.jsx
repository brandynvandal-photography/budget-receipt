/* ---- First run: a short, honest welcome. Includes a notice-at-collection
   (privacy) step and the two settings that make the decider useful. Only a
   brand-new install sees it. ---- */
/* ---- Bank connection UI. Talks only to window.BankProvider (a read-only,
   SimpleFIN-shaped adapter; a mock today, a stateless relay later). Stores
   non-sensitive connection metadata in settings.bankLinks — institution name,
   masked accounts, connectedAt — never a token or credential. Reused in
   onboarding and in Settings. ---- */
// Plaid Link SDK, loaded on demand (module scope: shared by BankConnect and
// the OAuth-return resume in Main).
function loadPlaidSdk() {
  return new Promise((resolve, reject) => {
    if (window.Plaid) return resolve(window.Plaid);
    const s = document.createElement("script");
    s.src = "https://cdn.plaid.com/link/v2/stable/link-initialize.js";
    s.onload = () => resolve(window.Plaid);
    s.onerror = () => reject(new Error("plaid_sdk"));
    document.head.appendChild(s);
  });
}
// Native (Capacitor) Plaid Link: WebView Link is unsupported by Plaid, so the
// iOS/Android shells expose LinkKit through a PlaidLink plugin. Present = use
// it; absent (plain web) = the JS SDK path below. OAuth banks are handled
// inside LinkKit natively, so the web OAuth-return resume never fires there.
function nativePlaidBridge() {
  try {
    const Cap = window.Capacitor;
    if (Cap && Cap.isNativePlatform && Cap.isNativePlatform() && Cap.Plugins && Cap.Plugins.PlaidLink)
      return Cap.Plugins.PlaidLink;
  } catch (e) {}
  return null;
}
// Native biometric escrow (iOS Keychain behind Face ID / Touch ID). The PIN
// remains the only key — biometrics just release it. See BioLockPlugin.swift.
function nativeBioLock() {
  try {
    const Cap = window.Capacitor;
    if (Cap && Cap.isNativePlatform && Cap.isNativePlatform() && Cap.Plugins && Cap.Plugins.BioLock)
      return Cap.Plugins.BioLock;
  } catch (e) {}
  return null;
}
function BankConnect({ settings, setSetting, disconnectBank, sfMap, setRole }) {
  // The live default is the mock; a Settings toggle (bankProviderMode) switches
  // to the real SimpleFIN relay. The "mock" SIMULATES connections (no bank
  // login, no real data) — flagged loudly so it's never mistaken for real.
  // Default = REAL Plaid. The simulated demo only appears when explicitly
  // chosen in Settings — a store customer must never connect a fake bank by
  // default and wonder why nothing imports.
  const P =
    settings.bankProviderMode === "relay" && window.BankProviderRelay
      ? window.BankProviderRelay
      : window.BankProviderPlaid || window.BankProviderRelay;
  const demo = !!(P && P.provider === "mock");
  const redirect = !!(P && P.mode === "redirect"); // SimpleFIN: opens the bank login, then paste a token
  const plaidLink = !!(P && P.mode === "plaid-link"); // Plaid: opens Plaid Link SDK
  const links = settings.bankLinks || [];
  // Show only the connections that belong to the selected source — Plaid banks
  // under Plaid, SimpleFIN banks under SimpleFIN, demo under Demo.
  const activeProvider = (P && P.provider) || "mock";
  const srcLabel =
    activeProvider === "plaid" ? "Plaid" : activeProvider === "simplefin" ? "SimpleFIN" : "Demo";
  const shownLinks = links.filter((l) => (l.provider || "mock") === activeProvider);
  const [phase, setPhase] = useState("idle"); // idle | picking | token | working | error
  const [session, setSession] = useState(null);
  const [insts, setInsts] = useState([]);
  const [err, setErr] = useState("");
  const [justAdded, setJustAdded] = useState(null);
  const [setupToken, setSetupToken] = useState("");
  // Branded mark: prefer a provider-supplied logo (Plaid/SimpleFIN send one);
  // otherwise a colored monogram in the bank's brand color — branded-looking
  // without bundling any trademarked logo art.
  const monogram = (name) => {
    const words = String(name || "")
      .replace(/[^A-Za-z0-9 .]/g, "")
      .split(/[\s.]+/)
      .filter((w) => w && !/^(of|the|and|&)$/i.test(w));
    const src = words.length ? words : [String(name || "?")];
    return (src[0][0] + (src[1] ? src[1][0] : "")).toUpperCase();
  };
  const avatar = (inst, size) => {
    const s = size || 34;
    if (inst && inst.logo)
      return (
        <img
          className="bank-avatar"
          src={inst.logo}
          alt=""
          style={{
            width: s,
            height: s,
          }}
        />
      );
    return (
      <span
        className="bank-avatar"
        style={{
          width: s,
          height: s,
          background: (inst && inst.color) || "#5b6b66",
          fontSize: Math.round(s * 0.42),
        }}
      >
        {monogram(inst && inst.name)}
      </span>
    );
  };
  const [notice, setNotice] = useState("");
  const [askOff, setAskOff] = useState(null); // the bank row asking "Remove?"
  const saveLink = (res) => {
    // One SimpleFIN connection can cover several banks — show one card per
    // institution, all sharing the same connectionId (that's the relay handle).
    const groups =
      res.institutions && res.institutions.length
        ? res.institutions
        : [
            {
              institution: res.institution,
              accounts: res.accounts,
            },
          ];
    const now = Date.now();
    const newLinks = groups.map((g, i) => ({
      id: res.connectionId + (groups.length > 1 ? "::" + i : ""),
      connectionId: res.connectionId,
      provider: P.provider,
      readOnly: !!P.readOnly,
      institution: g.institution,
      accounts: g.accounts || [],
      connectedAt: now,
    }));
    const dropIds = {};
    (res.replacedIds || []).forEach((id) => {
      dropIds[id] = 1;
    });
    const next = (settings.bankLinks || []).filter(
      (l) => l.connectionId !== res.connectionId && !dropIds[l.connectionId],
    );
    // Set expectations honestly: balances land now; transaction history can
    // lag on brand-new connections (SimpleFIN especially). And say when we
    // replaced a duplicate of the same bank.
    const repTxt =
      res.replaced && res.replaced.length
        ? " and replaced your old " +
          res.replaced.map((r) => r.institution).join(" and ") +
          (res.replaced.length > 1 ? " connections" : " connection")
        : "";
    const timeTxt =
      P.provider === "simplefin"
        ? " but SimpleFIN can take a few hours to load transactions."
        : " and transactions usually arrive within a minute.";
    setNotice("Connected" + repTxt + timeTxt);
    setTimeout(() => setNotice(""), 15e3);
    // a just-added bank must sync immediately — drop the hourly stamp so the
    // fetch effect can't be throttled by an earlier (possibly failed) pull
    try {
      localStorage.removeItem("stash.relay.lastSync");
      localStorage.removeItem("stash.relay.lastSyncSig");
    } catch (e) {}
    setSetting("bankLinks", [...next, ...newLinks]);
    buzz([8, 30, 8]);
    setJustAdded(newLinks[0].id);
    setTimeout(() => setJustAdded(null), 2200);
    setPhase("idle");
    setSession(null);
    setInsts([]);
    setSetupToken("");
  };
  const [passNeeded, setPassNeeded] = useState(false);
  const [passCode, setPassCode] = useState("");
  const redeemPass = () => {
    const R2 = window.BankProviderRelay;
    if (!R2 || !R2.redeem || !passCode.trim()) return;
    setErr("");
    setPhase("working");
    R2.redeem(passCode.trim())
      .then(() => {
        setPassNeeded(false);
        setPassCode("");
        start();
      })
      .catch((e) => {
        const code = String((e && e.message) || e || "");
        setErr(
          /relay_unreachable|offline|http_5|429/.test(code) ? relayErrorText(e) : "That code didn't work.",
        );
        setPhase("idle");
      });
  };
  const start = () => {
    if (!P) {
      setErr("Bank connections aren't available.");
      setPhase("error");
      return;
    }
    setErr("");
    setPhase("working");
    P.startLink()
      .then((r) => {
        if (plaidLink) {
          const NP = nativePlaidBridge();
          if (NP) {
            return NP.open({
              linkToken: r.linkToken,
            })
              .then((res) => {
                setPhase("working");
                return P.complete(
                  {},
                  {
                    publicToken: res.publicToken,
                    institution: {
                      name: res.institution || "Bank",
                    },
                  },
                )
                  .then(saveLink)
                  .catch((e) => {
                    setErr(relayErrorText(e, "Couldn't finish connecting."));
                    setPhase("error");
                  });
              })
              .catch((e) => {
                const m = String((e && e.message) || "");
                setPhase("idle");
                if (m && !/canceled/i.test(m)) setErr(m);
              });
          }
          // Plaid: open Plaid Link (their SDK, loaded on demand). On success we
          // get a public token to exchange server-side.
          return loadPlaidSdk().then((Plaid) => {
            if (!Plaid || !Plaid.create) throw new Error("plaid_sdk");
            // OAuth banks leave the page mid-flow; keep the link token so the
            // return trip (oauth_state_id) can resume with the SAME token.
            try {
              sessionStorage.setItem("stash.plaid.linkToken", r.linkToken);
            } catch (e) {}
            const handler = Plaid.create({
              token: r.linkToken,
              onSuccess: (public_token, metadata) => {
                setPhase("working");
                P.complete(
                  {},
                  {
                    publicToken: public_token,
                    institution: metadata && metadata.institution,
                  },
                )
                  .then(saveLink)
                  .catch((e) => {
                    setErr(relayErrorText(e, "Couldn't finish connecting."));
                    setPhase("error");
                  });
              },
              onExit: (e) => {
                setPhase("idle");
                if (e && e.error_message) setErr(e.error_message);
              },
            });
            handler.open();
            setPhase("idle"); // Plaid's own modal is now on top
          });
        }
        if (redirect) {
          // SimpleFIN: open the bank's own login at the bridge, then collect the
          // setup token the user gets back
          if (r.connectUrl) window.open(r.connectUrl, "_blank", "noopener");
          setSession(r.session || {});
          setPhase("token");
        } else {
          setSession(r.session);
          setInsts(r.institutions || []);
          setPhase("picking");
        }
      })
      .catch((e) => {
        const msg = String((e && e.message) || e);
        if (msg === "plaid_pass_required") {
          setPassNeeded(true);
          setPhase("idle");
          setErr("");
          return;
        }
        if (msg === "plaid_item_cap") {
          setErr(relayErrorText(e));
          setPhase("error");
          return;
        }
        setErr(relayErrorText(e, "Couldn't start connecting."));
        setPhase("error");
      });
  };
  // A "Reconnect" tap on the Activity sync line lands here with a flag set:
  // open the bank login as one continuous workflow instead of making the
  // user rediscover the connect flow.
  useEffect(() => {
    let want = false;
    try {
      want = localStorage.getItem("stash.reconnect") === "1";
      if (want) localStorage.removeItem("stash.reconnect");
    } catch (e) {}
    if (want)
      setTimeout(() => {
        start();
      }, 350);
  }, []);
  const pick = (inst) => {
    setPhase("working");
    P.complete(session, {
      institutionId: inst.id,
    })
      .then(saveLink)
      .catch((e) => {
        setErr(relayErrorText(e, "Connection failed."));
        setPhase("error");
      });
  };
  const finishRedirect = () => {
    if (!setupToken.trim()) return;
    setErr("");
    setPhase("working");
    P.complete(session, {
      setupToken: setupToken.trim(),
    })
      .then(saveLink)
      .catch((e) => {
        const code = String((e && e.message) || e || "");
        setErr(
          /relay_unreachable|offline|http_5|plaid_sdk|429/.test(code)
            ? relayErrorText(e)
            : "That setup token didn't work so get a new one from your bank.",
        );
        setPhase("token");
      });
  };
  const disconnect = (l) => {
    // In Settings, disconnectBank also removes the account's imported
    // income/spending/savings. In onboarding (no disconnectBank) there's no
    // imported data yet, so just drop the card + revoke the token.
    if (disconnectBank) {
      disconnectBank(l);
      return;
    }
    if (P && P.disconnect) {
      P.disconnect(l.connectionId).catch(() => {});
    }
    setSetting(
      "bankLinks",
      (settings.bankLinks || []).filter((x) => x.connectionId !== l.connectionId),
    );
  };
  const passPanel = passNeeded ? (
    <div
      className="card"
      style={{
        padding: "14px 16px",
        margin: "10px 0",
      }}
    >
      <div
        style={{
          fontWeight: 700,
          marginBottom: 4,
        }}
      >
        Plaid Pass needed
      </div>
      <div
        className="hint"
        style={{
          marginTop: 0,
          marginBottom: 8,
        }}
      >
        Plaid links need an at-cost pass while SimpleFIN stays free.
      </div>
      {
        // App Store guideline 3.1.1: the native app may ACCEPT codes purchased
        // elsewhere but must not link out to buy one — so the buy line is web-only.
        !nativePlaidBridge() && (
          <div
            className="hint"
            style={{
              marginTop: 0,
              marginBottom: 10,
            }}
          >
            <a href="https://inmystash.com/pass" target="_blank" rel="noopener">
              Buy a Plaid Pass for $2/mo
            </a>
            {" to get your code at checkout."}
          </div>
        )
      }
      <div
        style={{
          display: "flex",
          gap: 8,
        }}
      >
        <input
          className="lk-input"
          style={{
            letterSpacing: "normal",
            textAlign: "left",
            flex: 1,
          }}
          placeholder="Access code"
          value={passCode}
          onChange={(e) => setPassCode(e.target.value)}
        />
        <button className="btn primary" onClick={redeemPass} disabled={!passCode.trim()}>
          Redeem
        </button>
      </div>
    </div>
  ) : null;
  // The same bank connected twice uses up a slot and adds nothing. The first
  // copy has the longest history so the newer one goes.
  const extras = disconnectBank ? CR.twins(shownLinks) : [];
  const bankOf = (l) => (l.institution && l.institution.name) || "Your bank";
  const remove = (l) => {
    setAskOff(null);
    disconnect(l);
    setNotice(bankOf(l) + " was removed.");
    setTimeout(() => setNotice(""), 6e3);
  };
  const twinNote = extras[0] && (
    <div className="bank-ask" role="status">
      <strong>{bankOf(extras[0])} is connected twice</strong>
      <span>Removing the extra keeps all your entries and frees a bank slot.</span>
      <div className="btn-row">
        <button
          className="act"
          onClick={() => {
            const l = extras[0];
            disconnect(l);
            setNotice("The extra " + bankOf(l) + " was removed and your entries are all here.");
            setTimeout(() => setNotice(""), 8e3);
          }}
        >
          Remove the extra
        </button>
      </div>
    </div>
  );
  const keepsAll = (l) => !Object.keys(CR.only(links, l.connectionId)).length;
  const rows = shownLinks.map((l) => (
    <div key={l.id || l.connectionId}>
      <div className={"bank-row" + (justAdded === (l.id || l.connectionId) ? " just-added" : "")}>
        {avatar(l.institution, 34)}
        <div className="bank-main">
          <div className="bank-name">
            {(l.institution && l.institution.name) || "Bank"}
            {l.readOnly && <span className="bank-tag">read-only</span>}
          </div>
          <div className="bank-accts">
            {(l.accounts || []).map((a) => a.name + (a.mask ? " ··" + a.mask : "")).join(" · ")}
          </div>
        </div>
        <button
          className="bank-x"
          onClick={() => (disconnectBank ? setAskOff(askOff === l.id ? null : l.id) : disconnect(l))}
          aria-expanded={disconnectBank ? askOff === l.id : void 0}
          aria-label={tr("bank_disconnect") + " " + ((l.institution && l.institution.name) || "bank")}
        >
          ×
        </button>
      </div>
      {askOff === l.id && (
        <div className="bank-ask">
          <strong>Remove {bankOf(l)}?</strong>
          <span>{keepsAll(l) ? "Your entries stay because another connection covers these accounts." : "This erases the entries it brought in."}</span>
          <div className="btn-row">
            <button className="act" onClick={() => remove(l)}>
              Remove
            </button>
            <button className="act soft" onClick={() => setAskOff(null)}>
              Keep it
            </button>
          </div>
        </div>
      )}
    </div>
  ));
  // What each account counts as. Changing it moves what is already here.
  const seenAcct = {};
  const accts = setRole
    ? [].concat(...shownLinks.map((l) => (l.accounts || []).map((a) => ({ ...a, bank: bankOf(l) })))).filter((a) => a.name && (sfMap || {})[a.name] && !seenAcct[a.name] && (seenAcct[a.name] = 1))
    : [];
  const roleList = accts.length > 0 && (
    <div className="acct-roles">
      <h3>What each account is</h3>
      {accts.map((a) => (
        <label key={a.name} className="acct-role">
          <span>
            {a.name}
            {a.mask && a.name.indexOf(a.mask) < 0 ? <small>{" ··" + a.mask}</small> : null}
          </span>
          <select value={sfMap[a.name]} onChange={(e) => setRole(a.name, e.target.value)}>
            <option value="bank">In the bank</option>
            <option value="save">Savings</option>
            <option value="credit">Credit card</option>
            <option value="ignore">Ignore</option>
          </select>
        </label>
      ))}
      <p className="hint">Credit card purchases come out of Free to spend and ignored accounts are left out.</p>
    </div>
  );
  const picker = phase === "picking" && (
    <div className="bank-pick">
      {demo && (
        <div className="bank-demo">
          This preview simulates bank linking with fake accounts and sends no data off your device.
        </div>
      )}
      <div className="bank-pick-h">{tr("ob_bank_pick_h")}</div>
      <div className="bank-pick-grid">
        {insts.map((b) => (
          <button key={b.id} className="bank-chip" onClick={() => pick(b)}>
            {avatar(b, 26)}
            {b.name}
          </button>
        ))}
      </div>
      <div className="bank-secure">
                {tr("ob_bank_secure")}
      </div>
      <button
        className="btn quiet"
        onClick={() => {
          setPhase("idle");
          setSession(null);
        }}
      >
        {tr("btn_cancel")}
      </button>
    </div>
  );
  // Redirect (real SimpleFIN) flow: after opening the bank's login, the user
  // returns with a setup token to paste here.
  const tokenPanel = phase === "token" && (
    <div className="bank-pick">
      <div className="bank-pick-h">Finish connecting</div>
      <div className="bank-secure">
        Paste the setup token from the new tab since In My Stash never sees your bank password.
      </div>
      <textarea
        className="bank-token-in"
        rows={3}
        placeholder="Paste your SimpleFIN setup token"
        value={setupToken}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        onChange={(e) => setSetupToken(e.target.value)}
      />
      <button className="btn primary" disabled={!setupToken.trim()} onClick={finishRedirect}>
        Finish connecting
      </button>
      <button
        className="btn quiet"
        onClick={() => {
          setPhase("idle");
          setSession(null);
          setSetupToken("");
        }}
      >
        {tr("btn_cancel")}
      </button>
    </div>
  );
  const cta = phase !== "picking" && phase !== "token" && (
    <button
      className={"btn " + (shownLinks.length ? "quiet" : "primary")}
      disabled={phase === "working"}
      onClick={start}
    >
      {phase === "working"
        ? tr("ob_bank_working")
        : shownLinks.length
          ? tr("ob_bank_add")
          : tr("ob_bank_cta")}
    </button>
  );
  // clarify when banks exist but not via the selected source
  const emptyForSource =
    phase === "idle" &&
    shownLinks.length === 0 &&
    links.some((l) => (l.provider || "mock") !== activeProvider);
  return (
    <div className="bank-connect">
      {twinNote}
      {rows.length > 0 && <div className="bank-list">{rows}</div>}
      {passPanel}
      {notice && (
        <div
          className="hint"
          style={{
            marginTop: 8,
            color: "var(--good-text)",
          }}
          role="status"
        >
          {notice}
        </div>
      )}
      {emptyForSource && (
        <div className="bank-preview-note">{"No banks connected through " + srcLabel + " yet."}</div>
      )}
      {err && <div className="bank-err">{err}</div>}
      {picker}
      {tokenPanel}
      {cta}
      {roleList}
      {demo && phase !== "picking" && (
        <div className="bank-preview-note">Connections in this preview are simulated.</div>
      )}
    </div>
  );
}
