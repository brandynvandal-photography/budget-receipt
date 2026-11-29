// (EditSheet removed \u2014 tap-to-edit retired; bank sync is the source of truth.
// Spending categories are still editable inline via the .catpick <select>.)
const TESSERACT_CDN = "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js";
// SRI hash of the pinned 5.1.1 build — a tampered/substituted CDN response is
// rejected by the browser before it can run. crossOrigin lets SRI apply.
const TESSERACT_SRI = "sha384-GJqSu7vueQ9qN0E9yLPb3Wtpd7OrgK8KmYzC8T1IysG1bcvxvIO4qtYR/D3A991F";
function loadTesseract() {
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  if (!loadTesseract._p) {
    loadTesseract._p = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = TESSERACT_CDN;
      s.integrity = TESSERACT_SRI;
      s.crossOrigin = "anonymous";
      s.onload = () => resolve(window.Tesseract);
      s.onerror = () => {
        loadTesseract._p = null;
        reject(new Error("cdn"));
      };
      document.head.appendChild(s);
    });
  }
  return loadTesseract._p;
}
function preprocessImage(img) {
  const MAX = 1600;
  const scale = Math.min(1, MAX / Math.max(img.width, img.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(img.width * scale);
  canvas.height = Math.round(img.height * scale);
  const ctx = canvas.getContext("2d");
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  const d = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const px = d.data;
  for (let i = 0; i < px.length; i += 4) {
    let g = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
    g = Math.max(0, Math.min(255, (g - 128) * 1.25 + 128));
    px[i] = px[i + 1] = px[i + 2] = g;
  }
  ctx.putImageData(d, 0, 0);
  return canvas;
}
function AddSheet({
  month,
  addTxn,
  addIncome,
  addBatch,
  categories,
  merchantMap,
  dupCheck,
  initial,
  initialKind,
  simpleMode,
  close,
}) {
  const [kind, setKind] = useState(initialKind || "spend");
  const defaultDate = month === CURRENT_MONTH ? TODAY : month + "-15";
  const [form, setForm] = useState({
    date: defaultDate,
    merchant: "",
    amount: "",
    categoryId: "",
    ...(initial || {}),
  });
  const [scan, setScan] = useState({
    phase: "idle",
    progress: 0,
    msg: "",
  });
  const [rows, setRows] = useState(null);
  const [rowsDate, setRowsDate] = useState(defaultDate);
  const [saveErr, setSaveErr] = useState("");
  const [dupWarn, setDupWarn] = useState(null);
  const save = () => {
    // duplicate notice: same amount within a day of an existing entry
    const dc = C.parseDollars((form.amount || "").replace(/\.$/, ""));
    if (dc != null && dc > 0 && dupCheck) {
      const dup = dupCheck(kind === "income" ? "income" : "spend", dc, form.date);
      if (dup) {
        setDupWarn(dup);
        return;
      }
    }
    commit();
  };
  const commit = () => {
    setDupWarn(null);
    let f = form;
    if (kind === "save") {
      const savingCat = categories.find((c) => c.class === "SAVING");
      f = {
        ...f,
        categoryId: savingCat ? savingCat.id : "",
        merchant: f.merchant || "Savings",
      };
      const ok2 = addTxn(f);
      if (ok2) {
        close();
        return;
      }
      setSaveErr("Enter a valid amount (numbers only) and a date.");
      return;
    }
    if (simpleMode && kind === "spend" && !f.categoryId && window.BudgetReceipt) {
      const g = window.BudgetReceipt.guessCategory(f.merchant || "", categories, merchantMap);
      if (g)
        f = {
          ...f,
          categoryId: g,
        };
    }
    const ok = (kind === "income" ? addIncome : addTxn)(f);
    if (ok) {
      close();
      return;
    }
    setSaveErr(
      kind === "income"
        ? "Income needs an amount greater than $0 and a date."
        : "Enter a valid amount (numbers only) and a date.",
    );
  };
  const handleParsed = (text) => {
    const R = window.BudgetReceipt;
    const parsed = R.parseCapture(text, TODAY);
    if (parsed.mode === "receipt") {
      const rec = parsed.receipt;
      const guess = R.guessCategory(rec.merchant || "", categories, merchantMap) || "";
      setRows(null);
      setKind("spend");
      setForm({
        date: rec.dateISO,
        merchant: rec.merchant,
        amount: (rec.totalCents / 100).toFixed(2),
        categoryId: guess,
      });
      setScan({
        phase: "done",
        progress: 100,
        msg: rec.labeled
          ? "Read the receipt \u2014 check the details, then save."
          : "Best guess at the total \u2014 please double-check it.",
      });
    } else if (parsed.mode === "list") {
      setRows(
        parsed.rows.map((r) => ({
          ...r,
          include: true,
          categoryId: r.kind !== "income" ? R.guessCategory(r.label, categories, merchantMap) || "" : "",
        })),
      );
      setScan({
        phase: "done",
        progress: 100,
        msg: "",
      });
    } else {
      setScan({
        phase: "error",
        progress: 0,
        msg: "Couldn't find any amounts. Try a closer, straighter, well-lit shot.",
      });
    }
  };
  window.__scanText = handleParsed;
  const handleFile = async (file) => {
    if (!file) return;
    try {
      setScan({
        phase: "loading",
        progress: 0,
        msg: "Getting the reader (one-time download)\u2026",
      });
      const T = await loadTesseract();
      const url = URL.createObjectURL(file);
      const img = await new Promise((res, rej) => {
        const i = new Image();
        i.onload = () => res(i);
        i.onerror = rej;
        i.src = url;
      });
      const canvas = preprocessImage(img);
      URL.revokeObjectURL(url);
      setScan({
        phase: "reading",
        progress: 0,
        msg: "Reading the image on your phone\u2026",
      });
      const worker = await T.createWorker("eng", 1, {
        logger: (m) => {
          if (m.status === "recognizing text") {
            setScan({
              phase: "reading",
              progress: Math.round((m.progress || 0) * 100),
              msg: "Reading the image on your phone\u2026",
            });
          }
        },
      });
      const out = await worker.recognize(canvas);
      await worker.terminate();
      handleParsed(out.data.text || "");
    } catch (e) {
      setScan({
        phase: "error",
        progress: 0,
        msg: "Scanning needs an internet connection the first time (it downloads the reader). You can still type it in below.",
      });
    }
  };
  const includedCount = rows ? rows.filter((r) => r.include).length : 0;
  const importRows = () => {
    const chosen = rows.filter((r) => r.include);
    if (chosen.length && addBatch(chosen, rowsDate)) close();
  };
  const busy = scan.phase === "loading" || scan.phase === "reading";
  return (
    <div>
      <div className="sheet-bg" onClick={close} />
      <DragSheetShell close={close}>
        <h3>
          {rows
            ? "Found " + rows.length + " items \u2014 check them"
            : kind === "income"
              ? "\u{1F4B5} Cash in hand"
              : "Add " + (kind === "save" ? "savings" : "spending")}
        </h3>
        {false && (
          <label className={"scanbtn" + (busy ? " busy" : "")}>
            <input
              type="file"
              accept="image/*"
              style={{
                display: "none",
              }}
              disabled={busy}
              onChange={(e) => {
                handleFile(e.target.files[0]);
                e.target.value = "";
              }}
            />
            {busy ? scan.msg : "\u{1F4F7} Scan a receipt or bank screenshot"}
          </label>
        )}
        {busy && (
          <div
            className="meter"
            style={{
              margin: "8px 0",
            }}
          >
            <i
              style={{
                width: scan.progress + "%",
              }}
            />
          </div>
        )}
        {scan.phase === "error" && (
          <div className="verdict red">
            <span className="v-ic">✕</span>
            <span>
              <b>Couldn't read it</b>
              <span className="v-sub">{scan.msg}</span>
            </span>
          </div>
        )}
        {scan.phase === "done" && scan.msg && (
          <div className="verdict green">
            <span className="v-ic">✓</span>
            <span>
              <b>Scanned</b>
              <span className="v-sub">{scan.msg}</span>
            </span>
          </div>
        )}
        {rows && (
          <div>
            <div className="scanlist">
              {rows.map((r, i) => (
                <div key={i} className="scanrow">
                  <input
                    type="checkbox"
                    checked={r.include}
                    onChange={() =>
                      setRows(
                        rows.map((x, j) =>
                          j === i
                            ? {
                                ...x,
                                include: !x.include,
                              }
                            : x,
                        ),
                      )
                    }
                  />
                  <div className="s-main">
                    <div className="s-label">{r.label}</div>
                    <div className="s-controls">
                      <select
                        className="catpick kindpick"
                        value={r.kind}
                        onChange={(e) =>
                          setRows(
                            rows.map((x, j) =>
                              j === i
                                ? {
                                    ...x,
                                    kind: e.target.value,
                                  }
                                : x,
                            ),
                          )
                        }
                      >
                        <option value="spend">spending</option>
                        <option value="income">income</option>
                        <option value="refund">refund</option>
                      </select>
                      {r.kind !== "income" && !simpleMode && (
                        <select
                          className="catpick"
                          value={r.categoryId}
                          onChange={(e) =>
                            setRows(
                              rows.map((x, j) =>
                                j === i
                                  ? {
                                      ...x,
                                      categoryId: e.target.value,
                                    }
                                  : x,
                              ),
                            )
                          }
                        >
                          <option value="">🏷 pick category</option>
                          {categories.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.icon} {c.name}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  </div>
                  <span
                    className={
                      "s-amt" + (r.kind === "income" ? " pos-amt" : r.kind === "refund" ? " ref-amt" : "")
                    }
                  >
                    {r.kind === "income" ? "+" : r.kind === "refund" ? "\u2212" : ""}
                    {money(r.cents)}
                  </span>
                </div>
              ))}
            </div>
            <div
              className="f-grid"
              style={{
                marginTop: 10,
              }}
            >
              <input type="date" value={rowsDate} onChange={(e) => setRowsDate(e.target.value)} />
              <button
                className="btn quiet"
                onClick={() => {
                  setRows(null);
                  setScan({
                    phase: "idle",
                    progress: 0,
                    msg: "",
                  });
                }}
              >
                Back
              </button>
              <button className="save" onClick={importRows} disabled={!includedCount}>
                {"Add "}
                {includedCount}
                {" item"}
                {includedCount === 1 ? "" : "s"}
              </button>
            </div>
            <div className="hint">
              Uses one date for all items — you can edit any of them later in Activity.
            </div>
          </div>
        )}
        {!rows && (
          <div>
            {kind === "income" ? (
              <div className="cash-sub">
                Card deposits sync from your bank — only cash you were handed needs logging.
              </div>
            ) : null}
            <div className="f-grid">
              <input
                className="full"
                type="number"
                inputMode="decimal"
                step="0.01"
                autoFocus={true}
                placeholder={
                  kind === "income"
                    ? "How much? $"
                    : kind === "save"
                      ? "Amount to set aside $ (negative = take back out)"
                      : "Amount $ (negative = refund)"
                }
                value={form.amount}
                onChange={(e) =>
                  setForm({
                    ...form,
                    amount: e.target.value,
                  })
                }
              />
              <input
                placeholder={
                  kind === "income"
                    ? "From who? (optional)"
                    : kind === "save"
                      ? "Note (optional)"
                      : "Where (e.g. Fred Meyer)"
                }
                value={form.merchant}
                onChange={(e) =>
                  setForm({
                    ...form,
                    merchant: e.target.value,
                  })
                }
              />
              <input
                type="date"
                value={form.date}
                onChange={(e) =>
                  setForm({
                    ...form,
                    date: e.target.value,
                  })
                }
              />
              {kind === "spend" && !simpleMode && (
                <select
                  className="full"
                  value={form.categoryId}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      categoryId: e.target.value,
                    })
                  }
                >
                  <option value="">Pick a category (or leave for later)</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.icon} {c.name}
                    </option>
                  ))}
                </select>
              )}
              <button className="save" onClick={save}>
                {kind === "income" ? "Add cash" : "Save"}
              </button>
            </div>
            {dupWarn && (
              <div
                className="verdict amber"
                style={{
                  marginTop: 8,
                  display: "block",
                }}
              >
                <b>⚠ Possible duplicate</b>
                <div className="v-sub">
                  {"You already have "}
                  {money(C.parseDollars((form.amount || "").replace(/\\.$/, "")) || 0)}
                  {" for \u201c"}
                  {dupWarn.label}
                  {"\u201d on "}
                  {monthShort(C.monthOf(dupWarn.date))} {+dupWarn.date.slice(8, 10)}.
                </div>
                <div
                  className="btn-row"
                  style={{
                    marginTop: 8,
                  }}
                >
                  <button className="btn quiet" onClick={() => setDupWarn(null)}>
                    Cancel
                  </button>
                  <button className="btn primary" onClick={commit}>
                    Add anyway
                  </button>
                </div>
              </div>
            )}
            {saveErr && (
              <div
                className="verdict red"
                style={{
                  marginTop: 8,
                }}
              >
                <span className="v-ic">✕</span>
                <span>
                  <b>Not saved</b>
                  <span className="v-sub">{saveErr}</span>
                </span>
              </div>
            )}
          </div>
        )}
      </DragSheetShell>
    </div>
  );
}
