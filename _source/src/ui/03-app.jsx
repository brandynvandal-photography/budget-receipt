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
  // Background device sync: the full store, E2E-encrypted on THIS device with
  // the vault key, lives in the relay. Every sync reads the cloud copy, merges
  // (BudgetSync.cloudCycle) and only then saves, so no device can overwrite
  // another's changes. It runs at launch, 15s after a change, when the app
  // returns to the foreground or comes back online, and every few minutes
  // while it's on screen.
  const cloud = useRef({ running: false, again: false, timer: 0, lastAt: 0 });
  const bootRef = useRef(false);
  bootRef.current = bootLoaded; // never sync before the saved store has loaded
  const cloudSync = useCallback(() => {
    const st = cloud.current;
    const P = window.BankProviderRelay;
    const S = window.BudgetSync;
    if (!bootRef.current || !P || !P.snapGet || !S || !S.cloudCycle) return Promise.resolve();
    sweepLinkDrop();
    if (!(window.__stashHasRelayId && window.__stashHasRelayId())) return Promise.resolve();
    clearTimeout(st.timer);
    st.timer = 0;
    if (st.running) {
      st.again = true;
      return st.now;
    }
    st.running = true;
    st.lastAt = Date.now();
    const later = (ms) => {
      if (!st.timer) st.timer = setTimeout(cloudSync, ms);
    };
    // The PIN belongs to this device (see link.js): hide it from the merge.
    const bare = (d) => BL.withLock(d, null);
    const myLock = () => ((dataRef.current || {}).settings || {}).lock;
    return (st.now = S.cloudCycle({
      get: () =>
        P.snapGet().then((r) => {
          const d = r.text ? JSON.parse(r.text) : null;
          if (d && !validShape(d)) throw new Error("snapshot_unreadable");
          return { data: bare(d && (d.schemaVersion || 1) < SCHEMA_VERSION ? applyMigrations(d) : d), ts: r.ts };
        }),
      // sent along because app versions before .58 still take the PIN from here
      put: (d, ts) => P.snapPut(JSON.stringify(BL.withLock(d, myLock())), ts),
      local: () => bare(dataRef.current),
      apply: (merged) => {
        // Settings fields remount when data arrives, which would drop
        // half-typed text: wait until nobody is typing or in a sheet.
        const el = document.activeElement;
        if ((el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) || document.querySelector(".sheet")) return false;
        const base = dataRef.current;
        setDataRaw((prev) => {
          // an edit queued in this same instant isn't in base yet: merge it too
          const next = BL.withLock(!prev || prev === base ? merged : S.mergeData(prev, merged), ((prev || base).settings || {}).lock);
          dataRef.current = next;
          clearTimeout(saveTimer.current); // it may hold the pre-merge store
          saveTimer.current = setTimeout(() => {
            try {
              STORE.save(next);
            } catch (e) {}
          }, 0);
          return next;
        });
        setRev((n) => n + 1);
        return true;
      },
    })
      .then((r) => {
        if (r.deferred) later(15e3);
        else if (r.conflict) later(6e4);
      })
      .catch(() => {}) // recorded by the relay client; the next trigger retries
      .then(() => {
        st.running = false;
        if (st.again) {
          st.again = false;
          later(2e3);
        }
      }));
  }, []);
  const cloudSeen = useRef(null);
  useEffect(() => {
    if (!bootLoaded) return;
    if (!cloudSeen.current) {
      if (!(window.__stashHasRelayId && window.__stashHasRelayId())) return;
      cloudSeen.current = data;
      cloudSync(); // launch (or the first bank just gave this device an identity)
      return;
    }
    if (cloudSeen.current === data) return;
    cloudSeen.current = data;
    clearTimeout(cloud.current.timer);
    cloud.current.timer = setTimeout(cloudSync, 15e3);
  }, [data, bootLoaded, cloudSync]);
  useEffect(() => {
    const fresh = () => Date.now() - cloud.current.lastAt < 1e4;
    const onVis = () => {
      // leaving: save a pending change now, the timer may never fire
      if (document.visibilityState === "hidden") {
        if (cloud.current.timer) cloudSync();
      } else if (!fresh()) cloudSync();
    };
    const every = setInterval(() => {
      if (document.visibilityState === "visible" && !fresh()) cloudSync();
    }, 18e4);
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("online", cloudSync);
    return () => {
      clearInterval(every);
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("online", cloudSync);
    };
  }, [cloudSync]);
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
        onForgot={eraseDevice}
      />
    );
  if (data === null)
    return (
      <div className="shell">
        <div className="boot">Opening In My Stash…</div>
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
        cloudSync,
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
