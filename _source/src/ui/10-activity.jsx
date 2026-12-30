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
  const [showAll, setShowAll] = useState(p.find.all);
  const [q, setQ] = useState(p.find.q);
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
    !q2 || ((t.merchant || "") + " " + I.cleanName(t.merchant) + " " + (catName(t.categoryId) || "uncategorized") + (t.onCard ? " on card " + t.card : "")).toLowerCase().indexOf(q2) !== -1;
  const matchIn = (e) => !q2 || ((e.source || "") + " " + I.cleanName(e.source)).toLowerCase().indexOf(q2) !== -1;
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
  // WHERE the month's "out" went — so the summary is explainable at a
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
      C.monthOf(t.date) === month && !t.isTransfer && !t.billCovered && String(t.id || "").startsWith("recbill")
        ? s + t.amount
        : s,
    0,
  );
  const outSaved = Math.max(0, monthSpendC - outPurch - outBills);
  const catById = {};
  categories.forEach((c) => (catById[c.id] = c));
  const goSettings = (grp) => {
    try {
      localStorage.setItem("stash.open", grp);
    } catch (e) {}
    p.setTab("settings");
  };
  const hasBankFeed = (p.settings.bankLinks || []).some((l) => l.provider === "simplefin" || l.provider === "plaid");
  const bankErr = p.bankSyncErr ? String(p.bankSyncErr) : "";
  const needsRelogin = /not_found|decrypt_failed|unauthorized|item_login|invalid_access/i.test(bankErr);
  const bankStatus = (() => {
    if (bankErr) {
      if (bankErr === "__preparing__") return { bad: false, msg: "Retrying while your bank prepares transactions" };
      if (bankErr.indexOf("plaid_pass_expired") >= 0)
        return {
          bad: true,
          msg: nativePlaidBridge()
            ? "Plaid Pass ended (see your bank settings)"
            : "Renew your Plaid Pass at inmystash.com/pass and redeem it in Settings",
        };
      if (needsRelogin) return { bad: true, msg: "Your bank needs a quick re-login" };
      if (/relay_unreachable|offline/.test(bankErr))
        return {
          bad: true,
          msg: /relay_unreachable/.test(bankErr)
            ? "Can't reach the In My Stash bank service so sync retries automatically."
            : relayErrorText(bankErr),
        };
      return { bad: true, msg: relayErrorText(bankErr, "Bank sync failed.") };
    }
    let t = 0;
    try {
      t = +localStorage.getItem("stash.relay.lastSync") || 0;
    } catch (e) {}
    let msg = t ? "Bank synced " + relTime(t) : "Bank not synced yet";
    const links2 = (p.settings.bankLinks || []).filter((l) => l.provider === "simplefin" || l.provider === "plaid");
    const youngest = Math.max.apply(null, links2.map((l) => l.connectedAt || 0));
    const hasBankRows = (p.txns || []).some((x) => x && x.account) || (p.income || []).some((x) => x && x.account);
    if (!hasBankRows && youngest > 0 && Date.now() - youngest < 24 * 36e5)
      msg += " · history can take a few hours to arrive";
    return { bad: false, msg };
  })();

  // ── the edit sheet: everything you can do to one row, in one place ──
  // (category, "it's a transfer", count-it-after-all, delete). Swipe-left
  // still deletes as a shortcut; this makes every action reachable by tap,
  // mouse and keyboard too.
  const placeAct = usePlaceActions(p);
  const watchAct = useWatchActions(p),
    waiting = p.settings.refunds || {};
  const [edit, setEdit] = useState(null); // { r, kind: "spend"|"income"|"save"|"xfer-spend"|"xfer-income" }
  const closeEdit = () => setEdit(null);
  const pickCategory = (t, cid) => {
    recategorize(t.id, cid);
    if (cid === "bills" && Math.abs(t.amount) > 0)
      setBillPrompt({
        txnId: t.id,
        merchant: t.merchant || "Bill",
        amount: Math.abs(t.amount),
        day: +t.date.slice(8, 10) || 1,
      });
    buzz(6);
    closeEdit();
  };
  const editSheet = edit && (() => {
    const { r, kind } = edit;
    const isInc = kind === "income" || kind === "xfer-income";
    const bankName = (isInc ? r.source : r.merchant) || "";
    const title = (isInc ? I.cleanName(bankName) || "Deposit" : I.cleanName(bankName) || (kind === "save" ? "Savings" : "Unnamed")) || "Entry";
    const del = () => {
      if (isInc) deleteIncome(r.id);
      else deleteTxn(r.id);
      closeEdit();
    };
    return (
      <div>
        <div className="sheet-bg" onClick={closeEdit} />
        <DragSheetShell close={closeEdit}>
          <h3>{title}</h3>
          <div className="es-meta">
            <span className={"es-amt" + (isInc || r.amount < 0 ? " pos" : "")}>
              {isInc ? "+" + money(r.amount) : r.amount < 0 ? "+" + money(-r.amount) : money(r.amount)}
            </span>
            <span>{shortDate(r.date)}</span>
            {r.account && <span>{r.onCard ? "on " + (I.cleanName(r.card) || r.card) : "from your bank"}</span>}
          </div>
          {bankName && title !== bankName && <p className="es-raw">Your bank calls it {bankName}</p>}
          {kind === "spend" && (
            <div>
              <div className="es-h">Category</div>
              <div className="catgrid" role="group" aria-label="Category">
                {categories.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className={"catopt" + (r.categoryId === c.id ? " on" : "")}
                    aria-pressed={r.categoryId === c.id}
                    onClick={() => pickCategory(r, c.id)}
                  >
                    <CatChip cat={c} />
                    <span className="catopt-n">{c.name}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
          {kind === "save" && r.amount > 0 && (
            <div>
              <div className="es-h">Goes to</div>
              <div className="catgrid" role="group" aria-label="Savings category">
                {categories.filter((c) => savingIds[c.id]).map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className={"catopt" + (r.categoryId === c.id ? " on" : "")}
                    aria-pressed={r.categoryId === c.id}
                    onClick={() => {
                      if (r.categoryId !== c.id) r.place ? placeAct.move(r.place, c.id) : recategorize(r.id, c.id);
                      closeEdit();
                    }}
                  >
                    <CatChip cat={c} />
                    <span className="catopt-n">{c.name}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="es-actions">
            {r.account && !r.onCard && kind !== "save" && (
              <button
                className="btn quiet"
                onClick={() => {
                  placeAct.mark(r, isInc);
                  closeEdit();
                }}
              >
                {isInc ? "This came from savings" : "This is savings"}
              </button>
            )}
            {r.place && (
              <button
                className="btn quiet"
                onClick={() => {
                  placeAct.no(r.place, title);
                  closeEdit();
                }}
              >
                This is not savings
              </button>
            )}
            {kind === "spend" && r.amount > 0 && I.placeKey(r.merchant) && !String(r.id || "").startsWith("rec") && (
              <button
                className="btn quiet"
                onClick={() => {
                  waiting[r.id] ? watchAct.dropRefund(r.id) : watchAct.watchRefund(r);
                  closeEdit();
                }}
              >
                {waiting[r.id] ? "Stop waiting for a refund" : "I'm waiting for a refund"}
              </button>
            )}
            {kind === "spend" && (
              <button
                className="btn quiet"
                onClick={() => {
                  reclassTxn(r.id, false);
                  closeEdit();
                }}
              >
                This is a transfer
              </button>
            )}
            {kind === "income" && r.account && (
              <button
                className="btn quiet"
                onClick={() => {
                  reclassIncome(r.id, false);
                  closeEdit();
                }}
              >
                This is a transfer
              </button>
            )}
            {(kind === "xfer-spend" || kind === "xfer-income") && (
              <button
                className="btn primary"
                onClick={() => {
                  if (kind === "xfer-income") reclassIncome(r.id, true);
                  else reclassTxn(r.id, true);
                  closeEdit();
                }}
              >
                Count it after all
              </button>
            )}
            <button className="btn danger" onClick={del}>
              Delete
            </button>
          </div>
          <div className="hint">Swipe a row left to delete it.</div>
        </DragSheetShell>
      </div>
    );
  })();

  // ── rows ──
  const byDate = sortBy === "date";
  const dayGroups = (list, signed) => {
    // newest-first lists become day sections with a total; the amount sort
    // stays one flat list (the date moves into each row instead)
    if (!byDate) return [{ key: "all", label: null, total: null, rows: list }];
    const out = [];
    list.forEach((r) => {
      const g = out.length && out[out.length - 1].key === r.date ? out[out.length - 1] : null;
      if (g) g.rows.push(r);
      else out.push({ key: r.date, label: relDate(r.date), rows: [r] });
    });
    out.forEach((g) => (g.total = g.rows.reduce((s, r) => s + signed(r), 0)));
    return out;
  };
  const row = (r, kind) => {
    const isInc = kind === "income" || kind === "xfer-income";
    const xfer = kind === "xfer-spend" || kind === "xfer-income";
    const cat = kind === "spend" || kind === "save" ? catById[r.categoryId] : null;
    const un = kind === "spend" && r.categoryId == null;
    const isBill = String(r.id || "").startsWith("recbill");
    const chip = xfer ? (
      <IconChip kind="floor" icon="swap" />
    ) : isInc ? (
      <IconChip kind="income" icon="down" />
    ) : isBill ? (
      <IconChip kind="bill" icon="bill" />
    ) : (
      <CatChip cat={cat} />
    );
    const name = (isInc ? I.cleanName(r.source) || "Deposit" : I.cleanName(r.merchant) || (kind === "save" ? "Savings" : "Unnamed")) || "Entry";
    const subBits = [];
    if (!byDate) subBits.push(shortDate(r.date));
    if (xfer) subBits.push(r.cardPay ? "card payment · not counted again" : "transfer · not counted");
    else if (kind === "save") subBits.push(r.amount < 0 ? "taken back out" : r.categoryId === PL.INVEST.id ? "invested" : "stashed");
    else if (r.amount < 0) subBits.push("refund");
    else if (r.onCard) subBits.push("on card");
    else if (kind === "spend" && waiting[r.id]) subBits.push("refund on the way");
    const amt =
      kind === "save"
        ? (r.amount < 0 ? "−" : "+") + money(Math.abs(r.amount))
        : isInc
          ? "+" + money(r.amount)
          : r.amount < 0
            ? "+" + money(-r.amount)
            : money(r.amount);
    const open = () => setEdit({ r, kind });
    const body = (
      <div className={"actrow" + (un ? " uncat" : "") + (xfer ? " muted" : "")}>
        {chip}
        <span className="ar-main">
          <span className="ar-name">{name}</span>
          <span className="ar-sub">
            {kind === "spend" && (
              <span className={"ar-chip" + (un ? " warn" : "")}>{un ? "Choose a category" : cat ? cat.name : "Other"}</span>
            )}
            {subBits.length > 0 && <span>{subBits.join(" · ")}</span>}
          </span>
        </span>
        <span className={"ar-amt" + (isInc || r.amount < 0 || (kind === "save" && r.amount > 0) ? " pos" : "")}>{amt}</span>
      </div>
    );
    return (
      <SwipeRow key={kind + r.id} onDelete={() => (isInc ? deleteIncome(r.id) : deleteTxn(r.id))} className="actrow-wrap">
        <button type="button" className="actrow-btn" onClick={open} aria-label={name + ", " + amt + ", " + relDate(r.date) + ". Edit"}>
          {body}
        </button>
      </SwipeRow>
    );
  };
  // Each day is its own panel with the total beside its name.
  const dayPanel = (key, label, total, rows, kind) => (
    <div key={key} className="daygroup">
      {label && (
        <div className="dayhead">
          <span>{label}</span>
          <span className="dh-total">{total}</span>
        </div>
      )}
      <div className="g actlist">{rows.map((r) => row(r, kind))}</div>
    </div>
  );
  const listCard = (groups, kind, empty, extra) => (
    <div>
      {groups.length === 0 || (groups.length === 1 && groups[0].rows.length === 0)
        ? empty && <section className="g">{empty}</section>
        : groups.map((g) =>
            dayPanel(
              g.key,
              g.label,
              g.label &&
                (kind === "spend"
                  ? (g.total < 0 ? "+" : "") + money(Math.abs(g.total))
                  : (g.total < 0 ? "\u2212" : "+") + money(Math.abs(g.total))),
              g.rows,
              kind,
            ),
          )}
      {extra}
    </div>
  );
  const xferSection = (list, label, kind) =>
    list.length > 0 && dayPanel("xfer", label, money(list.reduce((s, r) => s + Math.abs(r.amount), 0)), list, kind);
  const emptyMsg = (ic, a, b) => (
    <div className="empty">
      <span className="e-ic">
        <Icon d={ic} />
      </span>
      {a}
      <br />
      {b}
    </div>
  );
  const inMonth = showAll ? "" : " in " + monthLabel(month);

  return (
    <div>
      <div className="titlebar">
        <h1 className="screen-title">Activity</h1>
        <AddCash openSheet={p.openAdd} />
      </div>
      {billPrompt && (
        <div className="billprompt-bubble billprompt-inline" role="group" aria-label="Is this a recurring bill?">
          <div className="bt-msg">Is “{I.cleanName(billPrompt.merchant)}” a recurring bill?</div>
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
            {" is held back each month until you remove it in Bills."}
          </div>
        </div>
      )}
      <section className="g actsum" aria-label="Your money">
        <div className="statrow">
          <div className="stat">
            <div className="stat-l">In the bank</div>
            {p.availableNow != null ? (
              <div className={"stat-v" + (p.availableNow < 0 ? " neg" : "")}>{money(p.availableNow)}</div>
            ) : (
              <button className="linklike stat-link" onClick={() => goSettings("banks")}>
                Connect a bank
              </button>
            )}
          </div>
          <div className="stat">
            <div className="stat-l">Your stash</div>
            <div className="stat-v">{fmt0(p.savedTotal)}</div>
          </div>
        </div>
        <div className="sumline">
          <span>{monthLabel(month)}</span>
          <span>
            <b>{fmt0(monthIncomeC)}</b> in
          </span>
          <span>
            <b>{fmt0(outPurch)}</b> spent
          </span>
          {outBills > 0 && (
            <span>
              <b>{fmt0(outBills)}</b> planned bills
            </span>
          )}
          {outSaved > 0 && (
            <span>
              <b>{fmt0(outSaved)}</b> stashed
            </span>
          )}
        </div>
        {hasBankFeed && (
          <div className={"syncline" + (bankStatus.bad ? " bad" : "")} role="status">
            <span className="sync-dot" aria-hidden="true" />
            <span className="sync-msg">{bankStatus.msg}</span>
            {needsRelogin && (
              <button
                className="linklike"
                onClick={() => {
                  try {
                    localStorage.setItem("stash.reconnect", "1");
                  } catch (e) {}
                  p.setTab("settings");
                }}
              >
                Reconnect
              </button>
            )}
            <button className="linklike" onClick={p.bankSyncNow}>
              Sync now
            </button>
          </div>
        )}
      </section>
      <div className="seg wide" role="group" aria-label="Show">
        {[
          ["spend", "Spending"],
          ["income", "Income"],
          ["save", "Stashed"],
        ].map(([k, l]) => (
          <button key={k} className={view === k ? "on" : ""} aria-pressed={view === k} onClick={() => setView(k)}>
            {l}
          </button>
        ))}
      </div>
      <div className="actbar">
        <input
          className="actsearch"
          type="search"
          inputMode="search"
          placeholder="Search coffee or groceries"
          aria-label="Search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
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
          aria-label="Month"
        >
          <option value="all">All months</option>
          {monthOptions.map((m) => (
            <option key={m} value={m}>
              {monthLabel(m)}
            </option>
          ))}
        </select>
        <select className="actsort" value={sortBy} onChange={(e) => setSortBy(e.target.value)} aria-label="Sort">
          <option value="date">Newest</option>
          <option value="amount">Largest</option>
        </select>
      </div>
      {view === "spend" &&
        listCard(
          dayGroups(spendList, (t) => t.amount),
          "spend",
          !excludedSpend.length && emptyMsg("cart", q2 ? "Nothing matches that search." : "Nothing spent" + inMonth + " yet.", q2 ? "Try a different search." : "Card spending shows up here once your bank syncs."),
          xferSection(excludedSpend, "Transfers left out", "xfer-spend"),
        )}
      {view === "income" && (
        <div>
          {(p.settings.monthlyIncome || 0) > 0 && (
            <div className="planline">
              <span className="pl-name">Monthly plan income</span>
              <span className="pl-amt">
                {fmt0(p.settings.monthlyIncome)}
                <small>/mo</small>
              </span>
            </div>
          )}
          {listCard(
            dayGroups(incomeList, (e) => e.amount),
            "income",
            !excludedIncome.length && emptyMsg("down", "No deposits" + inMonth + ".", "Tap Cash to log money you were handed."),
            xferSection(excludedIncome, "Transfers left out", "xfer-income"),
          )}
        </div>
      )}
      {view === "save" && (
        <div>
          <div className="planline">
            <span className="pl-name">Your stash</span>
            <span className="pl-amt">{fmt0(p.savedTotal)}</span>
          </div>
          {(p.savingsFeed || []).some((r) => showAll || C.monthOf(r.date) === month) && (
            <section>
              <div className="dayhead">
                <span>From your bank</span>
              </div>
              <div className="g actlist">
              {(p.savingsFeed || [])
                .filter((r) => showAll || C.monthOf(r.date) === month)
                .map((r) => (
                  <div key={"sfr-" + r.id} className="actrow">
                    <IconChip kind="stash" icon="tuck" />
                    <span className="ar-main">
                      <span className="ar-name">{r.label}</span>
                      <span className="ar-sub">{shortDate(r.date)}</span>
                    </span>
                    <span className="ar-amt pos">+{money(r.cents)}</span>
                  </div>
                ))}
              </div>
            </section>
          )}
          {listCard(
            dayGroups(saveList, (t) => t.amount),
            "save",
            !(p.savingsFeed || []).some((r) => showAll || C.monthOf(r.date) === month) &&
              emptyMsg("tuck", "Nothing stashed" + inMonth + ".", "Savings from your connected accounts show up here."),
          )}
        </div>
      )}
      {editSheet && ReactDOM.createPortal(editSheet, document.body)}
    </div>
  );
}
