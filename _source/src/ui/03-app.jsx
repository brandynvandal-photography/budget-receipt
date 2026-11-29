function App() {
  const [data, setDataRaw] = useState(null);
  const [encEnv, setEncEnv] = useState(null); // encrypted blob awaiting the PIN at boot
  const [bootUnlocked, setBootUnlocked] = useState(false);
  const [tab, setTab] = useState("home");
  // resolve the UI language before children render (system default, or the
  // user's override in Settings). t() reads CURRENT_LANG.
  CURRENT_LANG = detectLang(data && data.settings && data.settings.lang);
  useEffect(() => {
    if (typeof document !== "undefined") {
      document.documentElement.lang = CURRENT_LANG;
      document.documentElement.dir = RTL_LANGS[CURRENT_LANG] ? "rtl" : "ltr";
    }
  }, [data && data.settings && data.settings.lang]);
  const [rev, setRev] = useState(0);
  const saveTimer = useRef(null);
  const dataRef = useRef(null);
  const syncTimer = useRef(null);
  const [bootLoaded, setBootLoaded] = useState(false);
  const [syncCfg, setSyncCfgState] = useState(() => {
    // GitHub sync is retired — background relay sync replaced it. Disable any
    // stored config so the old pull path never runs again.
    const c = loadSyncCfg();
    if (c && c.enabled) {
      c.enabled = false;
      try {
        saveSyncCfg(c);
      } catch (e) {}
    }
    return c;
  });
  const syncCfgRef = useRef(syncCfg);
  const [syncInfo, setSyncInfo] = useState({
    running: false,
    err: false,
    msg: "",
  });
  const runSync = useCallback(async () => {
    const cfg = syncCfgRef.current;
    if (!cfg || !cfg.enabled || !cfg.repo || !cfg.token || !cfg.pass) return;
    if (!window.BudgetSync || !dataRef.current) return;
    setSyncInfo((s) => ({
      ...s,
      running: true,
      err: false,
      msg: "Syncing\u2026",
    }));
    try {
      const res = await window.BudgetSync.syncNow(cfg, dataRef.current, 0);
      if (JSON.stringify(res.data) !== JSON.stringify(dataRef.current)) {
        dataRef.current = res.data;
        setDataRaw(res.data);
        try {
          STORE.save(res.data);
        } catch (e) {}
        setRev((n) => n + 1);
      }
      setSyncInfo({
        running: false,
        err: false,
        msg:
          "Synced " +
          new Date().toLocaleTimeString([], {
            hour: "numeric",
            minute: "2-digit",
          }),
      });
    } catch (e) {
      setSyncInfo({
        running: false,
        err: true,
        msg: String((e && e.message) || e),
      });
    }
  }, []);
  const setSyncCfg = useCallback((cfg) => {
    syncCfgRef.current = cfg;
    setSyncCfgState(cfg);
    saveSyncCfg(cfg);
  }, []);
  // Background device sync (replaces the manual GitHub option): the full
  // store — E2E-encrypted on THIS device with the vault key — lives in the
  // relay's KV. Pull+merge once per boot (tombstones respected by mergeData);
  // pushes are debounced 15s after any change. The server cannot read it.
  const snapRef = useRef({
    pulled: false,
    pullDone: false,
    remoteHadData: false,
    timer: 0,
    lastPush: "",
  });
  useEffect(() => {
    // ORDER MATTERS: pull only after the persisted store finished loading
    // (otherwise the merge races the load and gets clobbered), and never
    // push until the pull resolved (otherwise a fresh device's empty store
    // could overwrite the cloud copy).
    if (!bootLoaded) return;
    const P = window.BankProviderRelay;
    if (!P || !P.snapPull || !(window.__stashHasRelayId && window.__stashHasRelayId())) return;
    const schedulePush = () => {
      const d = dataRef.current || data;
      if (!d) return;
      // empty-store guard: never blank a populated cloud copy
      const localEmpty =
        (d.txns || []).length + (d.income || []).length === 0 &&
        ((d.settings || {}).bankLinks || []).length === 0;
      if (localEmpty && snapRef.current.remoteHadData) return;
      const str = JSON.stringify(d);
      if (str === snapRef.current.lastPush) return;
      clearTimeout(snapRef.current.timer);
      snapRef.current.timer = setTimeout(() => {
        snapRef.current.lastPush = str;
        if (P.snapPush) P.snapPush(str).catch(() => {});
      }, 15e3);
    };
    if (!snapRef.current.pulled) {
      snapRef.current.pulled = true;
      P.snapPull()
        .then((remoteStr) => {
          // A FAILED pull (offline, relay down) is "unknown", not "empty":
          // don't push over the cloud copy — retry the pull on the next
          // change or when the app comes back to the foreground.
          if (P.lastPullFailed && P.lastPullFailed()) {
            snapRef.current.pulled = false;
            return;
          }
          let remote = null;
          try {
            remote = remoteStr ? JSON.parse(remoteStr) : null;
          } catch (e) {}
          if (remote) {
            snapRef.current.remoteHadData =
              (remote.txns || []).length + (remote.income || []).length > 0 ||
              ((remote.settings || {}).bankLinks || []).length > 0;
            if (window.BudgetSync && window.BudgetSync.mergeData) {
              const merged = window.BudgetSync.mergeData(dataRef.current, remote);
              if (merged && JSON.stringify(merged) !== JSON.stringify(dataRef.current)) {
                dataRef.current = merged;
                setDataRaw(merged);
                try {
                  STORE.save(merged);
                } catch (e) {}
                setRev((n) => n + 1);
              }
            }
          }
          snapRef.current.pullDone = true;
          schedulePush(); // ref flip doesn't re-run the effect — schedule here
        })
        .catch(() => {
          snapRef.current.pullDone = true;
          schedulePush();
        });
      return;
    }
    if (snapRef.current.pullDone) schedulePush();
  }, [data, bootLoaded, rev]);
  // Foreground: if the boot pull failed, try again now (the snapshot effect
  // re-runs on rev and pulls while snapRef.pulled is false).
  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === "visible" && !snapRef.current.pullDone && !snapRef.current.pulled)
        setRev((n) => n + 1);
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);
  useEffect(() => {
    let live = true;
    STORE.load()
      .then((persisted) => {
        if (!live) return;
        if (persisted && persisted.__enc) {
          setEncEnv(persisted);
          return;
        } // locked: needs PIN to decrypt
        const isExisting = persisted && validShape(persisted);
        const d = isExisting ? applyMigrations(persisted) : freshData();
        // first run: existing installs are already past onboarding; only a
        // brand-new (freshData) install sees the welcome flow.
        if (isExisting && d.settings && d.settings.onboarded == null) d.settings.onboarded = true;
        dataRef.current = d;
        setDataRaw(d);
        setBootLoaded(true);
        runSync();
      })
      .catch(() => {
        if (!live) return;
        setBootLoaded(true);
        const d = freshData();
        dataRef.current = d;
        setDataRaw(d);
      });
    return () => {
      live = false;
    };
  }, [runSync]);
  const setData = useCallback(
    (updater, opts) => {
      setDataRaw((prev) => {
        let next = typeof updater === "function" ? updater(prev) : updater;
        const keep = opts && opts.keepUpdatedAt && next.updatedAt != null;
        next = {
          ...next,
          updatedAt: keep ? next.updatedAt : Date.now(),
        };
        dataRef.current = next;
        clearTimeout(saveTimer.current);
        saveTimer.current = setTimeout(() => {
          try {
            STORE.save(next);
          } catch (e) {}
        }, 250);
        clearTimeout(syncTimer.current);
        syncTimer.current = setTimeout(runSync, 2500);
        return next;
      });
    },
    [runSync],
  );
  if (encEnv)
    return (
      <LockGate
        sub={tr("lock_unlock_sub")}
        verify={async (pin) => {
          const raw = await STORE.unlock(pin, encEnv);
          if (!raw) return false;
          const d = applyMigrations(raw);
          dataRef.current = d;
          setDataRaw(d);
          setBootUnlocked(true);
          setEncEnv(null);
          setBootLoaded(true);
          runSync();
          return true;
        }}
        onForgot={() => {
          try {
            localStorage.removeItem("budget:sync:v1");
          } catch (e) {}
          STORE.wipe().finally(() => location.reload());
        }}
      />
    );
  if (data === null)
    return (
      <div className="shell">
        <div className="boot">opening In My Stash…</div>
      </div>
    );
  return (
    <Main
      {...{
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
        bootUnlocked,
      }}
    />
  );
}
/* ---- App lock: a 6-digit PIN. The PIN is never stored — only a salted
   PBKDF2-SHA256 verifier hash (for the fast in-session re-lock). Turning the
   lock on also encrypts the store at rest (BudgetStorage.enableEncryption):
   the PIN derives an AES-GCM key, and the boot decrypt gate is the real lock. ---- */
