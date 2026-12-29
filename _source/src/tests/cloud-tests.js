/* device-sync cycle tests: several devices against a fake relay (async) */
(function (root) {
  "use strict";
  function runCloudTests(S) {
    var pass = 0, fail = 0, log = [];
    function ok(name, cond, detail) {
      if (cond) { pass++; log.push(["ok", name]); }
      else { fail++; log.push(["fail", name + (detail ? "  [" + detail + "]" : "")]); }
    }
    var copy = function (x) { return JSON.parse(JSON.stringify(x)); };
    var clock = 1000, tick = function () { return ++clock; };
    function store(over) {
      return Object.assign({ updatedAt: 1, settingsTs: 0, settings: { targetRunway: 3 }, categories: [], overrides: {}, merchantMap: {},
        sinkingFunds: [], deleted: { txns: [], income: [] }, txns: [], income: [] }, over);
    }
    var rec = function (id, amount) { var t = tick(); return { id: id, date: "2026-07-0" + (1 + t % 9), amount: amount || 100, _m: t, _c: t }; };
    function Relay() { this.snap = null; this.ts = 0; this.puts = 0; this.down = false; }
    Relay.prototype.get = function () {
      if (this.down) return Promise.reject(new Error("relay_unreachable"));
      return Promise.resolve({ data: this.snap && copy(this.snap), ts: this.ts });
    };
    Relay.prototype.put = function (d, ifTs) {
      if (this.beforePut) { var f = this.beforePut; this.beforePut = null; f(); }
      if (this.down) return Promise.reject(new Error("relay_unreachable"));
      if (ifTs !== undefined && ifTs !== this.ts) return Promise.resolve({ conflict: true });
      this.snap = copy(d); this.ts++; this.puts++;
      return Promise.resolve({ conflict: false, ts: this.ts });
    };
    function Device(relay, data) { this.r = relay; this.d = data; this.typing = false; }
    Device.prototype.sync = function () {
      var me = this;
      return S.cloudCycle({ get: function () { return me.r.get(); }, put: function (d, ts) { return me.r.put(d, ts); },
        local: function () { return me.d; }, apply: function (m) { if (me.typing) return false; me.d = m; } });
    };
    Device.prototype.add = function (id, amt) { this.d = Object.assign({}, this.d, { updatedAt: tick(), txns: this.d.txns.concat(rec(id, amt)) }); };
    Device.prototype.del = function (id) {
      var t = tick(); this.d = Object.assign({}, this.d, { updatedAt: t, txns: this.d.txns.filter(function (x) { return x.id !== id; }),
        deleted: { txns: this.d.deleted.txns.concat(id + "@" + t), income: this.d.deleted.income } });
    };
    Device.prototype.edit = function (id, amt) {
      var t = tick(); this.d = Object.assign({}, this.d, { updatedAt: t, txns: this.d.txns.map(function (x) { return x.id === id ? Object.assign({}, x, { amount: amt, _m: t }) : x; }) });
    };
    Device.prototype.ids = function () { return this.d.txns.map(function (x) { return x.id; }).sort().join(); };

    var seq = Promise.resolve();
    function test(fn) { seq = seq.then(fn).catch(function (e) { ok("test threw: " + (e && e.stack || e), false); }); }

    test(async function () {
      var r = new Relay(), a = new Device(r, store()), b = new Device(r, store());
      a.add("a1"); await a.sync(); b.add("b1"); await b.sync(); await a.sync();
      ok("a stale device adds to the cloud copy instead of replacing it", r.snap.txns.length === 2);
      ok("both devices end up with both changes", a.ids() === "a1,b1" && b.ids() === "a1,b1");
      var n = r.puts; await a.sync(); await b.sync(); await a.sync(); await b.sync();
      ok("no more saves once everyone agrees", r.puts === n, r.puts + " vs " + n);
    });
    test(async function () {
      var r = new Relay(), a = new Device(r, store()), b = new Device(r, store());
      a.add("a1"); b.add("b1");
      r.beforePut = function () { r.snap = store({ updatedAt: tick(), txns: [rec("c1")] }); r.ts++; };   // a third device saves mid-cycle
      var res = await a.sync();
      ok("a save that raced another device is retried, not forced", res.pushed && r.snap.txns.length === 2 && a.ids() === "a1,c1");
    });
    test(async function () {
      var r = new Relay(), a = new Device(r, store()); r.snap = store({ txns: [rec("x")] }); r.ts = 5; r.down = true; a.add("a1");
      var threw = false; await a.sync().catch(function () { threw = true; });
      ok("an unreachable relay is never written to", threw && r.puts === 0 && r.snap.txns[0].id === "x");
      r.down = false; await a.sync(); ok("the change goes up once it's reachable", r.snap.txns.length === 2);
    });
    test(async function () {
      var r = new Relay(), a = new Device(r, store()), fresh = new Device(r, store());
      await fresh.sync(); ok("an empty new device saves nothing", r.puts === 0);
      a.add("a1"); await a.sync(); await fresh.sync(); ok("an empty device receives the cloud copy", fresh.ids() === "a1" && r.snap.txns.length === 1);
    });
    test(async function () {
      var r = new Relay(), a = new Device(r, store()), b = new Device(r, store()); a.add("k"); a.add("gone"); await a.sync(); await b.sync();
      a.del("gone"); b.edit("k", 777); await b.sync(); await a.sync(); await b.sync();
      ok("a delete and an edit on different devices both survive", a.ids() === "k" && b.ids() === "k" && a.d.txns[0].amount === 777 && b.d.txns[0].amount === 777);
    });
    test(async function () {
      var r = new Relay(), a = new Device(r, store()), b = new Device(r, store()); a.add("a1"); await a.sync(); b.typing = true; b.add("b1");
      var res = await b.sync(); ok("incoming data waits while someone is typing", res.deferred && b.ids() === "b1" && r.snap.txns.length === 1);
      b.typing = false; await b.sync(); ok("and arrives afterwards", b.ids() === "a1,b1" && r.snap.txns.length === 2);
    });
    test(async function () {
      var r = new Relay(), a = new Device(r, store()), b = new Device(r, store()); a.add("a1"); await a.sync(); b.add("b1"); await b.sync();
      await r.put(a.d, undefined);                                     // an older app build saves blindly
      ok("(older build did drop b1 from the cloud)", r.snap.txns.length === 1); await b.sync();
      ok("the cloud copy heals after an older build overwrites it", r.snap.txns.length === 2);
    });
    test(async function () {
      var many = function (p) { var o = []; for (var i = 0; i < 900; i++) o.push("sf-" + p + i + "@" + (5000 + i)); return o; };
      var r = new Relay(), a = new Device(r, store({ deleted: { txns: many("a"), income: [] }, txns: [rec("t")] })), b = new Device(r, store({ deleted: { txns: many("b"), income: [] } }));
      for (var i = 0; i < 3; i++) { await a.sync(); await b.sync(); } var n = r.puts; await a.sync(); await b.sync(); ok("more than 1000 deletes still settle", r.puts === n && a.d.deleted.txns.length === 1000);
    });
    test(async function () {                                            // random edits, interleaved cycles, conflicts
      var seed = 7, rnd = function (n) { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; }, bad = 0, unsettled = 0;
      for (var round = 0; round < 60; round++) {
        var r = new Relay(), devs = [0, 1, 2].map(function () { return new Device(r, store()); }), live = {}, n = 0;
        for (var step = 0; step < 14; step++) {
          var d = devs[rnd(3)], have = d.d.txns.map(function (x) { return x.id; }), op = rnd(5);
          if (op < 2 || !have.length) { var id = "t" + n++; d.add(id); live[id] = 1; }
          else if (op === 2) { var g = have[rnd(have.length)]; d.del(g); live[g] = 0; }
          else if (op === 3) d.edit(have[rnd(have.length)], 100 + rnd(900));
          if (rnd(3) === 0) await Promise.all([devs[rnd(3)].sync(), devs[rnd(3)].sync()]);
        }
        for (var k = 0; k < 3; k++) for (var j = 0; j < 3; j++) await devs[j].sync();
        var p = r.puts; for (j = 0; j < 3; j++) await devs[j].sync(); if (r.puts !== p) unsettled++;
        var same = S.sameContent(devs[0].d, devs[1].d) && S.sameContent(devs[1].d, devs[2].d) && S.sameContent(devs[0].d, r.snap);
        var lost = Object.keys(live).filter(function (x) { return live[x] && devs[0].ids().split(",").indexOf(x) < 0; });
        if (!same || lost.length) bad++;
      }
      ok("60 random 3-device histories: all agree and no entry is lost", bad === 0, bad + " bad"); ok("and none keeps re-saving", unsettled === 0, unsettled + " unsettled");
    });
    return seq.then(function () { return { pass: pass, fail: fail, log: log }; });
  }
  root.runCloudTests = runCloudTests;
})(typeof globalThis !== "undefined" ? globalThis : this);
