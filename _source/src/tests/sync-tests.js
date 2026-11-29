/* sync merge tests */
/* Merge-logic tests (pure, sync) — folded into the in-app self-check.
   Crypto roundtrip is async and verified separately (node + headless). */
(function (root) {
  "use strict";
  function runSyncTests(S) {
    var pass = 0, fail = 0, log = [];
    function ok(name, cond, detail) {
      if (cond) { pass++; log.push(["ok", name]); }
      else { fail++; log.push(["fail", name + (detail ? "  [" + detail + "]" : "")]); }
    }
    function eq(name, got, want) { ok(name, got === want, "got " + JSON.stringify(got) + " want " + JSON.stringify(want)); }

    var base = { settings: { liquidCushion: 100 }, categories: [], overrides: {}, merchantMap: {},
      sinkingFunds: [], deleted: { txns: [], income: [] } };
    function mk(over) { return Object.assign(JSON.parse(JSON.stringify(base)), over); }

    /* union by id: a txn added on each device survives on both */
    var a = mk({ updatedAt: 2, txns: [{ id: "t1", date: "2026-07-01", amount: 100 }], income: [] });
    var b = mk({ updatedAt: 1, txns: [{ id: "t2", date: "2026-07-02", amount: 200 }], income: [] });
    var m = S.mergeData(a, b);
    eq("merge unions txns from both devices", m.txns.length, 2);

    /* _c (created) survives an edit made on a build that doesn't know it */
    var cNew = mk({ updatedAt: 2, txns: [{ id: "t9", date: "2026-07-01", amount: 100, _m: 50, _c: 10 }], income: [] });
    var cOld = mk({ updatedAt: 3, txns: [{ id: "t9", date: "2026-07-01", amount: 120, _m: 90 }], income: [] });
    var mc = S.mergeData(cNew, cOld);
    eq("newer edit wins the record", mc.txns[0].amount, 120);
    eq("creation stamp carried over from the older copy", mc.txns[0]._c, 10);
    eq("same, merged the other way round", S.mergeData(cOld, cNew).txns[0]._c, 10);
    ok("merge keeps chronological order", m.txns[0].id === "t1" && m.txns[1].id === "t2");

    /* tombstones: a delete on one device sticks everywhere */
    var c = mk({ updatedAt: 3, txns: [], income: [], deleted: { txns: ["t1"], income: [] } });
    var d = mk({ updatedAt: 2, txns: [{ id: "t1", date: "2026-07-01", amount: 100 }], income: [] });
    var m2 = S.mergeData(c, d);
    eq("deleted txn does NOT resurrect from a stale device", m2.txns.length, 0);
    eq("tombstone carried forward", m2.deleted.txns[0], "t1");

    /* newer scalar state wins */
    var e = mk({ updatedAt: 10, settings: { liquidCushion: 999 }, txns: [], income: [] });
    var f = mk({ updatedAt: 5, settings: { liquidCushion: 111 }, txns: [], income: [] });
    eq("newer settings win", S.mergeData(e, f).settings.liquidCushion, 999);
    eq("order of args doesn't matter", S.mergeData(f, e).settings.liquidCushion, 999);

    /* null sides */
    ok("merge(local, null) = local", S.mergeData(e, null) === e);
    ok("merge(null, remote) = remote", S.mergeData(null, f) === f);

    /* duplicate ids never double */
    var g = mk({ updatedAt: 1, txns: [{ id: "x", date: "2026-07-01", amount: 5 }], income: [] });
    var h = mk({ updatedAt: 2, txns: [{ id: "x", date: "2026-07-01", amount: 5 }], income: [] });
    eq("same txn on both devices stays single", S.mergeData(g, h).txns.length, 1);

    /* an EDIT on the newer device must win over the stale copy — both ways */
    var ed1 = mk({ updatedAt: 9, txns: [{ id: "e", date: "2026-07-01", amount: 999 }], income: [] });
    var ed2 = mk({ updatedAt: 1, txns: [{ id: "e", date: "2026-07-01", amount: 111 }], income: [] });
    eq("edit wins when local is newer", S.mergeData(ed1, ed2).txns[0].amount, 999);
    eq("edit wins when REMOTE is newer (stale device can't revert)",
      S.mergeData(ed2, ed1).txns[0].amount, 999);

    /* per-record clock: a record edited at _m=100 beats a stale copy inside
       a blob that is newer overall (the device merely did something else later) */
    var pr1 = mk({ updatedAt: 1, txns: [{ id: "e", _m: 100, date: "2026-07-01", amount: 999 }], income: [] });
    var pr2 = mk({ updatedAt: 9, txns: [{ id: "e", _m: 5, date: "2026-07-01", amount: 111 }], income: [] });
    eq("record edit beats stale copy in a newer blob", S.mergeData(pr1, pr2).txns[0].amount, 999);
    eq("…in either argument order", S.mergeData(pr2, pr1).txns[0].amount, 999);

    /* income tombstones too */
    var i1 = mk({ updatedAt: 2, txns: [], income: [{ id: "i1", date: "2026-07-01", amount: 7 }] });
    var i2 = mk({ updatedAt: 3, txns: [], income: [], deleted: { txns: [], income: ["i1"] } });
    eq("deleted income stays deleted", S.mergeData(i1, i2).income.length, 0);

    /* --- current-month auto entries vs tombstones (the settings-flap bug) --- */
    var CUR = (function () { var d = new Date();
      return d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2); })();
    var incId = "recinc-" + CUR;
    /* a PLAIN tombstone for this month's auto deposit is a stale wipe
       artifact: it must NOT kill the entry, and must be dropped */
    var s1 = mk({ updatedAt: 5, txns: [],
      income: [{ id: incId, date: CUR + "-01", amount: 500000, source: "Monthly income" }] });
    var s2 = mk({ updatedAt: 3, txns: [], income: [], deleted: { txns: [], income: [incId] } });
    var sm = S.mergeData(s1, s2);
    eq("stale plain tombstone can't kill this month's deposit", sm.income.length, 1);
    eq("stale plain tombstone is dropped from merged deletions",
      sm.deleted.income.indexOf(incId), -1);
    /* a TIMESTAMPED tombstone is an intentional delete: it kills the entry */
    var t1 = mk({ updatedAt: 5, txns: [],
      income: [{ id: incId, date: CUR + "-01", amount: 500000, source: "Monthly income" }] });
    var t2 = mk({ updatedAt: 6, txns: [], income: [],
      deleted: { txns: [], income: [incId + "@1752300000000"] } });
    eq("timestamped tombstone kills this month's deposit", S.mergeData(t1, t2).income.length, 0);
    /* plain tombstones still kill ordinary (non-auto) records */
    var n1 = mk({ updatedAt: 5, txns: [], income: [{ id: "dep1", date: CUR + "-02", amount: 100 }] });
    var n2 = mk({ updatedAt: 6, txns: [], income: [], deleted: { txns: [], income: ["dep1"] } });
    eq("plain tombstone still kills ordinary entries", S.mergeData(n1, n2).income.length, 0);
    /* past-month auto entries keep plain-tombstone behavior */
    var p1 = mk({ updatedAt: 5, txns: [],
      income: [{ id: "recinc-2026-01", date: "2026-01-01", amount: 100, source: "Monthly income" }] });
    var p2 = mk({ updatedAt: 6, txns: [], income: [], deleted: { txns: [], income: ["recinc-2026-01"] } });
    eq("past-month auto deposit: plain tombstone still respected",
      S.mergeData(p1, p2).income.length, 0);

    /* revive-after-delete: a deposit RECREATED after the tombstone's time
       (_m newer) survives the merge — deleted-then-set-income-again works */
    var r1 = mk({ updatedAt: 8, txns: [],
      income: [{ id: incId, _m: 2000, date: CUR + "-01", amount: 622100, source: "Monthly income" }] });
    var r2 = mk({ updatedAt: 6, txns: [], income: [],
      deleted: { txns: [], income: [incId + "@1000"] } });
    eq("recreated deposit (newer than delete) survives merge",
      S.mergeData(r1, r2).income.length, 1);
    /* …but a copy OLDER than the delete stays dead */
    var r3 = mk({ updatedAt: 8, txns: [],
      income: [{ id: incId, _m: 500, date: CUR + "-01", amount: 622100, source: "Monthly income" }] });
    eq("stale copy older than the delete stays dead",
      S.mergeData(r3, r2).income.length, 0);

    /* --- the Monthly plan syncs by its OWN clock (settingsTs) --- */
    /* blob A is "newer" overall (auto writes bump updatedAt) but its plan is
       older — blob B's plan must win anyway */
    var pa = mk({ updatedAt: 100, settingsTs: 50, txns: [], income: [],
      settings: { monthlyIncome: 574200, paycheck: { amount: 287121, schedule: "semimonthly" } },
      bills: [{ id: "bOld", name: "Old bill", cents: 1000 }] });
    var pb = mk({ updatedAt: 20, settingsTs: 60, txns: [], income: [],
      settings: { monthlyIncome: 622100, paycheck: { amount: 287121, schedule: "biweekly" } },
      bills: [{ id: "bNew", name: "New bill", cents: 2000 }] });
    var pm = S.mergeData(pa, pb);
    eq("newer PLAN wins over newer BLOB (income)", pm.settings.monthlyIncome, 622100);
    eq("newer PLAN wins over newer BLOB (schedule)", pm.settings.paycheck.schedule, "biweekly");
    eq("bills travel with the plan", pm.bills[0].id, "bNew");
    eq("…in either argument order", S.mergeData(pb, pa).settings.monthlyIncome, 622100);
    eq("merged plan clock is the max", pm.settingsTs, 60);
    /* equal plan clocks: newer blob's settings stand (back-compat) */
    var pc = mk({ updatedAt: 100, settingsTs: 0, txns: [], income: [],
      settings: { monthlyIncome: 111 } });
    var pd = mk({ updatedAt: 20, settingsTs: 0, txns: [], income: [],
      settings: { monthlyIncome: 222 } });
    eq("equal plan clocks fall back to newer blob", S.mergeData(pc, pd).settings.monthlyIncome, 111);

    return { pass: pass, fail: fail, log: log };
  }
  if (typeof module !== "undefined" && module.exports) module.exports = { runSyncTests: runSyncTests };
  else root.runSyncTests = runSyncTests;
})(typeof globalThis !== "undefined" ? globalThis : (typeof self !== "undefined" ? self : this));