const PinLock = {
  b64(buf) {
    const b = new Uint8Array(buf);
    let s = "";
    for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
    return btoa(s);
  },
  unb64(s) {
    const bin = atob(s),
      b = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
    return b;
  },
  async derive(pin, salt, iters) {
    const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(pin), "PBKDF2", false, [
      "deriveBits",
    ]);
    const bits = await crypto.subtle.deriveBits(
      {
        name: "PBKDF2",
        salt,
        iterations: iters,
        hash: "SHA-256",
      },
      base,
      256,
    );
    return this.b64(bits);
  },
  async create(pin) {
    const salt = crypto.getRandomValues(new Uint8Array(16)),
      iters = 21e4;
    return {
      enabled: true,
      v: 1,
      salt: this.b64(salt),
      iters,
      hash: await this.derive(pin, salt, iters),
      autoLockSec: 30,
    };
  },
  async verify(pin, rec) {
    if (!rec || !rec.hash) return false;
    let h;
    try {
      h = await this.derive(pin, this.unb64(rec.salt), rec.iters || 21e4);
    } catch (e) {
      return false;
    }
    if (h.length !== rec.hash.length) return false;
    let diff = 0;
    for (let i = 0; i < h.length; i++) diff |= h.charCodeAt(i) ^ rec.hash.charCodeAt(i);
    return diff === 0;
  },
};
