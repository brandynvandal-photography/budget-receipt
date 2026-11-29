function DeleteX({ onDelete }) {
  // Single tap deletes immediately — the undo toast is the safety net, so the
  // old two-tap "arm then confirm" (which made a single tap look like nothing
  // happened) is gone.
  return (
    <button
      className="delx"
      aria-label="Delete"
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        buzz(10);
        onDelete();
      }}
    >
      ×
    </button>
  );
}
// Label normalizer for the transfer-classification map: lowercase, strip
// digits/punctuation, collapse spaces — "Transfer from Savings ****1234" and
// "TRANSFER FROM SAVINGS 5678" learn as the same pattern.
const normXfer = (s) =>
  String(s || "")
    .toLowerCase()
    .replace(/[^a-z ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
function Activity(p) {
  const {
    txns,
    income,
    categories,
    month,
    recategorize,
    uncat,
    deleteTxn,
    deleteIncome,
    updateTxn,
    updateIncome,
    reclassIncome,
    reclassTxn,
    monthIncomeC,
    monthSpendC,
    view,
    setView,
    simpleMode,
    settings,
    setSetting,
    setMonth,
    dataMonths,
  } = p;
  const [showAll, setShowAll] = useState(false);
  const [q, setQ] = useState("");
  const [sortBy, setSortBy] = useState("date");
  const [billPrompt, setBillPrompt] = useState(null);
  const addRecurringBill = () => {
    const b = billPrompt;
    if (!b) return;
    const d = Math.max(1, Math.min(31, b.day || 1));
    const list = (settings.commitments || []).filter((c) => c.name !== b.merchant);
    setSetting("commitments", [
      ...list,
      {
        id: "cm" + Date.now(),
        name: b.merchant,
        amount: b.amount,
        dueDay: d,
      },
    ]);
    setBillPrompt(null);
  };
  const monthOptions = Array.from(new Set([CURRENT_MONTH, ...(dataMonths || [])]))
    .sort()
    .reverse();
  const opts = categories.map((c) => (
    <option key={c.id} value={c.id}>
      {c.icon} {c.name}
    </option>
  ));
  const savingIds = {};
  categories.forEach((c) => {
    if (c.class === "SAVING") savingIds[c.id] = 1;
  });
  const catName = (id) => {
    const c = categories.find((x) => x.id === id);
    return c ? c.name : "";
  };
  const q2 = q.trim().toLowerCase();
  const matchTx = (t) =>
    !q2 || ((t.merchant || "") + " " + catName(t.categoryId)).toLowerCase().indexOf(q2) !== -1;
  const matchIn = (e) => !q2 || (e.source || "").toLowerCase().indexOf(q2) !== -1;
  const sortFn =
    sortBy === "amount"
      ? (a, b) => Math.abs(b.amount) - Math.abs(a.amount)
      : (a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0);
  const spendList = txns
    .filter(
      (t) =>
        !t.isTransfer &&
        !t.billCovered &&
        (showAll || C.monthOf(t.date) === month) &&
        !savingIds[t.categoryId] &&
        matchTx(t),
    )
    .slice()
    .sort(sortFn);
  const saveList = txns
    .filter(
      (t) =>
        !t.isTransfer && (showAll || C.monthOf(t.date) === month) && savingIds[t.categoryId] && matchTx(t),
    )
    .slice()
    .sort(sortFn);
  const incomeList = income
    .filter((e) => !e.isTransfer && (showAll || C.monthOf(e.date) === month) && matchIn(e))
    .slice()
    .sort(sortFn);
  // Rows the transfer detector excluded — shown so the user can audit and
  // overrule with one tap ("Count it"); the label pattern is then learned.
  const excludedSpend = txns
    .filter((t) => t.isTransfer && t.account && (showAll || C.monthOf(t.date) === month) && matchTx(t))
    .slice()
    .sort(sortFn);
  const excludedIncome = income
    .filter((e) => e.isTransfer && e.account && (showAll || C.monthOf(e.date) === month) && matchIn(e))
    .slice()
    .sort(sortFn);
  const xferRow = (r, isInc) => (
    <div
      key={"x-" + r.id}
      className="txrow"
      style={{
        opacity: 0.62,
      }}
    >
      <div className="rowic">⇄</div>
      <div className="tx-main">
        <div className="tx-merch">{(isInc ? r.source : r.merchant) || "Transfer"}</div>
        <div className="tx-date">
          {monthShort(C.monthOf(r.date))} {+r.date.slice(8, 10)}
          {" · transfer, not counted"}
        </div>
      </div>
      <span className="tx-amt">
        {isInc ? "+" : ""}
        {money(Math.abs(r.amount))}
      </span>
      <button
        className="btn quiet"
        style={{
          padding: "4px 10px",
          fontSize: "var(--t-caption)",
          flex: "none",
        }}
        onClick={() => (isInc ? reclassIncome(r.id, true) : reclassTxn(r.id, true))}
      >
        Count it
      </button>
      <DeleteX onDelete={() => (isInc ? deleteIncome(r.id) : deleteTxn(r.id))} />
    </div>
  );
  const xferHead = (list, label) => (
    <div
      className="planline"
      style={{
        marginTop: 12,
      }}
    >
      <span className="pl-name">
        {"⇄ "}
        {label}
      </span>
      <span className="pl-amt">{fmt0(list.reduce((s, r) => s + Math.abs(r.amount), 0))}</span>
    </div>
  );
  // WHERE the month's "out" went — so the header number is explainable at a
  // glance: real purchases vs plan bills still held vs money set aside.
  const outPurch = txns.reduce(
    (s, t) =>
      C.monthOf(t.date) === month &&
      !t.isTransfer &&
      !t.billCovered &&
      !String(t.id || "").startsWith("rec") &&
      !savingIds[t.categoryId]
        ? s + t.amount
        : s,
    0,
  );
  const outBills = txns.reduce(
    (s, t) =>
      C.monthOf(t.date) === month &&
      !t.isTransfer &&
      !t.billCovered &&
      String(t.id || "").startsWith("recbill")
        ? s + t.amount
        : s,
    0,
  );
  const outSaved = Math.max(0, monthSpendC - outPurch - outBills);
  const uncatFirst = spendList;
  return (
    <div>
      <h2 className="screen-title">Activity</h2>
      {billPrompt && (
        <div
          className="billprompt-bubble billprompt-inline"
          role="group"
          aria-label="Is this a recurring bill?"
        >
          <div className="bt-msg">Is “{billPrompt.merchant}” a recurring bill?</div>
          <div className="bt-row">
            <label className="bt-day">
              {"Comes out day "}
              <input
                type="number"
                min={1}
                max={31}
                value={billPrompt.day}
                onChange={(e) =>
                  setBillPrompt({
                    ...billPrompt,
                    day: Math.max(1, Math.min(31, +e.target.value || 1)),
                  })
                }
              />
            </label>
            <div className="bt-btns">
              <button className="btn quiet" onClick={() => setBillPrompt(null)}>
                One-time
              </button>
              <button className="btn primary" onClick={addRecurringBill}>
                Every month
              </button>
            </div>
          </div>
          <div className="bt-sub">
            {money(billPrompt.amount)}
            {" · held back every month until you remove it in Settings → Recurring & upcoming"}
          </div>
        </div>
      )}
      <Swiper labels={["In the bank", "Saved up", "Safety net"]}>
        <div className="bubble">
          <div className="bub-label">In the bank</div>
          {p.availableNow != null ? (
            <AnimatedMoneySplit
              cents={p.availableNow}
              className={"bank-val" + (p.availableNow < 0 ? " overspent" : "")}
            />
          ) : (
            <button
              className="pill-link"
              style={{
                marginTop: 6,
              }}
              onClick={() => {
                try {
                  localStorage.setItem("stash.open", "banks");
                } catch (e) {}
                p.setTab("settings");
              }}
            >
              Connect a bank →
            </button>
          )}
          <div className="bub-chips">
            {(p.settings.paycheck || {}).amount > 0 ? (
              <span className="chip chip-in">{money(p.settings.paycheck.amount) + " per paycheck"}</span>
            ) : (
              <span className="chip chip-in">{fmt0(monthIncomeC) + " in"}</span>
            )}
            <span className="chip chip-out">{fmt0(outPurch) + " spent"}</span>
            {outBills > 0 ? <span className="chip">{fmt0(outBills) + " bills held"}</span> : null}
            {outSaved > 0 ? <span className="chip chip-save">{fmt0(outSaved) + " set aside"}</span> : null}
          </div>
          {(p.settings.bankLinks || []).some((l) => l.provider === "simplefin" || l.provider === "plaid") && (
            <div
              className="bub-cap"
              style={{
                marginTop: 6,
              }}
            >
              {(function () {
                if (p.bankSyncErr) {
                  const es = String(p.bankSyncErr);
                  if (es === "__preparing__")
                    return "your bank is preparing transactions — will retry automatically";
                  if (es.indexOf("plaid_pass_expired") >= 0)
                    return nativePlaidBridge()
                      ? "Plaid Pass ended — see Settings › Banks & sync"
                      : "Plaid Pass ended — renew at inmystash.com/pass, then redeem in Settings";
                  if (/not_found|decrypt_failed|unauthorized|item_login|invalid_access/i.test(es))
                    return "this bank needs a quick re-login";
                  return "sync failed: " + es.slice(0, 40);
                }
                let t = 0;
                try {
                  t = +localStorage.getItem("stash.relay.lastSync") || 0;
                } catch (e) {}
                let base = t
                  ? "synced " +
                    new Date(t).toLocaleTimeString([], {
                      hour: "numeric",
                      minute: "2-digit",
                    })
                  : "not synced yet";
                const links2 = (p.settings.bankLinks || []).filter(
                  (l) => l.provider === "simplefin" || l.provider === "plaid",
                );
                const youngest = Math.max.apply(
                  null,
                  links2.map((l) => l.connectedAt || 0),
                );
                const hasBankRows =
                  (p.txns || []).some((x) => x && x.account) || (p.income || []).some((x) => x && x.account);
                if (!hasBankRows && youngest > 0 && Date.now() - youngest < 24 * 36e5)
                  base += " · new connection: transaction history can take a few hours to arrive";
                return base;
              })()}
              {p.bankSyncErr &&
              /not_found|decrypt_failed|unauthorized|item_login|invalid_access/i.test(String(p.bankSyncErr))
                ? [
                    " \u00b7 ",
                    <button
                      key="rc"
                      className="linklike"
                      onClick={() => {
                        try {
                          localStorage.setItem("stash.reconnect", "1");
                        } catch (e) {}
                        p.setTab("settings");
                      }}
                    >
                      Reconnect
                    </button>,
                  ]
                : null}
              {" \u00b7 "}
              <button className="linklike" onClick={p.bankSyncNow}>
                Sync now
              </button>
            </div>
          )}
        </div>
        <div className="bubble">
          <div className="bub-label">Saved up</div>
          <AnimatedFmt0 className="bank-val" cents={p.savedTotal} />
          <div className="bub-cap">
            {(function () {
              var names = Object.keys(p.sfMap || {}).filter(function (a) {
                return (p.sfMap || {})[a] === "save";
              });
              return names.length ? names.join(" + ") : "your savings, all in one place";
            })()}
          </div>
        </div>
        <div className="bubble">
          <div className="bub-label">Safety net</div>
          <div className="bank-val">
            {p.runway === Infinity || !(p.runway > 0) ? "\u2014" : p.runway.toFixed(1) + " mo"}
          </div>
          <div className="bub-cap">
            {p.runway === Infinity || p.runway > 0 ? "if income stopped" : "stash something to start one"}
          </div>
        </div>
      </Swiper>
      <div className="seg" role="group" aria-label="Filter activity">
        <button
          className={view === "spend" ? "on" : ""}
          aria-pressed={view === "spend"}
          onClick={() => setView("spend")}
        >
          Spending
        </button>
        <button
          className={view === "income" ? "on" : ""}
          aria-pressed={view === "income"}
          onClick={() => setView("income")}
        >
          Income
        </button>
        <button
          className={view === "save" ? "on" : ""}
          aria-pressed={view === "save"}
          onClick={() => setView("save")}
        >
          Savings
        </button>
      </div>
      <div className="actbar">
        <select
          className="actsort actmonth"
          value={showAll ? "all" : month}
          onChange={(e) => {
            const v = e.target.value;
            if (v === "all") setShowAll(true);
            else {
              setShowAll(false);
              setMonth(v);
            }
          }}
          aria-label="Filter by month"
        >
          <option value="all">All months</option>
          {monthOptions.map((m) => (
            <option key={m} value={m}>
              {monthLabel(m)}
            </option>
          ))}
        </select>
        <input
          className="actsearch"
          type="search"
          inputMode="search"
          placeholder="🔍 Search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <select
          className="actsort"
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value)}
          aria-label="Sort"
        >
          <option value="date">Newest</option>
          <option value="amount">Amount ↓</option>
        </select>
      </div>
      {view === "spend" &&
        (() => {
          const isBill = (t) => String(t.id || "").startsWith("recbill");
          const billRows = uncatFirst.filter(isBill);
          const manualRows = uncatFirst.filter((t) => !isBill(t));
          const sum = (l) => l.reduce((s, t) => s + t.amount, 0);
          const spendRow = (t) => {
            const un = t.categoryId == null;
            return (
              <SwipeRow
                key={t.id}
                onDelete={() => deleteTxn(t.id)}
                className={"txrow txrow-2line" + (un ? " uncat" : "")}
              >
                <div className="txrow-line">
                  <div className="rowic">{isBill(t) ? "\u25F7" : "$"}</div>
                  <div className="tx-main">
                    <div className="tx-merch">{t.merchant || "Unnamed"}</div>
                    <div className="tx-date">
                      {monthShort(C.monthOf(t.date))} {+t.date.slice(8, 10)}
                      {t.amount < 0 ? " \xB7 refund" : ""}
                    </div>
                  </div>
                  <span className={"tx-amt" + (t.amount < 0 ? " refund" : "")}>
                    {t.amount < 0 ? "+" + money(-t.amount) : money(t.amount)}
                  </span>
                  <DeleteX onDelete={() => deleteTxn(t.id)} />
                </div>
                <select
                  className="catpick"
                  value={t.categoryId || ""}
                  onChange={(e) => {
                    const cid = e.target.value;
                    if (cid === "__xfer") {
                      reclassTxn(t.id, false);
                      return;
                    }
                    recategorize(t.id, cid);
                    if (cid === "bills" && Math.abs(t.amount) > 0)
                      setBillPrompt({
                        txnId: t.id,
                        merchant: t.merchant || "Bill",
                        amount: Math.abs(t.amount),
                        day: +t.date.slice(8, 10) || 1,
                      });
                  }}
                  aria-label="Category"
                >
                  {opts}
                  <option value="__xfer">⇄ Transfer — don't count</option>
                </select>
              </SwipeRow>
            );
          };
          const xferBlock = excludedSpend.length > 0 && [
            xferHead(excludedSpend, "Transfers (not spending)"),
            ...excludedSpend.map((t) => xferRow(t, false)),
          ];
          if (uncatFirst.length === 0 && !excludedSpend.length)
            return (
              <section className="card">
                <div className="empty">
                  <span className="e-ic">🧾</span>Nothing logged{showAll ? "" : " in " + monthLabel(month)}
                  {" yet."}
                  <br />
                  Tap + to add your first expense.
                </div>
              </section>
            );
          return (
            <section className="card">
              {uncatFirst.map(spendRow)}
              {xferBlock}
            </section>
          );
        })()}
      {view === "save" && (
        <Acc title="Savings" cap={fmt0(p.savedTotal) + " total"} defaultOpen={true}>
          <div className="planline">
            <span className="pl-name">In savings now</span>
            <span className="pl-amt">{fmt0(p.savedTotal)}</span>
          </div>
          {(p.savingsFeed || [])
            .filter((r) => showAll || C.monthOf(r.date) === month)
            .map((r) => (
              <div key={"sfr-" + r.id} className="txrow">
                <div className="rowic">↥</div>
                <div className="tx-main">
                  <div className="tx-merch">{r.label}</div>
                  <div className="tx-date">
                    {monthShort(C.monthOf(r.date))} {+r.date.slice(8, 10)}
                    {" · from your bank"}
                  </div>
                </div>
                <span className="tx-amt refund">+{money(r.cents)}</span>
              </div>
            ))}
          {saveList.length === 0 &&
            !(p.savingsFeed || []).some((r) => showAll || C.monthOf(r.date) === month) && (
              <div className="empty">
                <span className="e-ic">🧯</span>Nothing set aside{showAll ? "" : " in " + monthLabel(month)}.
                <br />
                Savings from your connected accounts land here automatically — nothing to log.
              </div>
            )}
          {saveList.map((t) => (
            <SwipeRow key={t.id} onDelete={() => deleteTxn(t.id)} className="txrow">
              <div className="rowic">★</div>
              <div className="tx-main">
                <div className="tx-merch">{t.merchant || "Savings"}</div>
                <div className="tx-date">
                  {monthShort(C.monthOf(t.date))} {+t.date.slice(8, 10)}
                  {t.amount < 0 ? " \xB7 taken back out" : " \xB7 set aside"}
                </div>
              </div>
              <span className={"tx-amt" + (t.amount > 0 ? " refund" : "")}>
                {t.amount > 0 ? "+" : "\u2212"}
                {money(Math.abs(t.amount))}
              </span>
              <DeleteX onDelete={() => deleteTxn(t.id)} />
            </SwipeRow>
          ))}
        </Acc>
      )}
      {view === "income" && (
        <Acc
          title="Income"
          cap={
            incomeList.length +
            (incomeList.length === 1 ? " deposit · " : " deposits · ") +
            fmt0(incomeList.reduce((s, e) => s + e.amount, 0))
          }
          defaultOpen={true}
        >
          {(p.settings.monthlyIncome || 0) > 0 && (
            <div className="planline">
              <span className="pl-name">Monthly plan income</span>
              <span className="pl-amt">
                {fmt0(p.settings.monthlyIncome)}
                <small>/mo</small>
              </span>
            </div>
          )}
          {incomeList.length === 0 && (
            <div className="empty">
              <span className="e-ic">💵</span>No deposits logged{showAll ? "" : " in " + monthLabel(month)}.
              <br />
              Tap + to log cash you were paid — card deposits sync automatically.
            </div>
          )}
          {incomeList.map((e) => (
            <SwipeRow key={e.id} onDelete={() => deleteIncome(e.id)} className="txrow">
              <div className="rowic">↓</div>
              <div className="tx-main">
                <div className="tx-merch">{e.source || "Deposit"}</div>
                <div className="tx-date">
                  {monthShort(C.monthOf(e.date))} {+e.date.slice(8, 10)}
                </div>
              </div>
              <span className="tx-amt refund">+{money(e.amount)}</span>
              {e.account && (
                <button
                  className="btn quiet"
                  style={{
                    padding: "4px 8px",
                    fontSize: "var(--t-caption)",
                    flex: "none",
                  }}
                  title="Not income — it's a transfer"
                  aria-label="Reclassify as transfer"
                  onClick={(ev) => {
                    ev.stopPropagation();
                    reclassIncome(e.id, false);
                  }}
                >
                  ⇄
                </button>
              )}
              <DeleteX onDelete={() => deleteIncome(e.id)} />
            </SwipeRow>
          ))}
          {excludedIncome.length > 0 && [
            xferHead(excludedIncome, "Transfers (not income)"),
            ...excludedIncome.map((e) => xferRow(e, true)),
          ]}
        </Acc>
      )}
      {false}
    </div>
  );
}
