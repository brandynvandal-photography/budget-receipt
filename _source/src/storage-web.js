/* storage adapter — localStorage with in-memory fallback + .bak */
/* Storage adapter — HTML artifact target.
   Tries localStorage (works when opened as a normal file/page); degrades
   to in-memory if the host blocks it (some sandboxed iframes do), exactly
   the mem-fallback the spec requires (§4.4). Corrupt blob -> snapshot to
   .bak, start from seed, tell the user (§8). One key, batched writes. */
(function (root) {
  "use strict";
  var KEY = "budget:v2:data";
  var MEM_LABEL = "memory only — use Export to keep data";
  var mem = null;
  var backend = null, label = MEM_LABEL;
  try {
    var t = "__budget_probe__";
    root.localStorage.setItem(t, "1");
    root.localStorage.removeItem(t);
    backend = root.localStorage;
    label = "saved in this browser";
  } catch (e) { backend = null; }

  var corrupted = false, saveFailed = false;

  // ---------- IndexedDB: a durable backup that survives localStorage eviction.
  // localStorage stays the fast, synchronous primary; every save also mirrors
  // to IDB, and load() recovers from IDB when localStorage is gone or corrupt.
  // All IDB ops are best-effort — a browser without it behaves exactly as
  // before (localStorage + memory).
  var IDB_DB = "stash", IDB_STORE = "kv", IDB_KEY = "data", idbReady = null;
  function idbOpen() {
    if (idbReady) return idbReady;
    idbReady = new Promise(function (resolve) {
      try {
        if (!root.indexedDB) return resolve(null);
        var req = root.indexedDB.open(IDB_DB, 1);
        req.onupgradeneeded = function () { try { req.result.createObjectStore(IDB_STORE); } catch (e) {} };
        req.onsuccess = function () { resolve(req.result); };
        req.onerror = function () { resolve(null); };
        req.onblocked = function () { resolve(null); };
      } catch (e) { resolve(null); }
    });
    return idbReady;
  }
  function idbGet() {
    return idbOpen().then(function (db) {
      if (!db) return void 0;
      return new Promise(function (resolve) {
        try {
          var rq = db.transaction(IDB_STORE, "readonly").objectStore(IDB_STORE).get(IDB_KEY);
          rq.onsuccess = function () { resolve(rq.result); };
          rq.onerror = function () { resolve(void 0); };
        } catch (e) { resolve(void 0); }
      });
    }).catch(function () { return void 0; });
  }
  function idbSet(val) {
    return idbOpen().then(function (db) {
      if (!db) return;
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction(IDB_STORE, "readwrite");
          tx.objectStore(IDB_STORE).put(val, IDB_KEY);
          tx.oncomplete = function () { resolve(); };
          tx.onerror = function () { resolve(); };
          tx.onabort = function () { resolve(); };
        } catch (e) { resolve(); }
      });
    }).catch(function () {});
  }

  // ---------- at-rest encryption (optional, tied to the app-lock PIN).
  // When on, the persisted blob (localStorage + IndexedDB) is an AES-GCM
  // envelope; `mem` stays plaintext (RAM only). The key is PBKDF2-derived from
  // the PIN and held only in memory — never written down. Forgetting the PIN
  // means the data is unrecoverable by design (Forgot PIN offers erase).
  var subtle = (root.crypto && root.crypto.subtle) ? root.crypto.subtle : null;
  var tenc = new TextEncoder(), tdec = new TextDecoder();
  var cryptoKey = null, encSalt = null;
  function b64(buf) { var b = new Uint8Array(buf), s = ""; for (var i = 0; i < b.length; i++) s += String.fromCharCode(b[i]); return btoa(s); }
  function ub64(s) { var bin = atob(s), b = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i); return b; }
  function deriveAesKey(pin, salt) {
    return subtle.importKey("raw", tenc.encode(pin), "PBKDF2", false, ["deriveKey"]).then(function (base) {
      return subtle.deriveKey({ name: "PBKDF2", salt: salt, iterations: 21e4, hash: "SHA-256" }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    });
  }
  function encryptData(data) {
    var iv = root.crypto.getRandomValues(new Uint8Array(12));
    return subtle.encrypt({ name: "AES-GCM", iv: iv }, cryptoKey, tenc.encode(JSON.stringify(data))).then(function (ct) {
      return { __enc: 1, kdf: "PBKDF2-SHA256-210k", salt: b64(encSalt), iv: b64(iv), ct: b64(ct) };
    });
  }

  // A write can start failing after boot (quota exceeded, private mode). We
  // fall over to memory; IndexedDB keeps working as the durable copy. `mem`
  // already holds the plaintext, so this must not touch it.
  function degradeToMemory() {
    backend = null;
    saveFailed = true;
    label = MEM_LABEL;
  }
  var replaced = false, SWAP = "stash.replaced";
  if (root.addEventListener) root.addEventListener("storage", function (e) {
    if (e.key === SWAP && e.newValue) { replaced = true; root.location.reload(); }
  });
  function persist(value) {
    idbSet(value);                         // durable backup (ciphertext when encrypted)
    if (!backend) return;
    try { backend.setItem(KEY, JSON.stringify(value)); } catch (e) { degradeToMemory(); }
  }
  root.BudgetStorage = {
    get label() { return label; },
    get corrupted() { return corrupted; },
    get saveFailed() { return saveFailed; },
    get encrypted() { return cryptoKey != null; },
    load: function () {
      return new Promise(function (resolve) {
        // 1) localStorage is authoritative when present (fast + always current)
        if (backend) {
          var raw = null;
          try { raw = backend.getItem(KEY); } catch (e) { raw = null; }
          if (raw != null) {
            var parsed = void 0;
            try { parsed = JSON.parse(raw); }
            catch (e) { try { backend.setItem(KEY + ".bak", raw); } catch (e2) {} corrupted = true; }
            if (parsed !== void 0) {
              if (parsed && parsed.__enc) { idbSet(parsed); return resolve(parsed); }  // encrypted → App decrypts
              mem = parsed;
              idbSet(parsed);              // keep the durable backup fresh
              return resolve(parsed);
            }
          }
        }
        // 2) localStorage empty (evicted), corrupt, or unavailable -> recover
        //    from the IndexedDB backup, then restore the fast localStorage copy
        idbGet().then(function (fromIdb) {
          if (fromIdb != null) {
            corrupted = false;
            try { if (backend) backend.setItem(KEY, JSON.stringify(fromIdb)); } catch (e) {}
            if (fromIdb && fromIdb.__enc) return resolve(fromIdb);
            mem = fromIdb;
            return resolve(fromIdb);
          }
          resolve(mem);
        }).catch(function () { resolve(mem); });
      });
    },
    save: function (data) {
      // mem is always plaintext (RAM only); the persisted copy is ciphertext when on
      if (replaced) return;
      mem = data;
      if (cryptoKey) { encryptData(data).then(function (v) { if (!replaced) persist(v); }).catch(function () {}); }
      else { persist(data); }
    },
    // Swap in a whole new store (linking a device) and ignore every later save
    // until the page reloads, so nothing still running can write the old one
    // back. Resolves once it is on disk. Other open tabs reload too.
    replace: function (data) {
      replaced = true;
      return (cryptoKey ? encryptData(data) : Promise.resolve(data)).then(function (v) {
        var ok = false;
        try { if (backend) { backend.setItem(KEY, JSON.stringify(v)); ok = true; } } catch (e) {}
        // no room: drop the old copy so the next load takes the backup below
        if (!ok) { try { root.localStorage.removeItem(KEY); } catch (e) {} }
        return idbSet(v).then(function () { try { root.localStorage.setItem(SWAP, String(Date.now())); } catch (e) {} });
      }).catch(function (e) { replaced = false; throw e; });
    },
    // unlock at boot: derive the key from the PIN + the stored envelope's salt
    // and decrypt. Resolves the plaintext data, or null on a wrong PIN.
    unlock: function (pin, env) {
      if (!subtle || !env || !env.__enc) return Promise.resolve(null);
      return deriveAesKey(pin, ub64(env.salt)).then(function (key) {
        return subtle.decrypt({ name: "AES-GCM", iv: ub64(env.iv) }, key, ub64(env.ct)).then(function (pt) {
          cryptoKey = key; encSalt = ub64(env.salt);
          return JSON.parse(tdec.decode(pt));
        });
      }).catch(function () { return null; });
    },
    // turn encryption on: fresh key, and immediately persist current data as
    // ciphertext (so a reload before the next save can't leave plaintext behind).
    enableEncryption: function (pin, data) {
      if (!subtle) return Promise.resolve(false);
      var salt = root.crypto.getRandomValues(new Uint8Array(16));
      return deriveAesKey(pin, salt).then(function (key) {
        cryptoKey = key; encSalt = salt; mem = data;
        return encryptData(data);
      }).then(function (env) { persist(env); return true; });
    },
    // turn encryption off: drop the key, rewrite the store as plaintext.
    disableEncryption: function (data) {
      cryptoKey = null; encSalt = null; mem = data;
      persist(data);
      return Promise.resolve(true);
    },
    // right-to-erasure: remove the local copy AND the durable IndexedDB backup,
    // so nothing is recovered on next load. Returns a Promise.
    wipe: function () {
      cryptoKey = null; encSalt = null;
      try { if (backend) { backend.removeItem(KEY); backend.removeItem(KEY + ".bak"); } } catch (e) {}
      mem = null;
      return idbOpen().then(function (db) {
        if (!db) return;
        return new Promise(function (resolve) {
          try {
            var tx = db.transaction(IDB_STORE, "readwrite");
            tx.objectStore(IDB_STORE).delete(IDB_KEY);
            tx.oncomplete = function () { resolve(); };
            tx.onerror = function () { resolve(); };
            tx.onabort = function () { resolve(); };
          } catch (e) { resolve(); }
        });
      }).catch(function () {});
    },
  };
})(typeof globalThis !== "undefined" ? globalThis : (typeof self !== "undefined" ? self : this));

