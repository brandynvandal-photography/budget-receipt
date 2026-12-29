/* BankProviderRelay — the REAL, SimpleFIN-backed provider (talks to the
   deployed Cloudflare relay). The app keeps the mock as the default; a
   Settings toggle (settings.bankProviderMode === "relay") switches BankConnect
   to this. mode:"redirect" — real linking opens the bank's own login at the
   SimpleFIN bridge; Stash never sees credentials. See stash-relay/ for the
   backend + INTEGRATION.md. */
(function (root) {
  "use strict";
  var RELAY_BASE = "https://stash-relay.inmystash.workers.dev";
  function b64(bytes) { var s = ""; for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]); return btoa(s); }
  function b64url(bytes) { return b64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); }
  function rnd(n) { var a = new Uint8Array(n); crypto.getRandomValues(a); return a; }
  // Key custody: with the app-lock ON these secrets live only in MEMORY —
  // installed after PIN unlock from settings.relayKeys inside the encrypted
  // store — so no plaintext copy sits on disk next to the encrypted ledger.
  // Without a lock they persist in localStorage as before.
  var memKeys = {}, erasing = false, saving = Promise.resolve();
  function keep(name, gen) {
    if (memKeys[name]) return memKeys[name];
    var v = null;
    try { v = localStorage.getItem(name); } catch (e) {}
    if (!v) { v = gen(); if (!root.__stashLockOn) { try { localStorage.setItem(name, v); } catch (e) {} } }
    memKeys[name] = v;
    return v;
  }
  root.__stashInstallRelayKeys = function (keys, lockOn) {
    root.__stashLockOn = !!lockOn;
    var NAMES = { userSecret: "stash.relay.userSecret", vaultKey: "stash.relay.vaultKey" };
    Object.keys(NAMES).forEach(function (k) {
      if (keys && keys[k]) {
        memKeys[NAMES[k]] = keys[k];
        if (!lockOn) { try { localStorage.setItem(NAMES[k], keys[k]); } catch (e) {} }
      }
    });
    if (lockOn) { try { localStorage.removeItem(NAMES.userSecret); localStorage.removeItem(NAMES.vaultKey); } catch (e) {} }
  };
  root.__stashHasRelayId = function () { var v = null; try { v = localStorage.getItem("stash.relay.userSecret"); } catch (e) {} return !!(memKeys["stash.relay.userSecret"] || v); };
  var userSecret = function () { return keep("stash.relay.userSecret", function () { return b64url(rnd(32)); }); };
  var vaultKey = function () { return keep("stash.relay.vaultKey", function () { return b64(rnd(32)); }); };
  // `as` calls with another account's secret (only used to link a device)
  function callApi(method, path, body, as) {
    return fetch(RELAY_BASE + path, {
      method: method,
      headers: { "Authorization": "Bearer " + (as || userSecret()), "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) throw new Error((j && j.error) || ("http_" + r.status));
        return j;
      });
    }, function () {
      // fetch itself failed: offline, DNS, the relay down or unreachable.
      // Browsers word this differently ("Failed to fetch", "Load failed");
      // one code lets the UI say so plainly.
      throw new Error(typeof navigator !== "undefined" && navigator.onLine === false ? "offline" : "relay_unreachable");
    });
  }
  var relay = {
    provider: "simplefin", label: "SimpleFIN", readOnly: true, mode: "redirect",
    startLink: function () { return callApi("POST", "/link/start").then(function (r) { return { session: {}, mode: "redirect", connectUrl: r.connectUrl }; }); },
    complete: function (session, cred) { return callApi("POST", "/connections", { setupToken: cred && cred.setupToken, vaultKey: vaultKey() }); },
    listAccounts: function () { return callApi("GET", "/connections").then(function (r) { return r.connections || []; }); },
    fetchTransactions: function (connectionId, sinceISO) {
      var days = 90; if (sinceISO) { var d = Math.ceil((Date.now() - new Date(sinceISO).getTime()) / 864e5); if (d > 0) days = Math.min(365, d); }
      return callApi("POST", "/connections/" + connectionId + "/transactions", { vaultKey: vaultKey(), sinceDays: days }).then(function (r) { return { transactions: r.transactions || [], balances: r.balances || [], institutions: r.institutions || [] }; });
    },
    disconnect: function (connectionId) { return callApi("DELETE", "/connections/" + connectionId, { vaultKey: vaultKey() }).catch(function () { return true; }); },
    redeem: function (code) { return callApi("POST", "/entitlement", { code: code }); },
    // Background device sync: the FULL store is AES-GCM-encrypted HERE with
    // the device vault key before upload — the relay only ever holds
    // ciphertext it cannot read (vaultKey is never sent on these calls).
    // snapGet -> { text|null, ts }; REJECTS on any failure (offline, relay
    // down, can't decrypt) so callers can't mistake "unknown" for "empty".
    snapGet: function () {
      return readSnap().then(function (v) { snapMark(true); return v; }, function (e) { snapMark(false, e); throw e; });
    },
    // snapPut(text, ifTs) -> { conflict, ts }. ifTs is the version the text was
    // merged from; the relay refuses (409) if the cloud copy has moved on.
    snapPut: function (plain, ifTs) {
      return saving = importVaultAes().then(function (k) {
        var iv = rnd(12);
        return crypto.subtle.encrypt({ name: "AES-GCM", iv: iv }, k, new TextEncoder().encode(plain)).then(function (ct) {
          if (erasing) throw new Error("erasing");
          return callApi("PUT", "/snapshot", { blob: b64(iv) + "." + b64(new Uint8Array(ct)), ifTs: ifTs || 0 });
        });
      }).then(function (r) { snapMark(true); return { conflict: false, ts: r.ts || 0 }; }, function (e) {
        if (/^(conflict|http_409)$/.test(String((e && e.message) || e))) return { conflict: true };
        snapMark(false, e); throw e;
      });
    },
    // Linking a device (link.js). keys(): this device's account, made on first
    // use. The locked package waits under a throwaway account of its own.
    keys: function () { return { userSecret: userSecret(), vaultKey: vaultKey() }; },
    readAs: function (keys) { return readSnap(keys); },
    dropPut: function (bearer, blob) { return callApi("PUT", "/snapshot", { blob: blob }, bearer); },
    dropGet: function (bearer) { return callApi("GET", "/snapshot", null, bearer).then(function (r) { return (r && r.blob) || null; }); },
    dropClear: function (bearer) { return callApi("DELETE", "/account", {}, bearer); },
    // Erase everything the relay holds for this account: the sync copy, every
    // bank connection and the pass record. Waits for a save already on its way
    // and blocks new ones, so nothing lands after the erase.
    eraseAccount: function () {
      erasing = true;
      return saving.catch(function () {}).then(function () {
        return callApi("DELETE", "/account", { vaultKey: vaultKey() });
      }).catch(function (e) { erasing = false; throw e; });
    },
  };
  // Device-sync status for Settings › Sync across devices (and the
  // diagnostic report): last good round-trip time, last error.
  function snapMark(ok, err) {
    try {
      var st = JSON.parse(localStorage.getItem("stash.snap.status") || "{}") || {};
      if (ok) { st.at = Date.now(); st.err = ""; }
      else { st.err = String((err && err.message) || err || "error").slice(0, 80); st.errAt = Date.now(); }
      localStorage.setItem("stash.snap.status", JSON.stringify(st));
    } catch (e) {}
  }
  function readSnap(as) {
    return callApi("GET", "/snapshot", null, as && as.userSecret).then(function (r) {
      if (!r || !r.blob) return { text: null, ts: (r && r.ts) || 0 };
      var parts = String(r.blob).split(".");
      var iv = Uint8Array.from(atob(parts[0]), function (c) { return c.charCodeAt(0); });
      var ct = Uint8Array.from(atob(parts[1]), function (c) { return c.charCodeAt(0); });
      return importVaultAes(as && as.vaultKey).then(function (k) { return crypto.subtle.decrypt({ name: "AES-GCM", iv: iv }, k, ct); })
        .then(function (buf) { return { text: new TextDecoder().decode(buf), ts: r.ts || 0 }; },
          function () { throw new Error("snapshot_unreadable"); });
    });
  }
  function importVaultAes(key) {
    var raw = Uint8Array.from(atob(key || vaultKey()), function (c) { return c.charCodeAt(0); });
    return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
  }
  root.BankProviderRelay = relay;

  // Plaid provider — no per-user account: the user just logs into their bank via
  // Plaid Link. Shares the relay's fetch/disconnect (same Worker endpoints,
  // same on-device keys); only the LINK step differs (mode "plaid-link"). The
  // client loads Plaid's Link SDK on demand and opens it with the link token.
  root.BankProviderPlaid = {
    provider: "plaid", label: "Plaid", readOnly: true, mode: "plaid-link",
    startLink: function () { return callApi("POST", "/plaid/link-token").then(function (r) { return { mode: "plaid-link", linkToken: r.linkToken }; }); },
    complete: function (session, cred) { return callApi("POST", "/connections", { publicToken: cred && cred.publicToken, institution: cred && cred.institution, vaultKey: vaultKey() }); },
    listAccounts: relay.listAccounts,
    fetchTransactions: relay.fetchTransactions,
    disconnect: relay.disconnect,
  };
})(typeof globalThis !== "undefined" ? globalThis : (typeof self !== "undefined" ? self : this));
