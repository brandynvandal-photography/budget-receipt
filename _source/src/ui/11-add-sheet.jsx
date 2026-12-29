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
function preprocessImage(img, MAX = 1600) {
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
// Text from a photo, read on this device. onPct is called while it works.
async function readPhoto(file, onPct, size) {
  await loadTesseract();
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = () => rej(new Error("image"));
      i.src = url;
    });
    return await readCanvas(preprocessImage(img, size), onPct, size);
  } finally {
    URL.revokeObjectURL(url);
  }
}
async function readCanvas(canvas, onPct, size) {
  const T = await loadTesseract();
  const worker = await T.createWorker("eng", 1, {
    logger: (m) => m.status === "recognizing text" && onPct && onPct(Math.round((m.progress || 0) * 100)),
  });
  try {
    // keeps a label and its numbers on one line
    if (size) await worker.setParameters({ tessedit_pageseg_mode: "6", preserve_interword_spaces: "1" });
    return (await worker.recognize(canvas)).data.text || "";
  } finally {
    await worker.terminate();
  }
}
// pdf.js, pinned and hash-checked like Tesseract. An import can't carry a hash, so
// the two files are fetched with one and run from memory.
const PDF_BASE = "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/legacy/build/";
const PDF_SRI = "sha384-z/XbAtvhBXJoK+yvYimnFuTCF6/2wTCDSIFD09/HtIfwFtvDKOMdAe5Z3wOChkmW";
const PDF_WORKER_SRI = "sha384-vbNBYP03jHFPlgtK4qSXtazEmGfmpTWlSsfq9OiU20MroW/Q9TbaEXiM7PpeWg+6";
function loadPdf() {
  if (!loadPdf._p) {
    const get = async (name, integrity) => {
      const r = await fetch(PDF_BASE + name, { integrity });
      if (!r.ok) throw new Error("cdn");
      return URL.createObjectURL(new Blob([await r.blob()], { type: "text/javascript" }));
    };
    loadPdf._p = Promise.all([get("pdf.min.mjs", PDF_SRI), get("pdf.worker.min.mjs", PDF_WORKER_SRI)])
      .then(async ([lib, worker]) => {
        const pdf = await import(lib);
        pdf.GlobalWorkerOptions.workerSrc = worker;
        return pdf;
      })
      .catch(() => {
        loadPdf._p = null;
        throw new Error("cdn");
      });
  }
  return loadPdf._p;
}
// The text of a PDF's first pages, line by line. A page that is only a picture is
// read like a photo. `done(text)` stops early once a page has what is needed.
async function readPdf(file, onPct, size, done) {
  const pdf = await loadPdf();
  const task = pdf.getDocument({ data: await file.arrayBuffer(), isEvalSupported: false });
  try {
    const doc = await task.promise.catch((e) => {
      throw new Error(e && e.name === "PasswordException" ? "password" : "image");
    });
    for (let n = 1; n <= Math.min(4, doc.numPages); n++) {
      const page = await doc.getPage(n);
      const lines = [];
      (await page.getTextContent()).items.forEach((t) => {
        if (!t.str || !t.str.trim()) return;
        const x = t.transform[4], y = t.transform[5], h = Math.abs(t.transform[3]) || 8;
        const line = lines.find((l) => Math.abs(l.y - y) < h * 0.5);
        if (line) line.t.push([x, t.str]);
        else lines.push({ y, t: [[x, t.str]] });
      });
      let text = lines
        .sort((a, b) => b.y - a.y)
        .map((l) => l.t.sort((a, b) => a[0] - b[0]).map((t) => t[1]).join(" "))
        .join("\n");
      if (text.length < 40) {
        const one = page.getViewport({ scale: 1 }),
          view = page.getViewport({ scale: size / Math.max(one.width, one.height) });
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(view.width);
        canvas.height = Math.round(view.height);
        await page.render({ canvasContext: canvas.getContext("2d"), viewport: view }).promise;
        text = await readCanvas(canvas, onPct, size);
      }
      const got = done(text);
      if (got) return got;
    }
    return null;
  } finally {
    task.destroy();
  }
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
        ? "Income needs an amount above $0 and a date."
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
          ? "Check the details and save."
          : "Double-check this best guess at the total.",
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
        msg: "Try a closer and straighter photo in good light.",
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
      const text = await readPhoto(file, (progress) =>
        setScan({
          phase: "reading",
          progress,
          msg: "Reading the image on your phone\u2026",
        }),
      );
      handleParsed(text);
    } catch (e) {
      setScan({
        phase: "error",
        progress: 0,
        msg: "The first scan needs internet to download the reader.",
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
            ? "Found " + rows.length + (rows.length === 1 ? " item" : " items") + " to check"
            : kind === "income"
              ? "Cash in hand"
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
            {busy ? scan.msg : "Scan a receipt or bank screenshot"}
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
            <span>
              <b>Couldn't read it</b>
              <span className="v-sub">{scan.msg}</span>
            </span>
          </div>
        )}
        {scan.phase === "done" && scan.msg && (
          <div className="verdict green">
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
                          <option value="">Pick a category</option>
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
              All items use this date.
            </div>
          </div>
        )}
        {!rows && (
          <div>
            {kind === "income" ? (
              <div className="cash-sub">
                Only cash needs logging here.
              </div>
            ) : null}
            <div className="f-grid">
              <MoneyInput
                allowNegative={kind !== "income"}
                className="full"
                autoFocus={true}
                placeholder={
                  kind === "income"
                    ? "How much?"
                    : kind === "save"
                      ? "Amount (minus to take back out)"
                      : "Amount (minus for a refund)"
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
                    ? "Who paid you?"
                    : kind === "save"
                      ? "Note (optional)"
                      : "Where was it?"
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
                  <option value="">Pick a category or leave it for later</option>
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
                <b>Possible duplicate</b>
                <div className="v-sub">
                  {"You already have "}
                  {money(C.parseDollars((form.amount || "").replace(/\.$/, "")) || 0)}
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
