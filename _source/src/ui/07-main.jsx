function Main({
  data,
  setData,
  tab,
  setTab,
  rev,
  setRev,
  syncCfg,
  setSyncCfg,
  syncInfo,
  runSync,
  cloudSync,
  bootUnlocked,
}) {
  const { overrides, sinkingFunds } = data;
  // A paycheck found in the deposits is laid over the saved one, never written.
  const found = useMemo(() => PD.find({ today: TODAY, income: data.income }), [data.income]);
  // The same goes for retirement money: it is split off the savings balance here.
  const settings = useMemo(() => {
    const s = PD.apply(data.settings, found),
      a = s.savingsAnchor;
    return a && (a.later > 0 || a.only) ? { ...s, savingsAnchor: SL.anchor(a), laterAnchor: { cents: a.later || 0, asOf: a.asOf, names: a.names || [], list: (a.list || []).filter((x) => (a.names || []).includes(x[0])) } } : s;
  }, [data.settings, found]);
  // Investments is added here and not saved, so an older copy of the app on
  // another device can never sync it away.
  const categories = useMemo(() => PL.withInvest(data.categories), [data.categories]);
  const lockRec = settings.lock;
  const [locked, setLocked] = useState(() => !bootUnlocked && !!(lockRec && lockRec.enabled));
  useEffect(() => {
    if (!(lockRec && lockRec.enabled)) return;
    let hiddenAt = null;
    const onVis = () => {
      if (document.hidden) hiddenAt = Date.now();
      else if (
        hiddenAt != null &&
        Date.now() - hiddenAt >= (lockRec.autoLockSec == null ? 30 : lockRec.autoLockSec) * 1e3
      )
        setLocked(true);
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [lockRec && lockRec.enabled, lockRec && lockRec.autoLockSec]);
  // Text size: scale the whole UI by the user's preference. `zoom` preserves
  // every layout relationship (the fixed tab bar and + button stay anchored)
  // and behaves the same in Safari, Chrome, and the iOS/Android WebView.
  // Applied to #root so onboarding, sheets, and toasts scale too.
  useEffect(() => {
    const root = document.getElementById("root");
    if (!root) return;
    const s = Math.min(1.3, Math.max(1, +settings.uiScale || 1));
    root.style.zoom = s === 1 ? "" : String(s);
    root.style.setProperty("--ui", s);
    // media queries can't see zoom, so the CSS reads the room that is left:
    // data-fit is "" / "s" under 360px / "s xs" under 310px
    const fit = () => {
      const w = window.innerWidth / s;
      root.dataset.fit = w < 310 ? "s xs" : w < 360 ? "s" : "";
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [settings.uiScale]);
  useEffect(() => applyTheme(settings.theme), [settings.theme]);
  const incomeRaw = data.income;
  const txnsRaw = data.txns;
  // bank-truth mode: once accounts are connected (sfMap exists), spending
  // and deposits come from the bank feed only — plan materializers and
  // current-month plan entries stand down so nothing double-counts
  const bankTruth = !!(data.sfMap && Object.keys(data.sfMap).length);
  const plainIncome = useMemo(() => {
    // Derive, don't store (§4.2): the CURRENT month's plan deposit is computed
    // live from the Income setting on every render. The stored recinc entry
    // still exists for history/sync, but whatever stale amount it carries is
    // ignored for display and math — no more races with old markers, edits,
    // or sync states. IN = plan + manual deposits, by construction.
    // The one thing honored is an INTENTIONAL delete: a timestamped tombstone
    // newer than the plan suppresses the deposit (same rule as merge/effect).
    const id = "recinc-" + CURRENT_MONTH;
    const amt = settings.monthlyIncome || 0;
    if (bankTruth) {
      // Split at the bank's start date. PRE-BANK months (before the feed has any
      // data) are history the user recorded by hand/plan — keep their income
      // (spending is likewise preserved on the OUT side). BANK-COVERED months use
      // REAL deposits only: the plan (recinc-*) is dropped there so it never
      // double-counts with backfilled paychecks or shows as a stale "Monthly
      // income (plan)" line. Boundary = earliest date the bank has any data
      // (a real deposit or a bank-tagged transaction).
      let bankStart = null;
      const mark = (e) => {
        if (
          e &&
          e.date &&
          (e.account || String(e.id).indexOf("sf-") === 0) &&
          (bankStart == null || e.date < bankStart)
        )
          bankStart = e.date;
      };
      incomeRaw.forEach(mark);
      txnsRaw.forEach(mark);
      const bankStartMonth = bankStart ? C.monthOf(bankStart) : CURRENT_MONTH;
      return incomeRaw.filter(
        (e) => String(e.id).indexOf("recinc-") !== 0 || C.monthOf(e.date) < bankStartMonth,
      );
    }
    if (amt <= 0) return incomeRaw;
    const deadTs = ((data.deleted || {}).income || []).reduce((mx, x) => {
      if (!x.startsWith(id + "@")) return mx;
      return Math.max(mx, +x.split("@")[1] || 0);
    }, 0);
    if (deadTs && (settings.planTs || 0) <= deadTs) return incomeRaw;
    let found = false;
    const out = incomeRaw.map((e) => {
      if (e.id !== id) return e;
      found = true;
      return e.amount === amt
        ? e
        : {
            ...e,
            amount: amt,
          };
    });
    if (!found)
      out.push({
        id,
        date: CURRENT_MONTH + "-01",
        amount: amt,
        source: "Monthly income",
      });
    return out;
  }, [incomeRaw, txnsRaw, settings.monthlyIncome, settings.planTs, data.deleted, data.sfMap]);
  const merchantMap = data.merchantMap || {};
  const plainTxns = useMemo(() => {
    // Derive, don't store — OUT side (mirror of the income fix): the current
    // month's plan savings and bill instances are computed live from Settings
    // on every render. Stored entries remain for history/sync; whatever stale
    // amounts they carry are ignored. OUT = bills + savings + manual spending,
    // by construction. Intentional deletes still win: savings honors a
    // timestamped tombstone newer than the plan (revivable, like the deposit);
    // bills honor any tombstone (their materializer never revives).
    if (bankTruth)
      return txnsRaw.filter(
        (t) => !(String(t.id).startsWith("recsave-") && String(t.id).indexOf(CURRENT_MONTH) !== -1),
      );
    const deadTx = (data.deleted || {}).txns || [];
    let out = txnsRaw;
    const put = (id, amt, make) => {
      let found = false;
      out = out.map((t) => {
        if (t.id !== id) return t;
        found = true;
        return t.amount === amt
          ? t
          : {
              ...t,
              amount: amt,
            };
      });
      if (!found) out = [...out, make()];
    };
    const saveAmt = settings.monthlySavings || 0;
    if (saveAmt > 0) {
      const sid = "recsave-" + CURRENT_MONTH;
      const deadTs = deadTx.reduce((mx, x) => {
        if (!x.startsWith(sid + "@")) return mx;
        return Math.max(mx, +x.split("@")[1] || 0);
      }, 0);
      if (!(deadTs && (settings.planTs || 0) <= deadTs)) {
        const savingCat = categories.find((c) => c.class === "SAVING");
        put(sid, saveAmt, () => ({
          id: sid,
          date: CURRENT_MONTH + "-01",
          amount: saveAmt,
          categoryId: savingCat ? savingCat.id : null,
          merchant: "Monthly savings",
        }));
      }
    }
    return out;
  }, [txnsRaw, settings.monthlySavings, settings.planTs, data.deleted, categories, data.sfMap]);
  // What every screen reads: transfers to a savings place shown as stashed.
  const { txns: placed, income } = useMemo(
    () => PL.view({ txns: plainTxns, income: plainIncome, places: settings.savePlaces, xferMap: data.xferMap, categories }),
    [plainTxns, plainIncome, settings.savePlaces, data.xferMap, categories],
  );
  // Card purchases count when they are made and the payment is a transfer.
  const cards = useMemo(() => CR.cards(settings.bankLinks, data.sfMap, settings.cardOwed), [settings.bankLinks, data.sfMap, settings.cardOwed]);
  const txns = useMemo(() => CR.view({ txns: placed, cards, xferMap: data.xferMap }), [placed, cards, data.xferMap]);
  const simpleMode = true;
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetKind, setSheetKind] = useState(null);
  const [sheetInit, setSheetInit] = useState(null);
  const [inbox, setInbox] = useState(null);
  const [sfBal, setSfBal] = useState(null);
  const [actView, setActView] = useState("spend");
  const [undoItem, setUndoItem] = useState(null);
  const [asking, setAsking] = useState(false); // the "Stash or spend?" sheet
  const [note, setNote] = useState(null); // { msg, undo? } a short confirmation
  // what Activity opens on when another screen sends you there
  const [mapView, setMapView] = useState("map"); // or "repeats"
  const [actFind, setActFind] = useState({ q: "", all: false });
  const [stashKey, setStashKey] = useState(0);
  const say = (msg, undo) => setNote({ msg, undo });
  useEffect(() => {
    if (locked) return;
    try {
      if (!localStorage.getItem("stash.linked.note")) return;
      localStorage.removeItem("stash.linked.note");
      say("This device is linked.");
    } catch (e) {}
  }, [locked]);
  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => setNote(null), note.undo ? 5000 : 2800);
    return () => clearTimeout(t);
  }, [note]);
  const [bulkPrompt, setBulkPrompt] = useState(null);
  useEffect(() => {
    if (!undoItem) return;
    const t = setTimeout(() => setUndoItem(null), 5000);
    return () => clearTimeout(t);
  }, [undoItem]);
  useEffect(() => {
    if (!bulkPrompt) return;
    const t = setTimeout(() => setBulkPrompt(null), 12000);
    return () => clearTimeout(t);
  }, [bulkPrompt]);
  useEffect(() => {
    const amt = settings.monthlyIncome || 0;
    if (amt <= 0 || bankTruth) return;
    const id = "recinc-" + CURRENT_MONTH;
    const deadTs = ((data.deleted || {}).income || []).reduce((mx, x) => {
      if (!x.startsWith(id + "@")) return mx;
      return Math.max(mx, +x.split("@")[1] || 0);
    }, 0);
    if (deadTs && (settings.planTs || 0) <= deadTs) return;
    const existing = incomeRaw.find((e) => e.id === id);
    if (existing) {
      if (existing.amount === amt) return;
      const planNewer = (settings.planTs || 0) > (existing._m || 0);
      if ((existing.ue || existing.source !== "Monthly income") && !planNewer) return;
      setData((d) => ({
        ...d,
        income: d.income.map((e) =>
          e.id === id
            ? {
                ...e,
                amount: amt,
                source: "Monthly income",
                ue: 0,
                _m: Date.now(),
              }
            : e,
        ),
      }));
      return;
    }
    setData((d) => {
      if (d.income.some((e) => e.id === id)) return d;
      return {
        ...d,
        income: [
          ...d.income,
          {
            id,
            date: CURRENT_MONTH + "-01",
            amount: amt,
            source: "Monthly income",
            _m: Date.now(),
          },
        ],
      };
    });
  }, [settings.monthlyIncome, incomeRaw, data.deleted, setData]);
  useEffect(() => {
    const amt = settings.monthlySavings || 0;
    if (amt <= 0 || bankTruth) return;
    const id = "recsave-" + CURRENT_MONTH;
    const deadTs = ((data.deleted || {}).txns || []).reduce((mx, x) => {
      if (!x.startsWith(id + "@")) return mx;
      return Math.max(mx, +x.split("@")[1] || 0);
    }, 0);
    if (deadTs && (settings.planTs || 0) <= deadTs) return;
    if (txnsRaw.some((t) => t.id === id)) return;
    const savingCat = categories.find((c) => c.class === "SAVING");
    setData((d) => {
      if (d.txns.some((t) => t.id === id)) return d;
      return {
        ...d,
        txns: [
          ...d.txns,
          {
            id,
            date: CURRENT_MONTH + "-01",
            amount: amt,
            categoryId: savingCat ? savingCat.id : null,
            merchant: "Monthly savings",
            _m: Date.now(),
          },
        ],
      };
    });
  }, [settings.monthlySavings, txnsRaw, data.deleted, categories, setData]);
  // SimpleFIN inbox: a GitHub Action in the sync repo drops bank rows into
  // simplefin-inbox.json. New rows surface for one-tap review — suggested,
  // never auto-committed, same philosophy as the receipt scanner.
  useEffect(() => {
    if (!syncCfg || !syncCfg.enabled || !syncCfg.repo || !syncCfg.token) return;
    let live = true;
    fetch("https://api.github.com/repos/" + syncCfg.repo + "/contents/simplefin-inbox.json", {
      headers: {
        "Authorization": "Bearer " + syncCfg.token,
        "Accept": "application/vnd.github+json",
      },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!live || !j || !j.content) return;
        try {
          const parsed = JSON.parse(atob(j.content.replace(/\n/g, "")));
          setInbox(Array.isArray(parsed.rows) ? parsed.rows : []);
          setSfBal(Array.isArray(parsed.balances) ? parsed.balances : []);
        } catch (e) {}
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [syncCfg]);
  // Relay key backup: the relay's on-device secrets (userSecret = identity,
  // vaultKey = the key that unwraps bank tokens) live in localStorage, so a
  // reinstall/new device would orphan every bank connection. Mirror them into
  // settings.relayKeys — which rides the app's E2E-encrypted sync + export — and
  // restore localStorage from it on a fresh device. Runs BEFORE the fetch effect
  // (defined above it) so a synced-in device has its keys back before any relay
  // call; keep() would otherwise mint NEW keys and fail to decrypt. The vaultKey
  // is only ever stored encrypted (app-at-rest AES-GCM + E2E in sync); the relay
  // still never sees it at rest.
  useEffect(() => {
    const NAMES = {
      userSecret: "stash.relay.userSecret",
      vaultKey: "stash.relay.vaultKey",
    };
    const lockOn = !!(settings.lock && settings.lock.enabled);
    const stored = settings.relayKeys || {};
    const next = {
      ...stored,
    };
    let changed = false;
    Object.keys(NAMES).forEach((k) => {
      let ls = null;
      try {
        ls = localStorage.getItem(NAMES[k]);
      } catch (e) {}
      if (ls && !stored[k]) {
        next[k] = ls;
        changed = true;
      } // back up a newly-minted local key
    });
    // Custody: install the keys into the provider's MEMORY. With the lock ON
    // this also purges the plaintext localStorage copies — the PIN-encrypted
    // settings.relayKeys becomes the only durable copy (runs post-unlock, so
    // the keys are always available here). Without a lock, behavior is
    // unchanged (localStorage restore for fresh devices).
    if (window.__stashInstallRelayKeys) window.__stashInstallRelayKeys(changed ? next : stored, lockOn);
    if (changed) setSetting("relayKeys", next);
  }, [settings.relayKeys, settings.bankLinks, settings.lock && settings.lock.enabled]);
  // Plaid OAuth return: an OAuth bank (Chase, Capital One…) bounced the whole
  // page to the bank's site and back with ?oauth_state_id=…. Resume Link with
  // the SAME link token plus the redirect URL, finish the exchange, then
  // rebuild the card list from the relay. Lives in Main (not BankConnect) so
  // the return trip works no matter which screen the app lands on.
  useEffect(() => {
    let oauth = false;
    try {
      oauth = new URLSearchParams(window.location.search).has("oauth_state_id");
    } catch (e) {}
    let tok = null;
    try {
      tok = sessionStorage.getItem("stash.plaid.linkToken");
    } catch (e) {}
    const P = window.BankProviderPlaid;
    if (!oauth || !tok || !P) return;
    const done = () => {
      try {
        sessionStorage.removeItem("stash.plaid.linkToken");
      } catch (e) {}
      try {
        history.replaceState(null, "", window.location.pathname);
      } catch (e) {}
    };
    loadPlaidSdk()
      .then((Plaid) => {
        const h = Plaid.create({
          token: tok,
          receivedRedirectUri: window.location.href,
          onSuccess: (public_token, metadata) => {
            P.complete(
              {},
              {
                publicToken: public_token,
                institution: metadata && metadata.institution,
              },
            )
              .then(() => P.listAccounts())
              .then((conns) => {
                if (!Array.isArray(conns)) return;
                setData((d) => {
                  const cur = (d.settings && d.settings.bankLinks) || [];
                  const bornAt = {};
                  cur.forEach((l) => {
                    if (l.connectionId && bornAt[l.connectionId] == null)
                      bornAt[l.connectionId] = l.connectedAt;
                  });
                  const out = []; // server list is authoritative; demo/mock links are gone
                  conns.forEach((c) => {
                    const groups = c.institutions && c.institutions.length ? c.institutions : [];
                    groups.forEach((g, i) =>
                      out.push({
                        id: c.connectionId + (groups.length > 1 ? "::" + i : ""),
                        connectionId: c.connectionId,
                        provider: c.provider || "plaid",
                        readOnly: c.readOnly !== false,
                        institution: g.institution,
                        accounts: g.accounts || [],
                        connectedAt: bornAt[c.connectionId] || Date.now(),
                      }),
                    );
                  });
                  return {
                    ...d,
                    settings: {
                      ...d.settings,
                      bankLinks: out,
                    },
                  };
                });
              })
              .catch(() => {})
              .then(done);
          },
          onExit: () => done(),
        });
        h.open();
      })
      .catch(done);
  }, []);
  // Swipe side-to-side anywhere on a screen to move between the four tabs
  // (Home ⇄ Map ⇄ Activity ⇄ Stash). Deliberately conservative so it
  // never fights something else that owns horizontal touch: starts within
  // 28px of a screen edge are left to iOS back/forward gestures, and touches
  // that begin inside inputs, sheets, or any horizontally-swiping widget
  // (bubble Swiper, row swipe-to-delete, pickers) are ignored. Fires only on
  // a quick, clearly-horizontal flick — scrolling wins every tie.
  const goTabRef = useRef(null);
  // Every screen opens at its top, however it was reached (tab, swipe, shortcut).
  React.useLayoutEffect(() => {
    window.scrollTo(0, 0);
  }, [tab, mapView]);
  const swipeTabRef = useRef(tab);
  useEffect(() => {
    swipeTabRef.current = tab;
  }, [tab]);
  useEffect(() => {
    const order = ["home", "trends", "activity", "settings"];
    const skip =
      "input,textarea,select,.swipe-wrap,.sheet,.sheet-bg,.lockgate,.bank-pick-grid,.actbar";
    let sx = 0,
      sy = 0,
      t0 = 0,
      live = false;
    const onStart = (e) => {
      live = false;
      if (!e.touches || e.touches.length !== 1) return;
      const t = e.touches[0];
      if (t.clientX < 28 || t.clientX > window.innerWidth - 28) return;
      if (e.target && e.target.closest && e.target.closest(skip)) return;
      sx = t.clientX;
      sy = t.clientY;
      t0 = Date.now();
      live = true;
    };
    const onEnd = (e) => {
      if (!live) return;
      live = false;
      const t = e.changedTouches && e.changedTouches[0];
      if (!t || Date.now() - t0 > 600) return;
      const dx = t.clientX - sx,
        dy = t.clientY - sy;
      if (Math.abs(dx) < 64 || Math.abs(dx) < Math.abs(dy) * 2) return;
      const i = order.indexOf(swipeTabRef.current);
      if (i < 0) return;
      const next = order[i + (dx < 0 ? 1 : -1)];
      if (next) {
        buzz(6);
        goTabRef.current(next);
      }
    };
    window.addEventListener("touchstart", onStart, {
      passive: true,
    });
    window.addEventListener("touchend", onEnd, {
      passive: true,
    });
    return () => {
      window.removeEventListener("touchstart", onStart);
      window.removeEventListener("touchend", onEnd);
    };
  }, []);
  // Reconcile connections against the relay: the server (KV) is the source of
  // truth for which relay banks are linked. On load we rebuild the simplefin/
  // plaid cards to exactly match the server list — ADDS ones missing locally
  // (reinstall/cleared device/UI hiccup) and REMOVES stale/duplicate ones the
  // server no longer has (e.g. an old SimpleFIN connection superseded by a new
  // setup token). Mock cards are untouched; the per-connection self-heal fetch
  // then freshens each surviving connection's account list. Only runs on a real
  // response (errors leave cards as-is).
  useEffect(() => {
    const P = window.BankProviderRelay;
    if (!P || !(window.__stashHasRelayId && window.__stashHasRelayId())) return;
    let live = true;
    P.listAccounts()
      .then((conns) => {
        if (!live || !Array.isArray(conns)) return;
        const cur = settings.bankLinks || [];
        const bornAt = {};
        cur.forEach((l) => {
          if (l.connectionId && bornAt[l.connectionId] == null) bornAt[l.connectionId] = l.connectedAt;
        });
        const out = []; // server list is authoritative; demo/mock links are gone
        conns.forEach((c) => {
          const groups = c.institutions && c.institutions.length ? c.institutions : [];
          groups.forEach((g, i) =>
            out.push({
              id: c.connectionId + (groups.length > 1 ? "::" + i : ""),
              connectionId: c.connectionId,
              provider: c.provider || "simplefin",
              readOnly: c.readOnly !== false,
              institution: g.institution,
              accounts: g.accounts || [],
              connectedAt: bornAt[c.connectionId] || Date.now(),
            }),
          );
        });
        if (JSON.stringify(out) !== JSON.stringify(cur)) setSetting("bankLinks", out);
        setServerSeen(true); // server confirmed the connection list this session
        // Server says ZERO bank connections → any bank-tagged rows still in the
        // ledger are orphans (e.g. resurrected by device sync from a disconnect
        // that predates tombstoning). Purge them WITH tombstones so they stay
        // gone on every device. Manual entries and plan history (no account tag,
        // no sf- prefix) are untouched.
        if (!out.some((l) => l.provider === "simplefin" || l.provider === "plaid")) {
          setData((d) => {
            const isBank = (e) => e && ((typeof e.id === "string" && e.id.indexOf("sf-") === 0) || e.account);
            if (
              !(d.txns || []).some(isBank) &&
              !(d.income || []).some(isBank) &&
              !Object.keys(d.sfMap || {}).length
            )
              return d;
            const remT = [],
              remI = [];
            const keep = (arr, bag) =>
              (arr || []).filter((e) => {
                if (isBank(e)) {
                  if (e.id) bag.push(e.id);
                  return false;
                }
                return true;
              });
            const txns = keep(d.txns, remT),
              income = keep(d.income, remI);
            const settings2 = {
              ...d.settings,
            };
            delete settings2.bankAnchor;
            delete settings2.savingsAnchor;
            const deleted = {
              txns: [...((d.deleted || {}).txns || []), ...remT.map(stone)].slice(-1e3),
              income: [...((d.deleted || {}).income || []), ...remI.map(stone)].slice(-1e3),
            };
            return {
              ...d,
              settings: settings2,
              txns,
              income,
              sfMap: {},
              sfSeen: {},
              sfHist: {},
              sfShas: {},
              deleted,
            };
          });
          setSfBal([]);
        }
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [settings.relayKeys]);
  // Manual refresh: clears the hourly throttle and re-runs the bank fetch.
  const [syncNonce, setSyncNonce] = useState(0);
  const retryRef = useRef({
    key: "",
    n: 0,
  }); // failed/pending sync auto-retry, capped
  const [bankSyncErr, setBankSyncErr] = useState("");
  const bankSyncNow = () => {
    try {
      localStorage.removeItem("stash.relay.lastSync");
      localStorage.removeItem("stash.relay.lastSyncSig");
    } catch (e) {}
    buzz(8);
    setSyncNonce((n) => n + 1);
  };
  // Relay (SimpleFIN) on-demand sync: when the app is open and there are live
  // relay connections, pull transactions + balances and feed them into the SAME
  // inbox state the GitHub SimpleFIN Action uses — so role auto-assignment,
  // silent auto-import, balance anchoring, and bank-truth mode all work
  // unchanged. Fetch happens only while the app is open (the privacy model);
  // the relay can't read anything on its own.
  useEffect(() => {
    // Both SimpleFIN and Plaid connections fetch through the same relay
    // endpoint (the Worker knows which provider each connection is), so one
    // client fetches for both.
    const P = window.BankProviderRelay;
    const conns = [
      ...new Set(
        (settings.bankLinks || [])
          .filter((l) => l.provider === "simplefin" || l.provider === "plaid")
          .map((l) => l.connectionId),
      ),
    ];
    if (!P || !conns.length) return;
    // Rate-limit: SimpleFIN caps how often you may pull, so fetch at most ONCE
    // PER HOUR. A persisted timestamp gates it across reloads and re-renders —
    // already-imported transactions/balances stay in the store, so a skipped
    // pull just shows the last sync. A change in the SET of connections (e.g. a
    // bank you just added) bypasses the gate so new banks sync immediately.
    // Stamp BEFORE fetching so a burst of re-renders can't slip extra calls in.
    const HOUR = 36e5;
    const sig = conns.slice().sort().join(",");
    let lastSync = 0,
      lastSig = "";
    try {
      lastSync = +localStorage.getItem("stash.relay.lastSync") || 0;
      lastSig = localStorage.getItem("stash.relay.lastSyncSig") || "";
    } catch (e) {}
    // No balance anchor (fresh device, post-cleanup) = the Home numbers are
    // dark until a sync lands — bypass the hourly gate so they heal now.
    const needAnchor = !(settings.bankAnchor && settings.bankAnchor.cents != null);
    if (!needAnchor && sig === lastSig && Date.now() - lastSync < HOUR) return;
    try {
      localStorage.setItem("stash.relay.lastSync", String(Date.now()));
      localStorage.setItem("stash.relay.lastSyncSig", sig);
    } catch (e) {}
    // After an older build erased a bank's entries, read back as far as the bank
    // allows. Once per connection.
    const deep = {},
      purged = CR.purgeTime(data);
    if (purged)
      (settings.bankLinks || []).forEach((l) => {
        if (l.provider === "plaid" && localStorage.getItem("stash.deep." + l.connectionId) !== String(purged)) deep[l.connectionId] = 1;
      });
    let live = true;
    Promise.all(
      conns.map((cid) =>
        P.fetchTransactions(cid, deep[cid] ? I.addDays(TODAY, -364) : void 0)
          .then((r) => ({
            cid,
            r,
          }))
          .catch((e) => ({
            cid,
            r: {
              transactions: [],
              balances: [],
              institutions: [],
            },
            err: String((e && e.message) || e),
          })),
      ),
    ).then((all) => {
      if (!live) return;
      // Surface fetch failures — a failed pull must never masquerade as a
      // successful sync (the throttle stamp is written before fetching).
      // And a failed or still-preparing pull must NOT stay throttled for an
      // hour: rewind the stamp and retry with backoff (3 tries), so a fresh
      // connection heals itself without a manual "Sync now". Plaid returns
      // "product not ready" for a minute after linking — the relay reports
      // that as {pending:true}, which is progress, not an error.
      const bad = all.find((x) => x.err);
      const pend = !bad && all.some((x) => x.r && x.r.pending);
      if (bad || pend) {
        const key = conns.slice().sort().join(",");
        const rr = retryRef.current;
        if (rr.key !== key) {
          rr.key = key;
          rr.n = 0;
        }
        if (rr.n < 3) {
          try {
            localStorage.removeItem("stash.relay.lastSync");
          } catch (e) {}
          const delay = [7e3, 2e4, 6e4][rr.n];
          rr.n += 1;
          setTimeout(() => {
            if (live) setSyncNonce((n) => n + 1);
          }, delay);
        }
      } else {
        retryRef.current = {
          key: "",
          n: 0,
        };
      }
      setBankSyncErr(bad ? bad.err : pend ? "__preparing__" : "");
      // Cross-provider dedupe: the SAME account connected through BOTH Plaid
      // and SimpleFIN (matched by mask, else normalized name) must not count
      // twice. Plaid's feed wins (it carries categories); the SimpleFIN copy
      // of that account is dropped — rows, balances, and its slot on the
      // card — before anything merges.
      const provByCid = {};
      (settings.bankLinks || []).forEach((l) => {
        if (l.connectionId) provByCid[l.connectionId] = l.provider;
      });
      const norm = (s) =>
        String(s || "")
          .toLowerCase()
          .replace(/[^a-z0-9]/g, "");
      const plaidMask = {},
        plaidName = {};
      all.forEach(({ cid, r }) => {
        if (provByCid[cid] !== "plaid") return;
        (r.institutions || []).forEach((g) =>
          (g.accounts || []).forEach((a) => {
            if (a && a.mask) plaidMask[a.mask] = 1;
            if (a && a.name) plaidName[norm(a.name)] = 1;
          }),
        );
      });
      if (Object.keys(plaidMask).length || Object.keys(plaidName).length) {
        all.forEach((one) => {
          if (provByCid[one.cid] === "plaid") return;
          const maskByName = {};
          (one.r.institutions || []).forEach((g) =>
            (g.accounts || []).forEach((a) => {
              if (a && a.name) maskByName[a.name] = a.mask || null;
            }),
          );
          const dup = (name) => {
            const m = maskByName[name];
            return !!((m && plaidMask[m]) || plaidName[norm(name)]);
          };
          one.r = {
            ...one.r,
            transactions: (one.r.transactions || []).filter((t) => !(t && t.account && dup(t.account))),
            balances: (one.r.balances || []).filter((b) => !(b && b.account && dup(b.account))),
            institutions: (one.r.institutions || [])
              .map((g) => ({
                ...g,
                accounts: (g.accounts || []).filter((a) => !(a && a.name && dup(a.name))),
              }))
              .filter((g) => (g.accounts || []).length),
          };
        });
      }
      const txns = [],
        bals = [],
        freshByConn = {};
      all.forEach(({ cid, r }) => {
        (r.transactions || []).forEach((t) => txns.push(t));
        (r.balances || []).forEach((b) => bals.push(b));
        if (deep[cid] && (r.transactions || []).length && !r.pending) localStorage.setItem("stash.deep." + cid, String(purged));
        if (r.institutions && r.institutions.length) freshByConn[cid] = r.institutions;
      });
      if (txns.length)
        setInbox((prev) => {
          const byId = {};
          (prev || []).forEach((r) => {
            if (r && r.id) byId[r.id] = r;
          });
          txns.forEach((r) => {
            if (r && r.id) byId[r.id] = r;
          });
          return Object.keys(byId).map((k) => byId[k]);
        });
      if (bals.length)
        setSfBal((prev) => {
          const byAcct = {};
          (prev || []).forEach((b) => {
            if (b && b.account) byAcct[b.account] = b;
          });
          bals.forEach((b) => {
            if (b && b.account) byAcct[b.account] = b;
          });
          return Object.keys(byAcct).map((k) => byAcct[k]);
        });
      // Self-heal the card list: rebuild simplefin cards from the live
      // institution grouping so a bank whose data appears later shows up
      // (and account lists stay current). Only write if something changed.
      if (Object.keys(freshByConn).length) {
        const cur = settings.bankLinks || [];
        const out = [],
          handled = {};
        cur.forEach((l) => {
          if ((l.provider === "simplefin" || l.provider === "plaid") && freshByConn[l.connectionId]) {
            if (handled[l.connectionId]) return;
            handled[l.connectionId] = 1;
            const groups = freshByConn[l.connectionId];
            groups.forEach((g, i) =>
              out.push({
                id: l.connectionId + (groups.length > 1 ? "::" + i : ""),
                connectionId: l.connectionId,
                provider: l.provider,
                readOnly: true,
                institution: g.institution,
                accounts: g.accounts || [],
                connectedAt: l.connectedAt || Date.now(),
              }),
            );
          } else out.push(l);
        });
        if (JSON.stringify(out) !== JSON.stringify(cur)) setSetting("bankLinks", out);
      }
    });
    return () => {
      live = false;
    };
  }, [settings.bankLinks, syncNonce]);
  const inboxNew = useMemo(() => {
    if (!inbox || !inbox.length) return [];
    const seen = data.sfSeen || {};
    const lost = CR.lost(data, inbox); // erased by an older build, not by the person
    const roles = data.sfMap || {};
    // savings/ignored accounts contribute their BALANCE only — offering
    // their transactions would double-count transfers.
    // PENDING rows are held back on purpose: a pending charge can change its
    // amount or its id when it posts (double-counting), or be dropped entirely
    // (a hotel/gas hold that never clears → a phantom charge). We wait for the
    // posted row. Balance-delta auto-ledger still reflects the held funds.
    // Rows from accounts that belong to no CURRENT connection are never
    // offered — stale/disconnected-account leftovers must not re-import.
    const liveNames = {};
    (settings.bankLinks || []).forEach((l) => {
      if (l.provider === "simplefin" || l.provider === "plaid")
        (l.accounts || []).forEach((a) => {
          if (a && a.name) liveNames[a.name] = 1;
        });
    });
    const gateLive = Object.keys(liveNames).length > 0;
    return inbox.filter(
      (r) =>
        r &&
        r.id &&
        r.date &&
        r.cents > 0 &&
        !r.pending &&
        (!gateLive || !r.account || liveNames[r.account]) &&
        roles[r.account] !== "save" &&
        roles[r.account] !== "ignore" &&
        roles[r.account] !== "credit" &&
        (!seen["sf-" + r.id] || lost[r.id]) &&
        !txnsRaw.some((t) => t.id === "sf-" + r.id) &&
        !incomeRaw.some((e) => e.id === "sf-" + r.id),
    );
  }, [inbox, data.sfSeen, data.sfMap, data.deleted, txnsRaw, incomeRaw, settings.bankLinks]);
  // zero-touch: new accounts assign their own role by name (savings-ish
  // names, e.g. "Chime Savings"/"Fidelity", pool into Savings; the rest is
  // In the bank), then bank-role rows auto-import with guessed categories
  // and transfer detection. Data flows in silently; goals, plans, and
  // settings stay human. Everything imported remains editable in Activity,
  // and roles can be overridden in Settings.
  useEffect(() => {
    const known = data.sfMap || {};
    // Only assign roles for accounts that belong to a CURRENT connection —
    // lingering inbox rows from stale/disconnected accounts must not
    // resurrect their roles (that re-opens the door the sweep just closed).
    const liveNames = {};
    (settings.bankLinks || []).forEach((l) => {
      if (l.provider === "simplefin" || l.provider === "plaid")
        (l.accounts || []).forEach((a) => {
          if (a && a.name) liveNames[a.name] = 1;
        });
    });
    const gateLive = Object.keys(liveNames).length > 0;
    const names = {};
    (sfBal || []).forEach((b) => {
      if (b && b.account) names[b.account] = 1;
    });
    (inbox || []).forEach((r) => {
      if (r && r.account) names[r.account] = 1;
    });
    const adds = {};
    Object.keys(names).forEach((a) => {
      if (gateLive && !liveNames[a]) return;
      // Only spendable cash/checking counts as "In the bank". Loans/mortgages
      // are liabilities (ignore); credit cards are their own bucket; savings,
      // money-market, CD, and investment/retirement accounts pool into Savings.
      // the live connection's own typing (worker plaidKind: credit/save/bank)
      // beats name guessing — Plaid names every Chime account "Chime account",
      // so names alone can't tell the Credit Builder from checking.
      const kindByName = {};
      (settings.bankLinks || []).forEach((l) =>
        (l.accounts || []).forEach((ac) => {
          if (ac && ac.name && ac.kind) kindByName[ac.name] = ac.kind;
        }),
      );
      // some banks list a pension as plain cash and it is not money to spend
      const later = SL.isLater(a, (settings.later || {}).accts);
      if (known[a] === "bank" && later) adds[a] = "save";
      if (!known[a])
        adds[a] =
          kindByName[a] === "credit"
            ? "credit"
            : later
            ? "save"
            : kindByName[a] === "save"
              ? "save"
              : /\b(loan|mortgage|student|heloc|auto\s*loan)\b/i.test(a)
                ? "ignore"
                : /credit|builder/i.test(a) || CR.isCard(a)
                  ? "credit"
                  : /saving|money\s*market|money\s*mkt|\bmmkt\b|\bcd\b|fidelity|invest|brokerage|\b401k?\b|\bira\b|roth|\bhsa\b|retire|vanguard/i.test(
                        a,
                      )
                    ? "save"
                    : "bank";
    });
    if (Object.keys(adds).length) {
      setData((d) => ({
        ...d,
        sfMap: {
          ...(d.sfMap || {}),
          ...adds,
        },
      }));
      return;
    }
    if (!inboxNew.length) return;
    const R = window.BudgetReceipt;
    // Plaid's personal-finance category (pfc) names the movement directly, so
    // it flags transfers reliably in BOTH directions (money leaving OR entering
    // the account) — a self-transfer counted as income would otherwise inflate
    // deposits. SimpleFIN has no category: fall back to conservative label
    // matching on the spend side only (never reclassify a deposit as a transfer
    // from its label alone — that risks silently dropping a real paycheck).
    // pfc → app category is only a FALLBACK behind merchant matching, which is
    // usually more specific (e.g. a grocery store → gro, not just FOOD_AND_DRINK).
    // LOAN_PAYMENTS (card/loan payments) are SPENDING in this app's model —
    // money that left your life — so they map to bills, not transfer.
    const PFC_CAT = {
      FOOD_AND_DRINK: "dine",
      TRANSPORTATION: "trans",
      TRAVEL: "vac",
      RENT_AND_UTILITIES: "util",
      LOAN_PAYMENTS: "bills",
    };
    importInbox(
      inboxNew.map((r) => {
        const pfc = String(r.pfc || "");
        const xferPfc = /^(TRANSFER_IN|TRANSFER_OUT)/.test(pfc);
        const xv = (data.xferMap || {})[normXfer(r.label)];
        // Rules, strongest first: (1) the user's learned classification;
        // (2) SAVE-hints — round-ups/auto-saves count as OUT but route to the
        // savings category; (3) SPEND-hints — P2P to people, ATM/withdrawals,
        // direct-debit/ACH pulls, card payments are spending even when Plaid or
        // the label says "transfer"; (4) PFC/label transfer detection.
        // Chime Credit Builder's internal monthly sweep ("Card Payment from
        // Secured Account") is the card paying itself from the secured deposit —
        // that money already left checking as funding transfers. Never spending.
        const securedSweep = /payment from secured/i.test(r.label || "");
        const spendHint =
          !securedSweep &&
          /\b(zelle|venmo|cash ?app|paypal|apple cash|pay anyone|pay friends|western union|moneygram|atm|withdrawal|withdraw|cash out|direct debit|ach debit|dda debit|bill ?pay|credit builder|card payment|credit card|secured card)\b/i.test(
            r.label || "",
          );
        const saveHint =
          r.kind === "spend" &&
          /\b(round ?up|save when you get paid|auto ?save)\b|transfer to .*sav/i.test(r.label || "");
        const isXfer = xv
          ? xv === "transfer"
          : securedSweep
            ? true
            : r.kind === "spend"
              ? !spendHint &&
                !saveHint &&
                (xferPfc ||
                  /\b(transfer|xfer|to checking|internal transfer|wire transfer|fidelity|vanguard|robinhood|coinbase)\b/i.test(
                    r.label || "",
                  ))
              : xferPfc || /\b(transfer|xfer)\b/i.test(r.label || "");
        const kind = isXfer ? "transfer" : r.kind;
        const savC = (categories.find((c) => c.class === "SAVING") || {}).id;
        const cat =
          kind === "spend"
            ? saveHint && savC
              ? savC
              : (R && R.guessCategory(r.label, categories, merchantMap)) ||
                (categories.some((c) => c.id === PFC_CAT[pfc]) ? PFC_CAT[pfc] : "") ||
                ""
            : "";
        return {
          ...r,
          kind,
          categoryId: cat,
        };
      }),
      [],
    );
  }, [sfBal, inbox, inboxNew, data.sfMap, settings.bankLinks]);
  // Purchases on a connected credit card. They are stored apart from bank rows
  // (see credit.js) and CR.view makes them count.
  useEffect(() => {
    if (!inbox || !inbox.length || !cards.length) return;
    const on = {},
      have = {},
      seen = data.sfSeen || {},
      R = window.BudgetReceipt,
      PFC = { FOOD_AND_DRINK: "dine", TRANSPORTATION: "trans", TRAVEL: "vac", RENT_AND_UTILITIES: "util", BANK_FEES: "bills" };
    cards.forEach((c) => (on[c.name] = 1));
    txnsRaw.forEach((t) => (have[t.id] = 1));
    const lost = CR.lost(data, inbox);
    const rows = inbox.filter((r) => r && r.id && r.date && r.cents > 0 && !r.pending && on[r.account] && !have["sf-" + r.id] && (!seen["sf-" + r.id] || lost[r.id]));
    if (!rows.length) return;
    const add = rows.map((r) => {
      const pfc = PFC[r.pfc];
      return CR.row(r, (R && R.guessCategory(r.label, categories, merchantMap)) || (categories.some((c) => c.id === pfc) ? pfc : ""), Date.now());
    });
    setData((d) => {
      const ids = {},
        sfSeen = { ...(d.sfSeen || {}) };
      d.txns.forEach((t) => (ids[t.id] = 1));
      add.forEach((t) => (sfSeen[t.id] = 1));
      return { ...d, sfSeen, txns: [...d.txns, ...add.filter((t) => !ids[t.id])] };
    });
  }, [inbox, cards, txnsRaw, data.sfSeen, data.deleted, categories, merchantMap, setData]);
  // Say so once when entries an older build erased come back.
  const lostNow = useMemo(() => Object.keys(CR.lost(data, (inbox || []).filter((r) => r && (data.sfMap || {})[r.account] === "bank"))).length, [inbox, data.sfSeen, data.sfMap, data.deleted, txnsRaw]);
  const lostMost = useRef(0);
  useEffect(() => {
    if (lostNow) lostMost.current = Math.max(lostMost.current, lostNow);
    else if (lostMost.current) {
      say("We brought back " + lostMost.current + (lostMost.current === 1 ? " bank entry" : " bank entries") + " that went missing.");
      lostMost.current = 0;
    }
  }, [lostNow]);
  // source-of-truth: mapped balances auto-apply as anchors whenever the
  // bank reports something newer than what we hold
  useEffect(() => {
    if (!sfBal || !sfBal.length) return;
    const roles = data.sfMap || {};
    // Only count accounts that are STILL connected (present in a current
    // bankLink). Disconnecting a bank drops its accounts here, so the anchor
    // falls to reflect what's actually linked. Names come from the same relay
    // account, so they match.
    const live = {};
    (settings.bankLinks || []).forEach((l) =>
      (l.accounts || []).forEach((a) => {
        if (a && a.name) live[a.name] = 1;
      }),
    );
    const gate = Object.keys(live).length > 0;
    let bank = 0,
      bankTs = 0,
      haveBank = false;
    let save = 0,
      saveInv = 0, // the invested part
      later = 0, // retirement accounts, still inside save and saveInv
      laterInv = 0,
      names = [],
      list = [], // [account, cents] so the app can show what is in the total
      saveNow = false, // is there an account that is not for later?
      saveTs = 0,
      haveSave = false;
    const accts = (settings.later || {}).accts;
    const owedWas = settings.cardOwed || {},
      owed = { ...owedWas };
    sfBal.forEach((b) => {
      if (!b || !b.account) return;
      if (gate && !live[b.account]) return; // skip disconnected accounts
      const cents = C.parseDollars(String(b.balance));
      if (cents == null) return;
      const ts = (+b.date || 0) * 1000;
      if (roles[b.account] === "credit") {
        const o = CR.owedIn(b, cents);
        if (o != null && ts >= ((owedWas[b.account] || {})._ts || 0)) owed[b.account] = { cents: o, _ts: ts };
      }
      if (roles[b.account] === "bank") {
        haveBank = true;
        bank += cents;
        bankTs = Math.max(bankTs, ts);
      }
      if (roles[b.account] === "save") {
        haveSave = true;
        save += cents;
        list.push([b.account, cents]);
        const inv = cents > 0 && PL.investAccount(b.account);
        if (inv) saveInv += cents;
        if (SL.isLater(b.account, accts)) {
          names.push(b.account);
          if (cents > 0) later += cents;
          if (inv) laterInv += cents;
        } else saveNow = true;
        saveTs = Math.max(saveTs, ts);
      }
    });
    const iso = (ts) => {
      const dd = new Date(ts),
        p = (n) => String(n).padStart(2, "0");
      return dd.getFullYear() + "-" + p(dd.getMonth() + 1) + "-" + p(dd.getDate());
    };
    list.sort((x, y) => (x[0] < y[0] ? -1 : 1));
    const curB = settings.bankAnchor || {},
      curS = data.settings.savingsAnchor || {};
    // update on a newer reading OR when the live total changed (e.g. a
    // disconnect lowered it) — so the balance never stays stuck high.
    const upB = haveBank && (bankTs > (curB._ts || 0) || bank !== curB.cents);
    const upS = haveSave && (saveTs > (curS._ts || 0) || save !== curS.cents || saveInv !== (curS.inv || 0) || later !== (curS.later || 0) || names.join() !== (curS.names || []).join() || JSON.stringify(list) !== JSON.stringify(curS.list || []));
    const upC = Object.keys(owed).some((n) => (owedWas[n] || {}).cents !== owed[n].cents);
    if (!upB && !upS && !upC) return;
    setData((d) => ({
      ...d,
      settings: {
        ...d.settings,
        ...(upC ? { cardOwed: owed } : {}),
        ...(upB
          ? {
              bankAnchor: {
                cents: bank,
                asOf: iso(bankTs || Date.now()),
                _ts: Math.max(bankTs, curB._ts || 0),
              },
            }
          : {}),
        ...(upS
          ? {
              savingsAnchor: {
                cents: save,
                inv: saveInv,
                list,
                ...(names.length ? { later, laterInv, names, only: saveNow ? 0 : 1 } : {}),
                asOf: iso(saveTs || Date.now()),
                _ts: Math.max(saveTs, curS._ts || 0),
              },
            }
          : {}),
      },
    }));
  }, [sfBal, data.sfMap, settings.bankLinks, settings.bankAnchor, data.settings.savingsAnchor, settings.later, settings.cardOwed, setData]);
  // Balance history: each nightly pull is a commit — git history of the
  // inbox file is a day-by-day balance series. Ingest unseen commits into
  // data.sfHist { "YYYY-MM-DD": { bank, save } } (synced, capped).
  useEffect(() => {
    if (!syncCfg || !syncCfg.enabled || !syncCfg.repo || !syncCfg.token) return;
    const roles = data.sfMap || {};
    if (!Object.keys(roles).length) return;
    let live = true;
    const H = {
      "Authorization": "Bearer " + syncCfg.token,
      "Accept": "application/vnd.github+json",
    };
    const iso = (ts) => {
      const dd = new Date(ts),
        p = (n) => String(n).padStart(2, "0");
      return dd.getFullYear() + "-" + p(dd.getMonth() + 1) + "-" + p(dd.getDate());
    };
    fetch("https://api.github.com/repos/" + syncCfg.repo + "/commits?path=simplefin-inbox.json&per_page=40", {
      headers: H,
    })
      .then((r) => (r.ok ? r.json() : []))
      .then((commits) => {
        if (!live || !Array.isArray(commits)) return;
        const seen = data.sfShas || {};
        const todo = commits.filter((c) => c && c.sha && !seen[c.sha]).slice(0, 12);
        if (!todo.length) return;
        return Promise.all(
          todo.map((c) =>
            fetch(
              "https://api.github.com/repos/" + syncCfg.repo + "/contents/simplefin-inbox.json?ref=" + c.sha,
              {
                headers: H,
              },
            )
              .then((r) => (r.ok ? r.json() : null))
              .then((j) => {
                if (!j || !j.content) return null;
                try {
                  return {
                    sha: c.sha,
                    parsed: JSON.parse(atob(j.content.replace(/\n/g, ""))),
                  };
                } catch (e) {
                  return null;
                }
              })
              .catch(() => null),
          ),
        ).then((list) => {
          if (!live) return;
          const hist = {},
            shas = {};
          (list || []).forEach((it) => {
            if (!it) return;
            shas[it.sha] = 1;
            let bank = 0,
              save = 0,
              ts = 0,
              hb = false,
              hs = false;
            (it.parsed.balances || []).forEach((b) => {
              if (!b || !b.account) return;
              const cents = C.parseDollars(String(b.balance));
              if (cents == null) return;
              ts = Math.max(ts, (+b.date || 0) * 1000);
              if (roles[b.account] === "bank") {
                hb = true;
                bank += cents;
              }
              if (roles[b.account] === "save") {
                hs = true;
                save += cents;
              }
            });
            if (ts && (hb || hs)) {
              const day = iso(ts);
              if (!hist[day] || ts >= hist[day]._ts)
                hist[day] = {
                  bank: hb ? bank : null,
                  save: hs ? save : null,
                  _ts: ts,
                };
            }
          });
          if (!Object.keys(shas).length) return;
          setData((d) => {
            const merged = {
              ...(d.sfHist || {}),
              ...hist,
            };
            const days = Object.keys(merged).sort();
            const keep = {};
            days.slice(-120).forEach((k) => (keep[k] = merged[k]));
            return {
              ...d,
              sfShas: {
                ...(d.sfShas || {}),
                ...shas,
              },
              sfHist: keep,
            };
          });
        });
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [syncCfg, data.sfMap, data.sfShas, setData]);
  // Auto-ledger: derive each day's spending and deposits from balance
  // deltas. A drop in the bank = that day's spending, categorized from the
  // day's round-up merchants (even split, labeled est.); a rise = a deposit.
  // Derived ids start "sf-" so anchors never double-count them, and a
  // deleted day stays deleted (tombstones honored).
  useEffect(() => {
    const hist = data.sfHist || {};
    const days = Object.keys(hist).sort();
    if (days.length < 2) return;
    const roles = data.sfMap || {};
    const R = window.BudgetReceipt;
    const byDay = {};
    (inbox || []).forEach((r) => {
      if (!r || !r.date || r.kind !== "income" || roles[r.account] === "bank") return;
      const m = /^round ?up from (.+)$/i.exec(r.label || "");
      const o = (byDay[r.date] = byDay[r.date] || {
        merch: [],
        inflow: 0,
      });
      o.inflow += r.cents;
      if (m) o.merch.push(m[1].trim());
    });
    const deadTx = (data.deleted || {}).txns || [];
    const deadIn = (data.deleted || {}).income || [];
    const now = Date.now();
    const addT = [],
      addI = [];
    // this month's materialized bills not yet matched to a real withdrawal
    // (still sitting on the 1st) — largest first, so each aligns to the day
    // its payment actually cleared the balance
    const firstDay = CURRENT_MONTH + "-01";
    const openBills = txnsRaw
      .filter((t) => String(t.id).startsWith("recbill-") && t.date === firstDay && !t._matched)
      .map((t) => ({
        id: t.id,
        amt: Math.abs(t.amount),
      }))
      .sort((a, b) => b.amt - a.amt);
    const claimedBill = {},
      billUpdates = {};
    for (let k = 1; k < days.length; k++) {
      const day = days[k],
        prev = days[k - 1];
      if (day >= TODAY) continue;
      if (hist[day].bank == null || hist[prev].bank == null) continue;
      const sid = "sf-d-" + day,
        iid = "sf-i-" + day;
      if (txnsRaw.some((t) => String(t.id).startsWith(sid)) || incomeRaw.some((e) => e.id === iid)) continue;
      if (deadTx.some((x) => x.startsWith(sid)) || deadIn.some((x) => x.startsWith(iid))) continue;
      const delta = hist[day].bank - hist[prev].bank;
      const dayInfo = byDay[day] || {
        merch: [],
        inflow: 0,
      };
      if (delta < 0) {
        // both truths: whatever's already logged that day explains part of
        // the drop; then match any open bills to THIS withdrawal day so a
        // bill and its bank withdrawal never double-count
        const explained = txnsRaw.reduce(
          (s, t) =>
            !t.isTransfer &&
            t.date === day &&
            !String(t.id).startsWith("sf-d-") &&
            !(String(t.id).startsWith("recbill-") && t.date === firstDay)
              ? s + Math.abs(t.amount)
              : s,
          0,
        );
        let remaining = Math.max(0, -delta - dayInfo.inflow - explained);
        openBills.forEach((bl) => {
          if (!claimedBill[bl.id] && bl.amt <= remaining + 200) {
            claimedBill[bl.id] = 1;
            billUpdates[bl.id] = day;
            remaining = Math.max(0, remaining - bl.amt);
          }
        });
        const spendC = remaining;
        if (!spendC) continue;
        if (dayInfo.merch.length) {
          const per = Math.floor(spendC / dayInfo.merch.length);
          let rem = spendC - per * dayInfo.merch.length;
          dayInfo.merch.forEach((mName, j) => {
            const cat = R ? R.guessCategory(mName, categories, merchantMap) : null;
            addT.push({
              id: sid + "-" + j,
              date: day,
              amount: per + (j === 0 ? rem : 0),
              categoryId: cat || "gen",
              merchant: mName + " (est.)",
              _m: now,
            });
          });
        } else {
          addT.push({
            id: sid + "-0",
            date: day,
            amount: spendC,
            categoryId: "gen",
            merchant: "Card spending",
            _m: now,
          });
        }
      } else if (delta > 0) {
        addI.push({
          id: iid,
          date: day,
          amount: delta + dayInfo.inflow,
          source: "Deposit (bank)",
          _m: now,
        });
      }
    }
    if (!addT.length && !addI.length && !Object.keys(billUpdates).length) return;
    setData((d) => ({
      ...d,
      txns: [
        ...d.txns.map((t) =>
          billUpdates[t.id]
            ? {
                ...t,
                date: billUpdates[t.id],
                _matched: 1,
              }
            : t,
        ),
        ...addT,
      ],
      income: [...d.income, ...addI],
    }));
  }, [data.sfHist, inbox, txnsRaw, incomeRaw, data.sfMap, categories, merchantMap, setData]);
  const importInbox = (chosen, dismissedIds, mapping) =>
    setData((d) => {
      const txns2 = [...d.txns],
        income2 = [...d.income];
      const map = {
        ...(d.merchantMap || {}),
      };
      const seen2 = {
        ...(d.sfSeen || {}),
      };
      chosen.forEach((r) => {
        const id = "sf-" + r.id;
        seen2[id] = 1;
        // tag with the source account so disconnecting a bank can remove its data
        if (r.kind === "income")
          income2.push({
            id,
            date: r.date,
            amount: r.cents,
            source: r.label || "Deposit",
            account: r.account || null,
            _m: Date.now(),
          });
        else {
          txns2.push({
            id,
            date: r.date,
            amount: r.kind === "refund" ? -r.cents : r.cents,
            categoryId: r.kind === "transfer" ? null : r.categoryId || "gen",
            merchant: r.label || "",
            account: r.account || null,
            _m: Date.now(),
            ...(r.kind === "transfer"
              ? {
                  isTransfer: 1,
                }
              : {}),
          });
          if (r.kind !== "transfer") learn(map, r.label, r.categoryId);
        }
      });
      (dismissedIds || []).forEach((rid) => {
        seen2["sf-" + rid] = 1;
      });
      return {
        ...d,
        txns: txns2,
        income: income2,
        merchantMap: map,
        sfSeen: seen2,
        sfMap: {
          ...(d.sfMap || {}),
          ...(mapping || {}),
        },
      };
    });
  // Disconnect a bank AND remove the income/spending/savings it brought in.
  // Per-account for the accounts that connection covered (tagged at import);
  // if it was the LAST live connection, clear all bank-imported data + anchors
  // so nothing orphaned lingers (also catches older untagged entries).
  const [serverSeen, setServerSeen] = useState(false);
  // Diagnostic report — the month's ledger exactly as the app sees it, with
  // per-row provenance and flags, so "the numbers are wrong" is debuggable
  // against ground truth. Stays on-device unless the user shares it.
  const makeDiag = () => {
    const m = CURRENT_MONTH;
    const L = [];
    L.push("IN MY STASH DIAGNOSTIC · build " + BUILD_ID + " · " + m + " · " + new Date().toISOString());
    const links = (settings.bankLinks || []).map(
      (l) =>
        l.provider + ":" + (l.accounts || []).map((a) => a.name + (a.mask ? "··" + a.mask : "")).join("/"),
    );
    L.push("connections: " + (links.join(" | ") || "none"));
    L.push("roles: " + JSON.stringify(data.sfMap || {}));
    const ds = deviceSyncStatus();
    L.push(
      "device sync: " +
        (ds.on ? (ds.at ? "last ok " + new Date(ds.at).toISOString() : "never ok") + (ds.err ? " · last error: " + ds.err : "") : "off"),
    );
    L.push("anchor: " + JSON.stringify(settings.bankAnchor || null));
    const flg = (x) =>
      [x.isTransfer ? "XFER" : "", x.billCovered ? "COVERED" : "", x.xferExempt ? "PINNED" : ""]
        .filter(Boolean)
        .join(",");
    const row = (x, lab) =>
      "  " +
      x.date +
      "  " +
      (x.amount / 100).toFixed(2).padStart(9) +
      "  [" +
      (x.account || (String(x.id).startsWith("rec") ? "PLAN" : "manual")) +
      "] " +
      (lab || "") +
      (x.categoryId ? " cat=" + x.categoryId : "") +
      (flg(x) ? " {" + flg(x) + "}" : "") +
      "  id=" +
      String(x.id).slice(0, 24);
    const inMo = (x) => C.monthOf(x.date) === m;
    const del = data.deleted || {};
    const plainSf = (l) =>
      (l || []).filter((x) => String(x).indexOf("sf-") === 0 && String(x).indexOf("@") < 0).length;
    L.push(
      "deleted: txns=" +
        (del.txns || []).length +
        " (plainSf " +
        plainSf(del.txns) +
        ") · income=" +
        (del.income || []).length +
        " (plainSf " +
        plainSf(del.income) +
        ")",
    );
    L.push(
      "sfSeen: " + Object.keys(data.sfSeen || {}).length + " · migRecovAt: " + (data.migRecovAt || "never"),
    );
    let thr = "?";
    try {
      thr =
        (localStorage.getItem("stash.relay.lastSync") || "none") +
        " sig=" +
        (localStorage.getItem("stash.relay.lastSyncSig") || "none");
    } catch (e) {}
    L.push("throttle: " + thr);
    L.push("lastFetchError: " + (bankSyncErr || "none"));
    L.push("sfBal: " + JSON.stringify((sfBal || []).map((b) => b.account + "=" + b.balance)));
    L.push("inbox: " + (inbox || []).length + " rows; first 5:");
    (inbox || []).slice(0, 5).forEach((r) =>
      L.push(
        "  " +
          JSON.stringify({
            id: String(r.id).slice(0, 14),
            acct: r.account,
            date: r.date,
            cents: r.cents,
            kind: r.kind,
            pending: !!r.pending,
            label: String(r.label || "").slice(0, 30),
          }),
      ),
    );
    L.push("xferMap: " + JSON.stringify(data.xferMap || {}));
    L.push("");
    L.push("== INCOME counted (sum feeds 'in') ==");
    let tIn = 0;
    income
      .filter((e) => inMo(e) && !e.isTransfer)
      .forEach((e) => {
        tIn += e.amount;
        L.push(row(e, e.source));
      });
    L.push("  TOTAL IN = " + (tIn / 100).toFixed(2));
    L.push("== INCOME excluded as transfers ==");
    income.filter((e) => inMo(e) && e.isTransfer).forEach((e) => L.push(row(e, e.source)));
    L.push("");
    L.push("== OUT counted (sum feeds 'out') ==");
    let tOut = 0;
    txns
      .filter((t) => inMo(t) && !t.isTransfer && !t.billCovered)
      .forEach((t) => {
        tOut += t.amount;
        L.push(row(t, t.merchant));
      });
    L.push("  TOTAL OUT = " + (tOut / 100).toFixed(2));
    L.push("== OUT excluded as transfers ==");
    txns.filter((t) => inMo(t) && t.isTransfer).forEach((t) => L.push(row(t, t.merchant)));
    L.push("== plan instances covered by a bank payment ==");
    txns.filter((t) => inMo(t) && t.billCovered).forEach((t) => L.push(row(t, t.merchant)));
    return L.join("\n");
  };
  window.__diagReport = makeDiag;
  const disconnectBank = (link) => {
    const cid = link.connectionId;
    const allLinks = (data.settings && data.settings.bankLinks) || [];
    // An account another connection still covers keeps everything it has.
    const names = CR.only(allLinks, cid);
    const lastConn =
      allLinks.filter((l) => l.connectionId !== cid && (l.provider === "simplefin" || l.provider === "plaid"))
        .length === 0;
    const P = window.BankProviderRelay;
    if (P && P.disconnect) P.disconnect(cid).catch(() => {});
    setData((d) => {
      const isBank = (e) => e && typeof e.id === "string" && e.id.indexOf("sf-") === 0;
      const drop = (e) => (lastConn ? isBank(e) : e && names[e.account || e.card]);
      const removedTx = [],
        removedInc = [];
      const keep = (arr, bag) =>
        (arr || []).filter((e) => {
          if (drop(e)) {
            if (e && e.id) bag.push(e.id);
            return false;
          }
          return true;
        });
      const txns = keep(d.txns, removedTx),
        income = keep(d.income, removedInc);
      const sfMap = lastConn
        ? {}
        : (() => {
            const m = {
              ...(d.sfMap || {}),
            };
            Object.keys(names).forEach((n) => delete m[n]);
            return m;
          })();
      const sfSeen = {
        ...(d.sfSeen || {}),
      };
      removedTx.concat(removedInc).forEach((id) => delete sfSeen[id]);
      const settings = {
        ...d.settings,
        bankLinks: (d.settings.bankLinks || []).filter((x) => x.connectionId !== cid),
      };
      if (lastConn) {
        delete settings.bankAnchor;
        delete settings.savingsAnchor;
      }
      if (settings.cardOwed) settings.cardOwed = Object.fromEntries(Object.entries(settings.cardOwed).filter(([n]) => !lastConn && !names[n]));
      // Tombstone every purged row — without these, the E2E device sync merges
      // the other device's copy straight back and the data resurrects.
      const deleted = {
        txns: [...((d.deleted || {}).txns || []), ...removedTx.map(stone)].slice(-1e3),
        income: [...((d.deleted || {}).income || []), ...removedInc.map(stone)].slice(-1e3),
      };
      return {
        ...d,
        settings,
        txns,
        income,
        sfMap,
        sfSeen,
        deleted,
      };
    });
    setSfBal((prev) => (lastConn ? [] : (prev || []).filter((b) => !(b && names[b.account]))));
  };
  // RECOVERY (one-shot): an earlier provider-switch purge erased the whole
  // bank history and left merge-proof tombstones that killed every re-import.
  // If the ledger has NO bank-tagged rows but dozens of plain sf- tombstones,
  // clear them (user's own timestamped deletes are kept), clear seen-markers,
  // and force an immediate sync so the feed repopulates. The one row the user
  // deleted by hand (the secured sweep) re-imports as an excluded transfer
  // and can be re-deleted once.
  useEffect(() => {
    // Race-proof + re-armable: the erased state can RECUR (another device's
    // snapshot unions the poisoned tombstones back in), so this never
    // permanently disarms — it fires whenever the erased signature appears,
    // rate-limited so two out-of-date devices can't thrash. No flag is set
    // on healthy skips (the old design disarmed forever if a freshly-fetched
    // row happened to exist at first check — the race that kept one device
    // empty).
    const links = (settings.bankLinks || []).some(
      (l) => l.provider === "simplefin" || l.provider === "plaid",
    );
    if (!links) return;
    const hasBankRows =
      (data.txns || []).some((e) => e && e.account) || (data.income || []).some((e) => e && e.account);
    const del = data.deleted || {};
    const plainSf = (l) =>
      (l || []).filter((x) => String(x).indexOf("sf-") === 0 && String(x).indexOf("@") < 0);
    const nT = plainSf(del.txns).length,
      nI = plainSf(del.income).length;
    if (hasBankRows || nT + nI < 20) return; // healthy or not the erased signature — check again next change
    if (Date.now() - (data.migRecovAt || 0) < 90e3) return; // rate limit re-performs
    try {
      localStorage.removeItem("stash.relay.lastSync");
      localStorage.removeItem("stash.relay.lastSyncSig");
    } catch (e) {}
    setData((d) => {
      const keep = (l) =>
        (l || []).filter((x) => !(String(x).indexOf("sf-") === 0 && String(x).indexOf("@") < 0));
      const sfSeen = {};
      Object.keys(d.sfSeen || {}).forEach((k) => {
        if (k.indexOf("sf-") !== 0) sfSeen[k] = d.sfSeen[k];
      });
      return {
        ...d,
        migRecovAt: Date.now(),
        sfSeen,
        deleted: {
          txns: keep((d.deleted || {}).txns),
          income: keep((d.deleted || {}).income),
        },
      };
    });
  }, [settings.bankLinks, data.migRecovAt, data.txns, data.income, data.deleted, setData]);
  // Transfer pairing: money moved between YOUR OWN accounts is neither income
  // nor spending. A bank-tagged deposit that matches a bank-tagged withdrawal
  // from a DIFFERENT account (same amount, within 3 days) is a self-transfer —
  // both sides get marked so IN/OUT reflect real earning and real spending.
  // Idempotent: marked rows never re-match, so this settles in one pass.
  useEffect(() => {
    const txs = data.txns || [],
      inc = data.income || [];
    const markT = {},
      markI = {};
    // (a) label pass — bank-tagged rows whose label literally says transfer.
    // Deposits require the word transfer/xfer specifically (paychecks never
    // say that), because the OTHER side of a checking↔savings move is never
    // imported (savings accounts are balance-only) and so can't be paired.
    // Chime MyPay: the advance is borrowing your own paycheck early and the
    // repayment returns it — a wash, not income/spending. (The advance FEE
    // stays real spending.)
    const MYPAY = /\bmypay (advance|repayment)\b/i;
    const IN_XFER = /\b(transfer|xfer)\b/i;
    const OUT_XFER =
      /\b(transfer|xfer|to checking|internal transfer|wire transfer|fidelity|vanguard|robinhood|coinbase)\b/i;
    // Money that LEAVES your life is spending even when the label says
    // "transfer": P2P payments to other people (Zelle, Venmo, Cash App,
    // Chime Pay Anyone…), cash leaving via ATM/withdrawal, and merchant
    // pulls (direct debit / ACH debit / bill pay).
    const SECURED = /payment from secured/i; // Chime Credit Builder internal sweep — always a transfer
    const P2P =
      /\b(zelle|venmo|cash ?app|paypal|apple cash|pay anyone|pay friends|western union|moneygram|atm|withdrawal|withdraw|cash out|direct debit|ach debit|dda debit|bill ?pay|credit builder|card payment|credit card|secured card)\b/i;
    // Round-ups/auto-saves count as OUT, routed to the savings category.
    const SAVE_HINT = /\b(round ?up|save when you get paid|auto ?save)\b|transfer to .*sav/i;
    // The user's learned classifications (xferMap) and per-row pins
    // (xferExempt) beat the regexes in BOTH directions.
    const XM = data.xferMap || {};
    inc.forEach((e) => {
      if (e && e.account && !e.isTransfer && MYPAY.test(e.source || "") && !/fee/i.test(e.source || ""))
        markI[e.id] = 1;
    });
    txs.forEach((t) => {
      if (t && t.account && !t.isTransfer && MYPAY.test(t.merchant || "") && !/fee/i.test(t.merchant || ""))
        markT[t.id] = 1;
    });
    inc.forEach((e) => {
      if (
        e &&
        e.account &&
        !e.isTransfer &&
        !e.xferExempt &&
        XM[normXfer(e.source)] !== "keep" &&
        (XM[normXfer(e.source)] === "transfer" || IN_XFER.test(e.source || ""))
      )
        markI[e.id] = 1;
    });
    // The secured sweep is ABSOLUTE — it is never spending, and an accidental
    // "Count it" pin (or a learned keep) must not resurrect it on any device.
    txs.forEach((t) => {
      if (t && t.account && !t.isTransfer && SECURED.test(t.merchant || "")) markT[t.id] = 1;
    });
    txs.forEach((t) => {
      if (
        t &&
        t.account &&
        !t.isTransfer &&
        !t.xferExempt &&
        !SECURED.test(t.merchant || "") &&
        !SAVE_HINT.test(t.merchant || "") &&
        XM[normXfer(t.merchant)] !== "keep" &&
        (XM[normXfer(t.merchant)] === "transfer" ||
          (OUT_XFER.test(t.merchant || "") && !P2P.test(t.merchant || "")))
      )
        markT[t.id] = 1;
    });
    // HEAL pass — rows the OLD rules wrongly excluded: P2P/withdrawal/card
    // payments un-mark back to spending; round-ups un-mark AND route to the
    // savings category. The user's explicit "transfer" verdict still wins.
    const unmarkT = {},
      recatT = {};
    const savCat = (categories.find((c) => c.class === "SAVING") || {}).id;
    txs.forEach((t) => {
      if (!t || !t.account) return;
      const lab = t.merchant || "";
      if (XM[normXfer(lab)] === "transfer") return;
      if (t.xferExempt && t.isTransfer) return; // pinned AS transfer: leave alone
      const sv = SAVE_HINT.test(lab),
        sp = P2P.test(lab) && !SECURED.test(lab);
      if (t.isTransfer && (sv || sp)) unmarkT[t.id] = 1;
      if (sv && savCat && t.categoryId !== savCat) recatT[t.id] = savCat;
      else if ((sv || sp) && t.isTransfer && t.categoryId == null && !recatT[t.id]) recatT[t.id] = "gen";
    });
    // (b) pairing pass — a deposit matching a withdrawal from a DIFFERENT
    // account (same amount, within 3 days) is a move between two imported
    // accounts; both sides marked.
    inc.forEach((e) => {
      if (!e || !e.account || e.isTransfer || e.xferExempt || markI[e.id] || !e.date) return;
      const eTime = new Date(e.date + "T12:00").getTime();
      const m = txs.find(
        (t) =>
          t &&
          t.account &&
          t.account !== e.account &&
          !t.isTransfer &&
          !t.xferExempt &&
          !markT[t.id] &&
          !P2P.test(t.merchant || "") &&
          t.amount === e.amount &&
          t.amount > 0 &&
          t.date &&
          Math.abs(new Date(t.date + "T12:00").getTime() - eTime) <= 3 * 864e5,
      );
      if (m) {
        markT[m.id] = 1;
        markI[e.id] = 1;
      }
    });
    if (
      !Object.keys(markT).length &&
      !Object.keys(markI).length &&
      !Object.keys(unmarkT).length &&
      !Object.keys(recatT).length
    )
      return;
    setData((d) => ({
      ...d,
      xferMap: (() => {
        const m = {
          ...(d.xferMap || {}),
        };
        Object.keys(m).forEach((k) => {
          if (SECURED.test(k) && m[k] === "keep") delete m[k];
        });
        return m;
      })(),
      txns: d.txns.map((t) => {
        if (markT[t.id])
          return {
            ...t,
            isTransfer: 1,
            categoryId: null,
            xferExempt: 0,
            _m: Date.now(),
          };
        if (unmarkT[t.id] || recatT[t.id])
          return {
            ...t,
            ...(unmarkT[t.id]
              ? {
                  isTransfer: 0,
                }
              : {}),
            ...(recatT[t.id]
              ? {
                  categoryId: recatT[t.id],
                }
              : {}),
            _m: Date.now(),
          };
        return t;
      }),
      income: d.income.map((e) =>
        markI[e.id]
          ? {
              ...e,
              isTransfer: 1,
              _m: Date.now(),
            }
          : e,
      ),
    }));
  }, [data.txns, data.income, data.xferMap, setData]);
  // Content dedupe: the SAME real-world transaction imported twice under
  // DIFFERENT ids — e.g. a bank connected via SimpleFIN historically and via
  // Plaid now serves the same feed twice; account NAMES match, so the
  // account-level sweeps rightly keep both copies. Two bank-tagged rows with
  // identical account+date+amount+label are one transaction: keep the first,
  // tombstone the rest (device sync can't resurrect them), and mark the
  // dropped ids seen so the next fetch can't re-offer them. Known tradeoff:
  // a genuine same-day, same-amount, same-merchant double purchase collapses
  // too — far rarer than the dual-provider duplication it cures, and
  // re-addable by hand.
  useEffect(() => {
    // Same account+amount+normalized-label within ±2 days = one transaction.
    // (Exact-date matching missed re-imports whose posted date shifted a day
    // — a Plaid reconnect mints all-new ids and often re-dates rows.)
    const dropT = [],
      dropI = [];
    const scan = (arr, isInc, bag) => {
      const groups = {};
      (arr || []).forEach((e) => {
        if (!e || !(e.account || e.card) || !e.id || !e.date) return;
        const g = (e.account || e.card) + "|" + e.amount + "|" + normXfer(isInc ? e.source : e.merchant);
        (groups[g] = groups[g] || []).push(e);
      });
      Object.keys(groups).forEach((g) => {
        const rows = groups[g].sort((a, b) =>
          a.date < b.date ? -1 : a.date > b.date ? 1 : String(a.id) < String(b.id) ? -1 : 1,
        );
        let kept = null;
        rows.forEach((e) => {
          if (kept && Math.abs(new Date(e.date + "T12:00") - new Date(kept.date + "T12:00")) <= 2 * 864e5) {
            bag.push(e.id);
            return;
          }
          kept = e;
        });
      });
    };
    scan(data.txns, false, dropT);
    scan(data.income, true, dropI);
    if (!dropT.length && !dropI.length) return;
    setData((d) => {
      const dt = {};
      dropT.forEach((id) => {
        dt[id] = 1;
      });
      const di = {};
      dropI.forEach((id) => {
        di[id] = 1;
      });
      const sfSeen = {
        ...(d.sfSeen || {}),
      };
      dropT.concat(dropI).forEach((id) => {
        sfSeen[id] = 1;
      });
      return {
        ...d,
        txns: (d.txns || []).filter((t) => !dt[t.id]),
        income: (d.income || []).filter((e) => !di[e.id]),
        sfSeen,
        deleted: {
          txns: [...((d.deleted || {}).txns || []), ...dropT.map(stone)].slice(-1e3),
          income: [...((d.deleted || {}).income || []), ...dropI.map(stone)].slice(-1e3),
        },
      };
    });
  }, [data.txns, data.income, setData]);
  // Plan-bill reconciliation: a recurring bill you configured ("held back
  // every month") eventually ARRIVES in the bank feed as the real payment —
  // counting both the plan instance and the bank row doubles the month's
  // spending. When a bank-tagged, non-transfer spend row in the same month
  // matches an instance's amount (within $5 or 10%), the instance is marked
  // covered and stops counting — the bank row (real date, real label) is the
  // record. One bank row covers at most one instance; if the real payment
  // never imports (paid from an unconnected account), the plan instance
  // rightly keeps counting.
  useEffect(() => {
    const txs = data.txns || [];
    const insts = txs.filter(
      (t) => t && String(t.id || "").startsWith("recbill-") && !t.billCovered && t.date && t.amount > 0,
    );
    if (!insts.length) return;
    const used = {},
      cover = {};
    insts.forEach((bi) => {
      const mo = C.monthOf(bi.date);
      const tol = Math.max(500, Math.round(bi.amount * 0.1));
      let best = null,
        bestGap = Infinity;
      txs.forEach((t) => {
        if (
          !t ||
          !t.account ||
          t.isTransfer ||
          t.billCovered ||
          used[t.id] ||
          !t.date ||
          C.monthOf(t.date) !== mo ||
          String(t.id).startsWith("recbill-")
        )
          return;
        const gap = Math.abs(t.amount - bi.amount);
        if (gap <= tol && gap < bestGap) {
          best = t;
          bestGap = gap;
        }
      });
      if (best) {
        used[best.id] = 1;
        cover[bi.id] = 1;
      }
    });
    if (!Object.keys(cover).length) return;
    setData((d) => ({
      ...d,
      txns: (d.txns || []).map((t) =>
        cover[t.id]
          ? {
              ...t,
              billCovered: 1,
              _m: Date.now(),
            }
          : t,
      ),
    }));
  }, [data.txns, setData]);
  // Ask-log reconciliation: a purchase logged from the verdict ("Log it")
  // arrives AGAIN through the bank feed days later, double-counting it. When
  // a bank-tagged twin shows up (same amount, within 4 days), the bank row is
  // the durable record — it ADOPTS the log's category (the user's stated
  // bucket beats the bank's guess) and the manual log is removed WITH a
  // tombstone so device sync can't resurrect it. The purchase counts once.
  useEffect(() => {
    const txs = data.txns || [];
    const logs = txs.filter(
      (t) =>
        t &&
        typeof t.id === "string" &&
        t.id.charAt(0) === "t" &&
        !t.account &&
        /^Asked · /.test(t.merchant || ""),
    );
    if (!logs.length) return;
    const used = {},
      dropIds = {},
      recat = {};
    logs.forEach((L) => {
      if (!L.date) return;
      const lTime = new Date(L.date + "T12:00").getTime();
      let best = null,
        bestGap = Infinity;
      txs.forEach((t) => {
        if (!t || !t.account || t.isTransfer || used[t.id] || t.amount !== L.amount || !t.date) return;
        const gap = Math.abs(new Date(t.date + "T12:00").getTime() - lTime);
        if (gap <= 4 * 864e5 && gap < bestGap) {
          best = t;
          bestGap = gap;
        }
      });
      if (best) {
        used[best.id] = 1;
        dropIds[L.id] = 1;
        if (L.categoryId) recat[best.id] = L.categoryId;
      }
    });
    if (!Object.keys(dropIds).length) return;
    setData((d) => ({
      ...d,
      txns: (d.txns || [])
        .filter((t) => !dropIds[t.id])
        .map((t) =>
          recat[t.id]
            ? {
                ...t,
                categoryId: recat[t.id],
                _m: Date.now(),
              }
            : t,
        ),
      deleted: {
        ...(d.deleted || {}),
        txns: [...((d.deleted || {}).txns || []), ...Object.keys(dropIds).map(stone)].slice(-1e3),
      },
    }));
  }, [data.txns, setData]);
  // Stale-bank sweep: once a LIVE sync has reported (sfBal present), any
  // bank-tagged entries whose account belongs to NO current connection are
  // leftovers — sandbox/demo-era imports, or connections removed before the
  // disconnect-purge existed — and they pollute Trends. Purge them, their
  // roles, and their seen-markers. Manual entries (no account tag) and
  // pre-bank plan history are untouched; a renamed account's history simply
  // re-imports from the feed under its new name. Legacy sfHist (the old
  // GitHub-Action balance series) is cleared too when that path is off,
  // since it can't regenerate and may chart stale balances.
  useEffect(() => {
    const links = (settings.bankLinks || []).filter(
      (l) => l.provider === "simplefin" || l.provider === "plaid",
    );
    if (!links.length) return;
    const live = {};
    links.forEach((l) =>
      (l.accounts || []).forEach((a) => {
        if (a && a.name) live[a.name] = 1;
      }),
    );
    if (!Object.keys(live).length) return;
    // Balance-only roles (credit card, savings, ignored): those accounts
    // contribute BALANCES, never ledger rows — a Credit Builder swipe row plus
    // the checking-side funding transfer would count the same dollars twice.
    // Rows from them (old imports, role changes, chaotic early states) are
    // purged with tombstones, permanently — this needs no balance evidence,
    // only the role. Liveness-based purging still waits for a real sync
    // (sfBal) so a half-booted state can't purge a healthy account.
    // liveness evidence: a real balance report OR the server's authoritative
    // connection list from this session's reconcile — either proves the
    // account names in bankLinks are current, so stale-name rows can go.
    const haveFeed = !!(sfBal && sfBal.length) || serverSeen;
    const balOnly = (a) => {
      const r = (data.sfMap || {})[a];
      return r === "credit" || r === "save" || r === "ignore";
    };
    // Wholesale-rename guard: a provider switch renames EVERY account (Plaid
    // "Chime account" vs SimpleFIN "Chime account (6921)"). If not a single
    // bank-tagged row matches a live name, this is a rename, not staleness —
    // purging would erase the user's entire history (it did, once). Skip the
    // liveness purge entirely in that case; content-dedupe reconciles the
    // re-imported feed against history instead.
    const anyLiveRow =
      (data.txns || []).some((e) => e && e.account && live[e.account]) ||
      (data.income || []).some((e) => e && e.account && live[e.account]);
    const hasBankRows =
      (data.txns || []).some((e) => e && e.account) || (data.income || []).some((e) => e && e.account);
    const wholesaleRename = hasBankRows && !anyLiveRow;
    const stale = (e) =>
      e && e.account && (balOnly(e.account) || (haveFeed && !wholesaleRename && !live[e.account]));
    const staleFeed = (e) => haveFeed && e && e.account && !live[e.account]; // feeds keep balance-only rows (balances/savings feed need them)
    // Shed stale rows from the in-session inbox/balance state too — otherwise
    // the zero-touch importer re-assigns their roles and re-imports exactly
    // what was just purged, and totals flicker in an endless purge/import loop.
    setInbox((prev) => {
      if (!prev) return prev;
      const nx = prev.filter((r) => !staleFeed(r));
      return nx.length !== prev.length ? nx : prev;
    });
    setSfBal((prev) => {
      if (!prev) return prev;
      const nx = prev.filter((b) => !staleFeed(b));
      return nx.length !== prev.length ? nx : prev;
    });
    setData((d) => {
      const txStale = (d.txns || []).some(stale),
        inStale = (d.income || []).some(stale);
      const mapStale = Object.keys(d.sfMap || {}).some((k) => !live[k]);
      if (!txStale && !inStale && !mapStale) return d;
      const remT = [],
        remI = [];
      const keep = (arr, bag) =>
        (arr || []).filter((e) => {
          if (stale(e)) {
            if (e.id) bag.push(e.id);
            return false;
          }
          return true;
        });
      const txns = keep(d.txns, remT),
        income = keep(d.income, remI);
      const sfMap = {};
      Object.keys(d.sfMap || {}).forEach((k) => {
        if (live[k]) sfMap[k] = d.sfMap[k];
      });
      const sfSeen = {
        ...(d.sfSeen || {}),
      };
      remT.concat(remI).forEach((id) => delete sfSeen[id]);
      const dropHist = !(syncCfg && syncCfg.enabled);
      // Tombstone the purge — without these the device sync merges the other
      // device's copy straight back and the stale data resurrects.
      const deleted = {
        txns: [...((d.deleted || {}).txns || []), ...remT.map(stone)].slice(-1e3),
        income: [...((d.deleted || {}).income || []), ...remI.map(stone)].slice(-1e3),
      };
      return {
        ...d,
        txns,
        income,
        sfMap,
        sfSeen,
        deleted,
        ...(dropHist
          ? {
              sfHist: {},
              sfShas: {},
            }
          : {}),
      };
    });
  }, [settings.bankLinks, sfBal, syncCfg, data.sfMap, serverSeen, setData]);
  // bank savings activity (round-ups, transfers, interest) — display-only:
  // these are already counted through the savings BALANCE, never re-imported
  const savingsFeed = useMemo(() => {
    const roles = data.sfMap || {};
    return (inbox || [])
      .filter((r) => r && r.id && r.date && roles[r.account] === "save")
      .sort((a, b) => (a.date < b.date ? 1 : -1));
  }, [inbox, data.sfMap]);
  const dataMonths = useMemo(() => C.monthsWithData(income, txns), [income, txns]);
  const allMonths = useMemo(() => {
    const set = {};
    dataMonths.forEach((m) => (set[m] = 1));
    set[CURRENT_MONTH] = 1;
    return Object.keys(set).sort();
  }, [dataMonths]);
  const [month, setMonth] = useState(CURRENT_MONTH);
  const catById = useMemo(() => {
    const m = {};
    categories.forEach((c) => (m[c.id] = c));
    return m;
  }, [categories]);
  const completedMonths = useMemo(() => dataMonths.filter((m) => m < CURRENT_MONTH), [dataMonths]);
  const statsMonths = completedMonths.length ? completedMonths : dataMonths;
  const deposits = useMemo(
    () =>
      statsMonths
        .map((m) => ({
          month: m,
          cents: C.monthIncome(income, m),
        }))
        .filter((d) => d.cents > 0),
    [statsMonths, income],
  );
  const baseline = useMemo(
    () => C.baselineIncome(deposits, settings.baselineMethod, settings.manualBaseline),
    [deposits, settings.baselineMethod, settings.manualBaseline],
  );
  const asOf = statsMonths.length ? statsMonths[statsMonths.length - 1] : CURRENT_MONTH;
  const burn = useMemo(
    () => C.spendBurn(txns, categories, statsMonths, asOf),
    [txns, categories, statsMonths, asOf],
  );
  const avgIncome = useMemo(() => C.trailingAverage(deposits, 3), [deposits]);
  // What is set aside: a synced savings balance when there is one (plus what
  // was logged after it), else the starting amount plus every entry. The
  // invested part counts as saved but not as money to live on.
  const { total: savedTotal, ready: savedReady, invested } = useMemo(
    () =>
      PL.saved({
        txns,
        categories,
        settings,
        places: settings.savePlaces,
        connected: PL.connected(settings.bankLinks, data.sfMap),
        // plan and bank rows are already inside a synced balance
        after: (t) =>
          !String(t.id || "").startsWith("rec") &&
          !String(t.id || "").startsWith("sf-") &&
          (createdAt(t) > ((settings.savingsAnchor || settings.savedNow)._ts || 0) || t.date > (settings.savingsAnchor || settings.savedNow).asOf),
      }),
    [txns, categories, settings.savedStart, settings.savedNow, settings.savingsAnchor, settings.savePlaces, settings.bankLinks, data.sfMap],
  );
  const placeAsk = useMemo(
    () => PL.ask({ txns: txnsRaw, income: incomeRaw, places: settings.savePlaces, xferMap: data.xferMap, categories, since: I.addDays(TODAY, -120) }),
    [txnsRaw, incomeRaw, settings.savePlaces, data.xferMap, categories],
  );
  const anchor = settings.bankAnchor;
  const availableNow = useMemo(() => {
    if (!anchor) return null;
    // both truths: start from the synced Chime balance, then adjust by the
    // manual entries you've logged SINCE that sync. The next daily sync
    // resets the anchor (newer _ts), so those entries stop adjusting once
    // they're baked into the real balance — no drift, no double-count.
    // rec* (plan entries) and sf-* (bank-imported rows) never adjust the
    // anchor: the first are plans, the second are already IN the balance
    const affects = (x) =>
      !String(x.id || "").startsWith("rec") &&
      !String(x.id || "").startsWith("sf-") &&
      (createdAt(x) > (anchor._ts || 0) || x.date > anchor.asOf);
    const inflow = income.reduce((sum, e) => (affects(e) ? sum + e.amount : sum), 0);
    const outflow = txns.reduce((sum, t) => (!t.isTransfer && affects(t) ? sum + t.amount : sum), 0);
    return anchor.cents + inflow - outflow;
  }, [anchor, income, txns]);
  const totalCushion = (availableNow != null ? availableNow : settings.liquidCushion) + savedReady;
  // "Safety net — if income stopped": how many months your cushion (bank +
  // savings) would cover real spending. Honest cushion ÷ average monthly spend
  // — nothing else. (The old safetyNetMonths shrank this by your current income
  // and your savings goal, which contradicts the label: income is irrelevant
  // once it stops, and a goal shouldn't change how much runway you actually
  // have. The verdict engine keeps its own goal-aware logic separately.)
  const runway = burn > 0 ? totalCushion / burn : totalCushion > 0 ? Infinity : 0;
  // The one set of numbers Home, the ask sheet and the Map all read.
  const src = useMemo(
    () => ({ today: TODAY, txns, income, settings, categories, availableNow, savedTotal, savedReady, invested, totalCushion, burn, cards }),
    [txns, income, settings, categories, availableNow, savedTotal, savedReady, invested, totalCushion, burn, cards],
  );
  const now = useMemo(() => I.now(src), [src]);
  const suggestions = useMemo(() => {
    const months3 = C.trailingMonths(statsMonths, asOf, 3);
    const weights = {};
    categories.forEach((cat) => {
      weights[cat.id] = months3.length
        ? Math.round(months3.reduce((s, m) => s + C.spentForEnvelope(txns, m, cat.id), 0) / months3.length)
        : 0;
    });
    const ratios =
      runway >= settings.targetRunway
        ? {
            need: 0.5,
            want: 0.3,
            save: 0.2,
          }
        : {
            need: 0.55,
            want: 0.25,
            save: 0.2,
          };
    return {
      alloc: C.allocate(baseline.value, ratios, categories, weights),
      ratios,
    };
  }, [statsMonths, asOf, categories, txns, baseline.value, runway, settings.targetRunway]);
  const planned = useCallback(
    (catId) => {
      const o = overrides[month];
      if (o && o[catId] != null) return o[catId];
      return suggestions.alloc[catId] || 0;
    },
    [overrides, month, suggestions],
  );
  // Home is a "now" screen: it always reflects the CURRENT month, even if a
  // past month is selected in Trends/Activity (those tabs keep their selection).
  const homeActive = tab === "home" || (simpleMode && (tab === "budget" || tab === "funds"));
  const effMonth = homeActive ? CURRENT_MONTH : month;
  const monthIncomeC = C.monthIncome(income, effMonth);
  const monthSpendC = C.monthSpend(txns, effMonth);
  const monthNet = monthIncomeC - monthSpendC;
  const uncat = C.uncategorizedTotal(txns, effMonth);
  const plannedTotal = categories.reduce((s, cat) => s + planned(cat.id), 0);
  const unassigned = baseline.value - plannedTotal;
  const setPlanned = (catId, str) => {
    const cents = C.parseDollars(str);
    if (cents == null) return;
    setData((d) => {
      const o = {
        ...(d.overrides || {}),
      };
      o[month] = {
        ...(o[month] || {}),
        [catId]: cents,
      };
      return {
        ...d,
        overrides: o,
      };
    });
  };
  const learn = (map, label, catId) => {
    const key = window.BudgetReceipt ? window.BudgetReceipt.normMerchant(label) : "";
    if (key && catId && Object.keys(map).length < 500) map[key] = catId;
    return map;
  };
  const addTxn = (t) => {
    const cents = C.parseDollars(t.amount);
    if (cents == null || !t.date) return false;
    const id = "t" + Date.now() + Math.floor(Math.random() * 1e4);
    setData((d) => ({
      ...d,
      merchantMap: learn(
        {
          ...(d.merchantMap || {}),
        },
        t.merchant,
        t.categoryId,
      ),
      txns: [
        ...d.txns,
        {
          id,
          date: t.date,
          amount: cents,
          categoryId: t.categoryId || null,
          merchant: t.merchant || "",
          _m: Date.now(),
          _c: Date.now(),
        },
      ],
    }));
    return id;
  };
  const addBatch = (rows, dateISO) => {
    setData((d) => {
      const txns2 = [...d.txns],
        income2 = [...d.income];
      const map = {
        ...(d.merchantMap || {}),
      };
      rows.forEach((r, i) => {
        if (r.kind === "income") {
          income2.push({
            id: "i" + Date.now() + i,
            date: dateISO,
            amount: r.cents,
            source: r.label,
            _m: Date.now(),
            _c: Date.now(),
          });
        } else {
          const amount = r.kind === "refund" ? -r.cents : r.cents;
          txns2.push({
            id: "t" + Date.now() + i,
            date: dateISO,
            amount,
            categoryId: r.categoryId || null,
            merchant: r.label,
            _m: Date.now(),
            _c: Date.now(),
          });
          learn(map, r.label, r.categoryId);
        }
      });
      return {
        ...d,
        txns: txns2,
        income: income2,
        merchantMap: map,
      };
    });
    return true;
  };
  const addIncome = (t) => {
    const cents = C.parseDollars(t.amount);
    if (cents == null || cents <= 0 || !t.date) return false;
    setData((d) => ({
      ...d,
      income: [
        ...d.income,
        {
          id: "i" + Date.now() + Math.floor(Math.random() * 1e4),
          date: t.date,
          amount: cents,
          source: t.merchant || "Deposit",
          _m: Date.now(),
          _c: Date.now(),
        },
      ],
    }));
    return true;
  };
  // Every tombstone carries its timestamp. Plain (unstamped) sf- tombstones
  // are a retired, poisonous class: mass-written by old purge bugs, they
  // erased and kept re-erasing the ledger through sync. mergeData scrubs
  // them; stamped ones (all new deletes) are honored forever.
  const stone = (id) => id + "@" + Date.now();
  const deleteTxn = (txnId, quiet) => {
    const shown = txns.find((t) => t.id === txnId);
    if (shown && shown.back) return deleteIncome(txnId); // a deposit shown as money taken back out
    // undo must bring back the entry as saved, not as shown
    const entry = txnsRaw.find((t) => t.id === txnId) || shown;
    const tomb = stone(txnId);
    if (entry && !quiet) {
      setBulkPrompt(null);
      setUndoItem({
        kind: "txn",
        entry,
        tomb,
        label: entry.merchant || "Entry",
      });
    }
    setData((d) => ({
      ...d,
      txns: d.txns.filter((t) => t.id !== txnId),
      deleted: {
        txns: [...((d.deleted || {}).txns || []), tomb].slice(-1e3),
        income: (d.deleted || {}).income || [],
      },
    }));
  };
  const deleteIncome = (incId) => {
    const entry = income.find((e) => e.id === incId) || incomeRaw.find((e) => e.id === incId);
    const tomb = stone(incId);
    if (entry) {
      setBulkPrompt(null);
      setUndoItem({
        kind: "income",
        entry,
        tomb,
        label: entry.source || "Deposit",
      });
    }
    setData((d) => ({
      ...d,
      income: d.income.filter((e) => e.id !== incId),
      deleted: {
        txns: (d.deleted || {}).txns || [],
        income: [...((d.deleted || {}).income || []), tomb].slice(-1e3),
      },
    }));
  };
  // Reclassify a deposit/withdrawal the transfer detector mis-sorted — and
  // LEARN the label so every future import of that pattern lands right
  // (bank label conventions vary too much for regexes alone; the user's word
  // is authoritative). xferExempt pins the row so the detector never re-marks.
  const reclassIncome = (id, asIncome) => {
    buzz(8);
    setData((d) => {
      const e = (d.income || []).find((x) => x.id === id);
      const key = e && normXfer(e.source);
      return {
        ...d,
        income: (d.income || []).map((x) =>
          x.id === id
            ? {
                ...x,
                isTransfer: asIncome ? 0 : 1,
                xferExempt: 1,
                _m: Date.now(),
              }
            : x,
        ),
        ...(key
          ? {
              xferMap: {
                ...(d.xferMap || {}),
                [key]: asIncome ? "keep" : "transfer",
              },
            }
          : {}),
      };
    });
  };
  const reclassTxn = (id, asSpend) => {
    buzz(8);
    setData((d) => {
      const t = (d.txns || []).find((x) => x.id === id);
      const key = t && !t.card && normXfer(t.merchant);
      // Counting a savings-bound move ("Transfer to Chime Savings", round-ups)
      // registers it as a SET-ASIDE — money out, routed to the savings
      // category — so it shows under Savings, not General.
      const savC = ((d.categories || []).find((c) => c.class === "SAVING") || {}).id;
      const savBound = t && /\b(sav(e|ing|ings)?|round ?up)\b/i.test(t.merchant || "");
      const newCat = asSpend
        ? savBound && savC
          ? savC
          : t && t.categoryId != null
            ? t.categoryId
            : "gen"
        : null;
      return {
        ...d,
        txns: (d.txns || []).map((x) =>
          x.id === id
            ? {
                ...x,
                ...(x.card ? { skip: asSpend ? 0 : 1 } : { isTransfer: asSpend ? 0 : 1, xferExempt: 1 }),
                ...(asSpend
                  ? {
                      categoryId: newCat,
                    }
                  : {}),
                _m: Date.now(),
              }
            : x,
        ),
        ...(key
          ? {
              xferMap: {
                ...(d.xferMap || {}),
                [key]: asSpend ? "keep" : "transfer",
              },
            }
          : {}),
      };
    });
  };
  const restoreUndo = () => {
    const u = undoItem;
    setUndoItem(null);
    if (!u) return;
    setData((d) => {
      const del = d.deleted || {
        txns: [],
        income: [],
      };
      if (u.kind === "income") {
        if (d.income.some((e) => e.id === u.entry.id)) return d;
        return {
          ...d,
          income: [...d.income, u.entry],
          deleted: {
            txns: del.txns || [],
            income: (del.income || []).filter((x) => x !== u.tomb),
          },
        };
      }
      if (d.txns.some((t) => t.id === u.entry.id)) return d;
      return {
        ...d,
        txns: [...d.txns, u.entry],
        deleted: {
          txns: (del.txns || []).filter((x) => x !== u.tomb),
          income: del.income || [],
        },
      };
    });
  };
  const normM = (s) =>
    String(s || "")
      .trim()
      .toLowerCase()
      .replace(/\s+/g, " ");
  const recategorize = (txnId, catId) => {
    const txn = txns.find((t) => t.id === txnId) || txnsRaw.find((t) => t.id === txnId);
    const merchant = txn ? txn.merchant || "" : "";
    const nm = normM(merchant);
    setData((d) => ({
      ...d,
      merchantMap: txn
        ? learn(
            {
              ...(d.merchantMap || {}),
            },
            merchant,
            catId,
          )
        : d.merchantMap,
      txns: d.txns.map((t) =>
        t.id === txnId
          ? {
              ...t,
              categoryId: catId || null,
              _m: Date.now(),
            }
          : t,
      ),
    }));
    // offer to apply this category to the merchant's OTHER transactions.
    // match by place so "MART #0012" and "MART #0415" are the same store.
    const place = I.placeKey(merchant);
    if (nm && catId) {
      const others = txns.filter((t) => t.id !== txnId && !t.isTransfer && !t.place && (normM(t.merchant) === nm || (place && I.placeKey(t.merchant) === place)) && t.categoryId !== catId);
      setUndoItem(null);
      setBulkPrompt(
        others.length
          ? {
              merchant,
              catId,
              was: Object.fromEntries(others.map((t) => [t.id, t.categoryId || null])),
              count: others.length,
            }
          : null,
      );
    }
  };
  const applyBulk = () => {
    const b = bulkPrompt;
    setBulkPrompt(null);
    if (!b) return;
    const put = (to) =>
      setData((d) => ({
        ...d,
        txns: d.txns.map((t) => (t.id in b.was ? { ...t, categoryId: to(t), _m: Date.now() } : t)),
      }));
    put(() => b.catId);
    say(plural(b.count, "purchase") + " moved to " + ((catById[b.catId] || {}).name || "that category") + ".", () => put((t) => b.was[t.id]));
  };
  const setRole = (name, role) => {
    setData((d) => CR.setRole(d, name, role, Date.now()));
    bankSyncNow();
  };
  const setSetting = (key, val) =>
    setData((d) => ({
      ...d,
      // the PIN is this device's own and never syncs, so it isn't a plan change
      settingsTs: key === "lock" ? d.settingsTs : Date.now(),
      settings: {
        ...d.settings,
        [key]: val,
      },
    }));
  const adjustFund = (fundId, str, sign) => {
    const cents = C.parseDollars(str);
    if (cents == null || cents <= 0) return;
    setData((d) => ({
      ...d,
      sinkingFunds: d.sinkingFunds.map((f) =>
        f.id === fundId
          ? {
              ...f,
              balance: Math.max(0, f.balance + sign * cents),
            }
          : f,
      ),
    }));
  };
  const exportJSON = () => {
    const blob = new Blob([JSON.stringify(data, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "budget-export.json";
    a.click();
    URL.revokeObjectURL(url);
  };
  const importJSON = (file, onError) => {
    const r = new FileReader();
    r.onload = () => {
      try {
        const parsed = applyMigrations(JSON.parse(r.result));
        if (!validShape(parsed)) throw new Error("shape");
        // A restore is a point-in-time snapshot: keep the backup's own
        // updatedAt so sync arbitrates by true recency, instead of letting an
        // old import pose as the freshest device and clobber a newer synced copy.
        setData(
          {
            overrides: {},
            ...parsed,
          },
          {
            keepUpdatedAt: true,
          },
        );
        setRev((n) => n + 1);
      } catch (e) {
        if (onError) onError();
        else alert("Couldn't read that file and your data is unchanged.");
      }
    };
    r.readAsText(file);
  };
  const updateTxn = (id, f) => {
    const cents = C.parseDollars(f.amount);
    if (cents == null || !f.date) return false;
    setData((d) => ({
      ...d,
      merchantMap: learn(
        {
          ...(d.merchantMap || {}),
        },
        f.merchant,
        f.categoryId,
      ),
      txns: d.txns.map((t) =>
        t.id === id
          ? {
              ...t,
              date: f.date,
              amount: cents,
              merchant: f.merchant || "",
              categoryId: f.categoryId || null,
              _m: Date.now(),
            }
          : t,
      ),
    }));
    return true;
  };
  const updateIncome = (id, f) => {
    const cents = C.parseDollars(f.amount);
    if (cents == null || cents <= 0 || !f.date) return false;
    const isAuto = String(id).startsWith("rec");
    setData((d) => ({
      ...d,
      income: d.income.map((e) =>
        e.id === id
          ? {
              ...e,
              date: f.date,
              amount: cents,
              source: f.merchant || "Deposit",
              _m: Date.now(),
              ...(isAuto
                ? {
                    ue: 1,
                  }
                : {}),
            }
          : e,
      ),
    }));
    return true;
  };
  // Set money aside. The app can't move money, so with a bank connected the
  // confirmation says what is left to do there.
  const stashIt = (cents) => {
    const sc = categories.find((c) => c.class === "SAVING");
    const id = addTxn({ date: TODAY, merchant: "Stashed", amount: (cents / 100).toFixed(2), categoryId: sc ? sc.id : null });
    if (!id) return;
    buzz([8, 30, 8]);
    say(bankTruth ? "Now move " + moneyTight(cents) + " in your bank app." : "Nice! Your stash is now " + fmt0(savedTotal + cents) + ".", () => deleteTxn(id, true));
  };
  // Open Activity on one part of the map: { key, name } over { start, end }.
  const find = (part, period) => {
    const m = C.monthOf(period.start);
    setActView(part.key === "_stash" ? "save" : "spend");
    setActFind({ q: part.key === "_stash" ? "" : part.name, all: C.monthOf(I.addDays(period.end, -1)) !== m, back: month });
    setMonth(m);
    setTab("activity");
  };
  const goTab = (id) => {
    if (actFind.back) setMonth(actFind.back); // the search from the map ends here
    if (id === "activity" || actFind.back) setActFind({ q: "", all: false });
    if (id === tab) window.scrollTo({ top: 0, behavior: prefersReduced() ? "auto" : "smooth" });
    if (id === "trends" && tab === "trends") setMapView("map");
    if (id === "settings" && tab === "settings") setStashKey((k) => k + 1); // back to its front page
    setTab(id);
  };
  goTabRef.current = goTab;
  const shared = {
    categories,
    catById,
    txns,
    income,
    settings,
    sfMap: data.sfMap || {},
    sinkingFunds,
    month: effMonth,
    setMonth,
    savedTotal,
    savedReady,
    invested,
    placeAsk,
    data,
    found,
    setRole,
    cards,
    totalCushion,
    availableNow,
    allMonths,
    dataMonths,
    planned,
    setPlanned,
    baseline,
    burn,
    runway,
    monthIncomeC,
    monthSpendC,
    monthNet,
    uncat,
    unassigned,
    suggestions,
    setTab: goTab,
    recategorize,
    adjustFund,
    rev,
    now,
    src,
    find,
    stashIt,
    say,
    mapView,
    setMapView,
    openRepeats: () => {
      setMapView("repeats");
      goTab("trends");
    },
    openAsk: () => setAsking(true),
  };
  // Tab ids are older than their labels: "trends" is Map, "settings" is Stash.
  const TABS = [
    ["home", tr("nav_home"), "home"],
    ["trends", tr("nav_map"), "map"],
    null,
    ["activity", tr("nav_activity"), "list"],
    ["settings", tr("nav_stash"), "tuck"],
  ];
  const openAdd = (kind) => {
    setSheetInit(null);
    setSheetKind(kind || "income");
    setSheetOpen(true);
  };
  // Retired tabs (Budget, Funds) from old links/state land on Home.
  const effTab = simpleMode && (tab === "budget" || tab === "funds") ? "home" : tab;
  if (locked && lockRec && lockRec.enabled)
    return (
      <LockGate
        lockRec={lockRec}
        onUnlock={() => setLocked(false)}
        onForgot={eraseDevice}
      />
    );
  if (!settings.onboarded) return <Onboarding settings={settings} setSetting={setSetting} setTab={setTab} data={data} />;
  // Mandatory lock once a real bank (SimpleFIN/Plaid) is connected — the app
  // holds financial data, so it can't be opened without a PIN. Demo/mock
  // connections don't count. Escape is to remove the bank connection.
  const bankConnected = (settings.bankLinks || []).some(
    (l) => l && (l.provider === "simplefin" || l.provider === "plaid"),
  );
  if (bankConnected && !(lockRec && lockRec.enabled))
    return (
      <LockRequired
        data={data}
        setSetting={setSetting}
        linked={!!settings.linked}
        onRemoveBanks={() =>
          setSetting(
            "bankLinks",
            (settings.bankLinks || []).filter(
              (l) => !(l && (l.provider === "simplefin" || l.provider === "plaid")),
            ),
          )
        }
      />
    );
  return (
    <div className="shell">
      {effTab === "home" && (
        <header className="top">
          <LogoMark />
          <AddCash openSheet={openAdd} />
        </header>
      )}
      <div key={effTab} className="tab-pane">
        {effTab === "home" && (
          <SimpleHome {...shared} setSetting={setSetting} />
        )}
        {effTab === "activity" && (
          <Activity
            {...shared}
            simpleMode={simpleMode}
            {...{
              deleteTxn,
              deleteIncome,
              updateTxn,
              updateIncome,
              reclassIncome,
              reclassTxn,
              bankSyncNow,
              bankSyncErr,
              monthIncomeC,
              monthSpendC,
              savingsFeed,
              setSetting,
            }}
            view={actView}
            setView={setActView}
            openAdd={openAdd}
            find={actFind}
          />
        )}
        {effTab === "trends" && <MapTab {...shared} setSetting={setSetting} />}
        {effTab === "settings" && (
          <Settings
            key={stashKey}
            {...shared}
            src={src}
            data={data}
            {...{
              setSetting,
              exportJSON,
              importJSON,
              syncCfg,
              setSyncCfg,
              syncInfo,
              runSync,
              cloudSync,
              makeDiag,
            }}
            sfMap={data.sfMap || {}}
            setSfRole={(acct, role) =>
              setData((d) => ({
                ...d,
                sfMap: {
                  ...(d.sfMap || {}),
                  [acct]: role,
                },
              }))
            }
            disconnectBank={disconnectBank}
          />
        )}
      </div>
      {asking && (
        <AskSheet
          {...{ now, settings, categories, catById, src, savedTotal, totalCushion, addTxn, stashIt, say }}
          setTab={goTab}
          close={() => setAsking(false)}
        />
      )}
      {sheetOpen && (
        <AddSheet
          {...{
            month,
            addTxn,
            addIncome,
            addBatch,
            categories,
            merchantMap,
          }}
          dupCheck={(dkind, cents, dateISO) => {
            const near = (d) =>
              Math.abs((new Date(d + "T12:00") - new Date(dateISO + "T12:00")) / 864e5) <= 1;
            if (dkind === "income") {
              const m = income.find((e) => e.amount === cents && near(e.date));
              return m
                ? {
                    label: m.source || "Deposit",
                    date: m.date,
                  }
                : null;
            }
            const m = txns.find((t) => !t.isTransfer && Math.abs(t.amount) === cents && near(t.date));
            return m
              ? {
                  label: m.merchant || "Spending",
                  date: m.date,
                }
              : null;
          }}
          initial={sheetInit}
          initialKind={sheetKind || "income"}
          simpleMode={simpleMode}
          close={() => {
            setSheetOpen(false);
            setSheetKind(null);
            setSheetInit(null);
          }}
        />
      )}
      {undoItem && (
        <div className="undo-toast">
          <span className="undo-msg">Deleted “{I.cleanName(undoItem.label)}”</span>
          <button className="undo-btn" onClick={restoreUndo}>
            Undo
          </button>
        </div>
      )}
      {!undoItem && bulkPrompt && (
        <div className="undo-toast">
          <span className="undo-msg full-text">
            Move {bulkPrompt.count} more from {I.cleanName(bulkPrompt.merchant)} to {(catById[bulkPrompt.catId] || {}).name}?
          </span>
          <button className="undo-btn" onClick={applyBulk}>
            Move
          </button>
        </div>
      )}
      {!undoItem && !bulkPrompt && note && (
        <div className="undo-toast" role="status">
          <span className="undo-msg full-text">{note.msg}</span>
          {note.undo && (
            <button
              className="undo-btn"
              onClick={() => {
                note.undo();
                setNote(null);
              }}
            >
              Undo
            </button>
          )}
        </div>
      )}
      <nav className="tabbar" aria-label="Main">
        {TABS.map((t) =>
          t ? (
            <button
              key={t[0]}
              className={"tb" + (effTab === t[0] ? " on" : "")}
              aria-current={effTab === t[0] ? "page" : void 0}
              onClick={() => goTab(t[0])}
            >
              <Icon d={t[2]} size={24} />
              <span className="tb-label">{t[1]}</span>
            </button>
          ) : (
            <button
              key="ask"
              className="go"
              aria-label="Stash or spend?"
              onClick={() => {
                buzz(8);
                setAsking(true);
              }}
            >
              <PocketMark size={36} fill="#fff" />
            </button>
          ),
        )}
      </nav>
    </div>
  );
}
