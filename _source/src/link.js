/* =====================================================================
   LINK A DEVICE (`BudgetLink`): puts a second device on the first one's
   account, so both share one synced copy.

   The first device locks its two account keys with a one-time code and leaves
   the locked package on the relay. The second device needs the code to find
   the package and to open it. The code itself is never sent anywhere: both the
   package's address and the key that opens it are derived from it.
     code -> PBKDF2 -> 64 bytes: 32 = address (a throwaway bearer), 32 = AES key
   The code carries 75 random bits, so the package can't be guessed open.
   ===================================================================== */
(function (root) {
  "use strict";
  var ABC = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"; // no I L O U: easy to misread
  var ROUNDS = 210000, MINUTES = 10, SLACK = 5 * 6e4;

  /* ---------------- the code ---------------- */
  // 15 random letters and one check letter that catches most typing slips.
  function checkLetter(s) {
    var n = 0;
    for (var i = 0; i < 15; i++) n += ABC.indexOf(s.charAt(i)) * (i + 1);
    return ABC.charAt(n % 31);
  }
  function newCode() {
    var r = root.crypto.getRandomValues(new Uint8Array(15)), s = "";
    for (var i = 0; i < 15; i++) s += ABC.charAt(r[i] & 31);
    return s + checkLetter(s);
  }
  function pretty(code) { return String(code || "").replace(/(.{4})(?=.)/g, "$1-"); }
  // What someone typed or pasted, as plain letters (look-alikes corrected).
  function clean(typed) {
    return String(typed || "").toUpperCase().replace(/O/g, "0").replace(/[IL]/g, "1").replace(/[^0-9A-Z]/g, "").slice(0, 16);
  }
  function valid(code) { return /^[0-9A-HJKMNP-TV-Z]{16}$/.test(code) && checkLetter(code) === code.charAt(15); }

  /* ---------------- the locked package ---------------- */
  function b64(buf) { var b = new Uint8Array(buf), s = ""; for (var i = 0; i < b.length; i++) s += String.fromCharCode(b[i]); return btoa(s); }
  function unb64(s) { var bin = atob(s), b = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i); return b; }
  function derive(code) {
    var subtle = root.crypto.subtle, enc = new TextEncoder();
    return subtle.importKey("raw", enc.encode(code), "PBKDF2", false, ["deriveBits"]).then(function (base) {
      return subtle.deriveBits({ name: "PBKDF2", salt: enc.encode("inmystash-link-v1"), iterations: ROUNDS, hash: "SHA-256" }, base, 512);
    }).then(function (bits) {
      var all = new Uint8Array(bits);
      return subtle.importKey("raw", all.slice(32), "AES-GCM", false, ["encrypt", "decrypt"]).then(function (key) {
        return { bearer: "link_" + b64(all.slice(0, 32)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""), key: key };
      });
    });
  }
  // -> { bearer, blob, exp }
  function seal(code, keys, now) {
    var exp = now + MINUTES * 6e4, iv = root.crypto.getRandomValues(new Uint8Array(12));
    return derive(code).then(function (d) {
      return root.crypto.subtle.encrypt({ name: "AES-GCM", iv: iv }, d.key, new TextEncoder().encode(JSON.stringify({ v: 1, keys: keys, exp: exp })))
        .then(function (ct) { return { bearer: d.bearer, blob: b64(iv) + "." + b64(ct), exp: exp }; });
    });
  }
  // d = derive(code). Rejects with "link_expired" or "link_unreadable".
  function open(d, blob, now) {
    var p = String(blob).split(".");
    return root.crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(p[0]) }, d.key, unb64(p[1] || "")).then(function (buf) {
      return JSON.parse(new TextDecoder().decode(buf));
    }).catch(function () { throw new Error("link_unreadable"); }).then(function (x) {
      if (!x || !x.keys || !x.keys.userSecret || !x.keys.vaultKey) throw new Error("link_unreadable");
      if (now > x.exp + SLACK) throw new Error("link_expired"); // slack: phones' clocks differ
      return x.keys;
    });
  }

  /* ---------------- joining (pure) ---------------- */
  // Entries a person typed. Bank rows and scheduled ones come back by
  // themselves, and the same bank connected twice gives every row a new id, so
  // carrying those over would count each purchase twice.
  function typed(e) { return !!e && !!e.id && !/^(sf-|rec)/.test(String(e.id)); }
  function bankNames(d) {
    var seen = {};
    return (((d && d.settings) || {}).bankLinks || []).map(function (l) { return (l && l.institution && l.institution.name) || "your bank"; })
      .filter(function (n) { return seen[n] ? false : (seen[n] = true); });
  }
  // The store a device has after it joins: the other device's copy, plus
  // whatever was typed here. The PIN stays with this device.
  // -> { data, kept, banks, dropped, missing }
  function join(theirs, mine, keys, now) {
    var data = JSON.parse(JSON.stringify(theirs)), kept = 0;
    mine = mine || {};
    var gone = {}, del = data.deleted || {};
    (del.txns || []).concat(del.income || []).forEach(function (s) { gone[String(s).split("@")[0]] = 1; });
    ["txns", "income"].forEach(function (list) {
      var ids = {}, same = {};
      var sig = function (e) { return [e.date, e.amount, String(e.merchant || e.source || "").trim().toLowerCase()].join("|"); };
      (data[list] = data[list] || []).forEach(function (e) { ids[e.id] = 1; if (typed(e)) same[sig(e)] = 1; });
      (mine[list] || []).filter(typed).forEach(function (e) {
        if (ids[e.id] || gone[e.id] || same[sig(e)]) return;
        e = JSON.parse(JSON.stringify(e));
        if (e.categoryId) e.categoryId = category(data, mine, e.categoryId);
        data[list].push(e);
        kept++;
      });
      data[list].sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
    });
    var s = data.settings = data.settings || {};
    s.relayKeys = { userSecret: keys.userSecret, vaultKey: keys.vaultKey };
    s.linked = 1;
    s.onboarded = true;
    if (mine.settings && mine.settings.lock) s.lock = mine.settings.lock;
    else delete s.lock;
    // A hair newer than the copy it came from, so `linked` spreads but any
    // real change made on the other device still wins.
    data.settingsTs = (data.settingsTs || 0) + 1;
    data.updatedAt = Math.max(now, (data.updatedAt || 0) + 1);
    var banks = bankNames(theirs), dropped = bankNames(mine);
    return { data: data, kept: kept, banks: banks, dropped: dropped,
      missing: dropped.filter(function (n) { return banks.indexOf(n) < 0; }) };
  }
  // A category made on this device: match it by name, else bring it along.
  function category(data, mine, id) {
    var has = (data.categories || []).some(function (c) { return c.id === id; });
    if (has) return id;
    var c = (mine.categories || []).filter(function (x) { return x.id === id; })[0];
    if (!c) return null;
    var twin = data.categories.filter(function (x) { return String(x.name).toLowerCase() === String(c.name).toLowerCase(); })[0];
    if (twin) return twin.id;
    data.categories.push(JSON.parse(JSON.stringify(c)));
    return id;
  }

  /* ---------------- the PIN stays on its device ---------------- */
  // settings.lock guards one device's store, so it must not ride device sync.
  function withLock(d, lock) {
    if (!d || !d.settings) return d;
    var s = Object.assign({}, d.settings);
    if (lock) s.lock = lock;
    else delete s.lock;
    return Object.assign({}, d, { settings: s });
  }

  root.BudgetLink = { newCode: newCode, pretty: pretty, clean: clean, valid: valid, derive: derive, seal: seal, open: open,
    join: join, withLock: withLock, MINUTES: MINUTES };
})(typeof globalThis !== "undefined" ? globalThis : this);
