/* encrypted multi-device sync (merge + crypto + transport) */
/* =====================================================================
   SYNC — encrypted multi-device sync through the user's own private
   GitHub repo. Design rules:
     · End-to-end encrypted: AES-GCM with a key derived (PBKDF2) from a
       passphrase that never leaves the device. GitHub stores ciphertext.
     · Merge, don't clobber: transactions/income union by id, deletions
       carried as tombstones so a delete on one device sticks everywhere.
     · Sync config (token/passphrase) lives in ITS OWN storage key and is
       never part of the exported/synced data blob.
   mergeData is pure and unit-tested; crypto + transport are thin.
   ===================================================================== */
(function (root) {
  "use strict";

  /* ---------------- merge (pure) ---------------- */
  // Union two record lists by id. When BOTH sides have the same id (an
  // edited record), the copy with the higher per-record `_m` (modified-at)
  // wins; records without `_m` tie, and ties keep the newer blob's copy
  // (newerList is passed first).
  // dead is a map of id -> tombstone time: Infinity for plain tombstones
  // (always dead), a millisecond timestamp for intentional deletes of auto
  // entries. A record RECREATED after the delete (_m newer than the
  // tombstone) survives — that's how "set income again" revives a deposit.
  function unionById(newerList, olderList, dead) {
    var byId = {}, out = [];
    function consider(item) {
      if (!item || !item.id) return;
      var dts = dead[item.id];
      if (dts !== undefined && !((item._m || 0) > dts)) return;
      var cur = byId[item.id];
      if (!cur) { byId[item.id] = item; out.push(item); return; }
      if ((item._m || 0) > (cur._m || 0)) {
        // _c (created) never changes; a copy edited on an older build lacks
        // it, so carry it over or the bank anchor would re-count the entry
        if (item._c == null && cur._c != null) item = Object.assign({}, item, { _c: cur._c });
        out[out.indexOf(cur)] = item;
        byId[item.id] = item;
      } else if (cur._c == null && item._c != null) {
        var kept = Object.assign({}, cur, { _c: item._c });
        out[out.indexOf(cur)] = kept;
        byId[item.id] = kept;
      }
    }
    (newerList || []).forEach(consider);
    (olderList || []).forEach(consider);
    return out;
  }
  function unionList(a, b) {
    var seen = {}, out = [];
    (a || []).concat(b || []).forEach(function (id) {
      if (!seen[id]) { seen[id] = 1; out.push(id); }
    });
    return out;
  }
  // local & remote are full data blobs (or null). Newer updatedAt wins for
  // scalar state; records union by id minus tombstones from EITHER side.
  function mergeData(local, remote) {
    if (!local) return remote;
    if (!remote) return local;
    var newer = (local.updatedAt || 0) >= (remote.updatedAt || 0) ? local : remote;
    // Settings-driven auto entries for the CURRENT month: a PLAIN tombstone
    // ("recinc-2026-07") is a stale wipe artifact — it must neither kill the
    // freshly-materialized deposit nor keep circulating between devices. Only
    // a TIMESTAMPED tombstone ("recinc-2026-07@<ms>", an intentional in-app
    // delete) is honored. Older months keep plain-tombstone behavior.
    var now = new Date();
    var CUR = now.getFullYear() + "-" + ("0" + (now.getMonth() + 1)).slice(-2);
    var staleIds = {};
    staleIds["recinc-" + CUR] = 1;
    staleIds["recsave-" + CUR] = 1;
    var dropStale = function (id) { return !staleIds[id]; };   // plain stale ids only
    // Plain (untimestamped) sf- tombstones are a retired class: old purge
    // bugs mass-produced them and they re-erase re-imported history on every
    // merge. Scrub them from both sides — the cloud copy heals on next push.
    var scrubSf = function (l) { return (l || []).filter(function (id) { return !(String(id).indexOf("sf-") === 0 && String(id).indexOf("@") < 0); }); };
    var delTx = unionList(scrubSf(local.deleted && local.deleted.txns), scrubSf(remote.deleted && remote.deleted.txns))
      .filter(dropStale);
    var delIn = unionList(scrubSf(local.deleted && local.deleted.income), scrubSf(remote.deleted && remote.deleted.income))
      .filter(dropStale);
    // dead maps match by BASE id; value = tombstone time (Infinity when plain)
    var stamp = function (map, id) {
      var parts = id.split("@");
      var ts = parts.length > 1 ? (+parts[1] || Infinity) : Infinity;
      var base = parts[0];
      map[base] = Math.max(map[base] || 0, ts);
    };
    var deadTx = {}; delTx.forEach(function (id) { stamp(deadTx, id); });
    var deadIn = {}; delIn.forEach(function (id) { stamp(deadIn, id); });
    var older = newer === local ? remote : local;
    var merged = JSON.parse(JSON.stringify(newer));
    // NEWER side listed first: when the same id exists on both sides (an
    // edit), the more recently-updated device's copy wins — a stale device
    // can no longer revert another device's edit.
    merged.txns = unionById(newer.txns, older.txns, deadTx)
      .sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
    merged.income = unionById(newer.income, older.income, deadIn)
      .sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
    // Over the cap, keep the newest by delete time, the same choice whichever
    // device merges (a positional cut made two devices disagree forever).
    var cap = function (l) {
      if (l.length <= 1000) return l;
      var at = function (id) { return +String(id).split("@")[1] || 0; };
      return l.slice().sort(function (a, b) { return at(a) - at(b) || (a < b ? -1 : a > b ? 1 : 0); }).slice(-1000);
    };
    merged.deleted = { txns: cap(delTx), income: cap(delIn) };
    // The Monthly plan (settings + bills) carries its OWN clock, because the
    // blob-level updatedAt is bumped by automatic writes (materialized
    // deposits/bills) — a device with a stale plan must not clobber a newer
    // plan just because it opened the app more recently.
    var lts = local.settingsTs || 0, rts = remote.settingsTs || 0;
    if (lts !== rts) {
      var planSide = lts > rts ? local : remote;
      if (planSide.settings) merged.settings = JSON.parse(JSON.stringify(planSide.settings));
      if (planSide.bills !== undefined) merged.bills = JSON.parse(JSON.stringify(planSide.bills));
    }
    // Linked devices stay linked whichever plan wins.
    if ((local.settings || {}).linked || (remote.settings || {}).linked) (merged.settings = merged.settings || {}).linked = 1;
    merged.settingsTs = Math.max(lts, rts);
    merged.updatedAt = Math.max(local.updatedAt || 0, remote.updatedAt || 0);
    return merged;
  }

  /* ---------------- relay sync cycle (pure control flow) ---------------- */
  // Order-free fingerprint: two stores with the same content compare equal
  // whatever their key or list order. updatedAt is ignored on purpose, so two
  // devices holding the same data never keep re-pushing to each other.
  function canon(v, key) {
    if (Array.isArray(v)) {
      var parts = v.map(function (x) { return canon(x); });
      if (key === "txns" || key === "income") parts.sort();
      return "[" + parts.join(",") + "]";
    }
    if (v && typeof v === "object") {
      return "{" + Object.keys(v).filter(function (k) { return v[k] !== undefined && k !== "updatedAt"; }).sort()
        .map(function (k) { return JSON.stringify(k) + ":" + canon(v[k], k); }).join(",") + "}";
    }
    return JSON.stringify(v === undefined ? null : v);
  }
  function sameContent(a, b) { return a === b || (!!a && !!b && canon(a) === canon(b)); }
  // One full sync: read the cloud copy, merge it with the CURRENT local store,
  // and only then save, telling the server which version the merge was based
  // on. If another device saved in between, the server says conflict and the
  // cycle starts over from the newer copy. A failed read rejects before any
  // write, so an unreachable or unreadable cloud copy is never overwritten.
  //   io.get()        -> Promise<{ data|null, ts }>   (rejects on failure)
  //   io.put(data,ts) -> Promise<{ conflict, ts }>
  //   io.local()      -> the store as it is right now
  //   io.apply(data)  -> false to postpone (e.g. someone is typing)
  function cloudCycle(io, tries) {
    var left = tries == null ? 3 : tries;
    return io.get().then(function (got) {
      var local = io.local(), remote = got.data;
      if (!local) return { pushed: false, changed: false };
      var merged = mergeData(local, remote), changed = !sameContent(merged, local);
      if (changed && io.apply(merged) === false) return { deferred: true, pushed: false, changed: false };
      if (remote && sameContent(merged, remote)) return { pushed: false, changed: changed };
      var empty = !(merged.txns || []).length && !(merged.income || []).length && !(((merged.settings || {}).bankLinks) || []).length;
      if (!remote && empty) return { pushed: false, changed: changed };   // nothing worth saving yet
      return io.put(merged, got.ts || 0).then(function (res) {
        if (!res.conflict) return { pushed: true, changed: changed };
        if (left <= 1) return { conflict: true, pushed: false, changed: changed };
        return cloudCycle(io, left - 1);
      });
    });
  }

  /* ---------------- crypto (WebCrypto, async) ---------------- */
  var subtle = (root.crypto && root.crypto.subtle) ? root.crypto.subtle : null;
  var enc = new TextEncoder(), dec = new TextDecoder();
  function b64(buf) {
    var bytes = new Uint8Array(buf), s = "";
    for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s);
  }
  function unb64(s) {
    var bin = atob(s), bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }
  function deriveKey(passphrase, salt) {
    return subtle.importKey("raw", enc.encode(passphrase), "PBKDF2", false, ["deriveKey"])
      .then(function (base) {
        return subtle.deriveKey(
          { name: "PBKDF2", salt: salt, iterations: 210000, hash: "SHA-256" },
          base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
      });
  }
  function encryptJSON(obj, passphrase) {
    var salt = root.crypto.getRandomValues(new Uint8Array(16));
    var iv = root.crypto.getRandomValues(new Uint8Array(12));
    return deriveKey(passphrase, salt).then(function (key) {
      return subtle.encrypt({ name: "AES-GCM", iv: iv }, key, enc.encode(JSON.stringify(obj)));
    }).then(function (ct) {
      return { v: 1, kdf: "PBKDF2-SHA256-210k", salt: b64(salt), iv: b64(iv), ct: b64(ct) };
    });
  }
  function decryptJSON(payload, passphrase) {
    return deriveKey(passphrase, unb64(payload.salt)).then(function (key) {
      return subtle.decrypt({ name: "AES-GCM", iv: unb64(payload.iv) }, key, unb64(payload.ct));
    }).then(function (pt) { return JSON.parse(dec.decode(pt)); });
  }

  /* ---------------- GitHub transport ---------------- */
  var PATH = "budget.enc.json";
  function ghUrl(cfg) {
    return "https://api.github.com/repos/" + cfg.repo + "/contents/" + PATH;
  }
  function ghHeaders(cfg) {
    return {
      "Authorization": "Bearer " + cfg.token,
      "Accept": "application/vnd.github+json",
      "Content-Type": "application/json",
    };
  }
  // -> { payload|null, sha|null }; throws on auth/network problems
  function pull(cfg) {
    return fetch(ghUrl(cfg), { headers: ghHeaders(cfg) }).then(function (r) {
      if (r.status === 404) return { payload: null, sha: null };  // first sync ever
      if (!r.ok) throw new Error("GitHub said " + r.status + " — check repo name & token");
      return r.json().then(function (j) {
        var raw = atob((j.content || "").replace(/\n/g, ""));
        return { payload: JSON.parse(raw), sha: j.sha };
      });
    });
  }
  function push(cfg, payload, sha) {
    var body = {
      message: "sync " + new Date().toISOString(),
      content: btoa(JSON.stringify(payload)),
    };
    if (sha) body.sha = sha;
    return fetch(ghUrl(cfg), { method: "PUT", headers: ghHeaders(cfg), body: JSON.stringify(body) })
      .then(function (r) {
        if (r.status === 409 || r.status === 422) return { conflict: true };
        if (!r.ok) throw new Error("GitHub said " + r.status + " on save — check token permissions");
        return { conflict: false };
      });
  }

  /* ---------------- the sync cycle ---------------- */
  // pull -> decrypt -> merge with local -> encrypt -> push (retry once on
  // conflict). Returns { data, pushed } — data is what the app should use.
  function syncNow(cfg, localData, attempt) {
    return pull(cfg).then(function (got) {
      var remoteData = null;
      var decP = got.payload
        ? decryptJSON(got.payload, cfg.pass).catch(function () {
            throw new Error("Couldn't decrypt — is the passphrase the same on both devices?");
          })
        : Promise.resolve(null);
      return decP.then(function (rd) {
        remoteData = rd;
        var merged = mergeData(localData, remoteData);
        var same = remoteData && JSON.stringify(merged) === JSON.stringify(remoteData);
        if (same) return { data: merged, pushed: false };
        return encryptJSON(merged, cfg.pass).then(function (payload) {
          return push(cfg, payload, got.sha).then(function (res) {
            if (res.conflict) {
              if (attempt >= 1) throw new Error("Sync conflict — try again in a moment");
              return syncNow(cfg, merged, 1);   // someone else pushed; re-pull & merge
            }
            return { data: merged, pushed: true };
          });
        });
      });
    });
  }

  var api = { mergeData: mergeData, sameContent: sameContent, cloudCycle: cloudCycle, encryptJSON: encryptJSON, decryptJSON: decryptJSON,
    pull: pull, push: push, syncNow: syncNow, PATH: PATH };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.BudgetSync = api;
})(typeof globalThis !== "undefined" ? globalThis : (typeof self !== "undefined" ? self : this));

