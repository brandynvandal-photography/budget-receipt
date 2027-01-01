/* ---- Map: where the money went, as parts that add up. Blocks (a treemap) or
   Flow (one stream per part) for the current pay cycle or any past month, then
   the same period day by day, then month against month. The numbers come from
   BudgetInsights.map / days, so they match Home. ---- */
function useWidth(start) {
  const ref = useRef(null);
  const [w, setW] = useState(start);
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => el.clientWidth && setW(el.clientWidth);
    read();
    if (!window.ResizeObserver) return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}
const PART_SHORT = { free: "Free", floor: "Floor", basics: "Basics" };
// "Bills" next to "Bills coming up" has to say which one is already paid.
const partName = (part) => (part.key === "bills" && part.name === "Bills" ? "Bills paid" : part.name);
const partKind = (part) => (part.kind === "free" ? "stash" : part.kind);
// How a part compares with the usual for the same days: "+$23", "−$12", "On track".
function vsUsual(part) {
  if (part.usual == null) return "";
  const d = part.cents - part.usual;
  return Math.abs(d) < 500 ? "On track" : (d > 0 ? "+" : "\u2212") + fmt0(Math.abs(d));
}
const GAP = 7;
function Blocks({ m, usual, pick, setPick }) {
  const [box, W] = useWidth(350);
  const H = Math.round(Math.max(380, Math.min(520, W * 1.1)));
  const tiles = I.blocks(m.parts, W, H).map((t) => {
    const w = t.w - GAP,
      h = t.h - GAP,
      full = (!m.past && PART_SHORT[t.part.key]) || partName(t.part),
      name = t.part.key === "held" && w <= full.length * 7.1 + 24 ? "Bills due" : full;
    return { ...t, iw: w, ih: h, name, big: w > name.length * 7.1 + 24 && w > whole(t.part.cents).length * 9.6 + 24 && h > 50 };
  });
  const chips = tiles.filter((t) => !t.big || (usual && t.part.usual != null && t.ih <= 68));
  return (
    <div>
      <div className="map" ref={box} style={{ height: H }}>
        {tiles.map((t, i) => {
          const p = t.part;
          return (
            <button
              key={p.key}
              type="button"
              className={"tile k-" + partKind(p) + (pick && pick !== p.key ? " off" : "")}
              style={{ left: t.x, top: t.y, width: t.w, height: t.h }}
              aria-pressed={pick === p.key}
              aria-label={partName(p) + " " + whole(p.cents)}
              data-part={p.key}
              onClick={() => setPick(pick === p.key ? null : p.key)}
            >
              <span className={t.big ? "lab" : ""} style={{ borderRadius: Math.min(22, t.iw * 0.34, t.ih * 0.34), animationDelay: i * 0.05 + "s" }}>
                {t.big ? (
                  <React.Fragment>
                    {t.name}
                    <strong style={{ fontSize: Math.max(17, Math.min(38, t.iw / (whole(p.cents).length * 0.72), t.ih * 0.34)) }}>{whole(p.cents)}</strong>
                    {usual && p.usual != null && t.ih > 68 && <em>{vsUsual(p)}</em>}
                  </React.Fragment>
                ) : (
                  t.iw > 18 && t.ih > 18 && <Icon d={catIcon(p.key)} size={Math.min(20, t.iw * 0.6, t.ih * 0.6)} />
                )}
              </span>
            </button>
          );
        })}
      </div>
      {chips.length > 0 && (
        <div className="chips">
          {chips.map(({ part: p }) => (
            <button key={p.key} type="button" className={"chip k-" + partKind(p) + (pick && pick !== p.key ? " off" : "")} onClick={() => setPick(pick === p.key ? null : p.key)}>
              <i />
              {partName(p)} <b className="n">{whole(p.cents)}</b>
              {usual && p.usual != null && <span className="dim">{vsUsual(p)}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
function Flow({ m, usual, pick, setPick }) {
  const [box, W] = useWidth(350);
  const k = 230 / Math.max(1, m.total),
    x0 = 26,
    x1 = Math.round(W * 0.5),
    fit = Math.floor((W - x1 - 24) / 7.8);
  const calm = prefersReduced();
  let y = 6;
  const rows = m.parts.map((p) => {
    const h = Math.max(3, p.cents * k),
      slot = Math.max(46, h + 8),
      top = y + (slot - h) / 2;
    y += slot;
    return { p, h, top };
  });
  const H = y + 6,
    sum = rows.reduce((s, r) => s + r.h, 0);
  let c = (H - sum) / 2;
  const mx = (x0 + x1) / 2;
  return (
    <div ref={box}>
      <svg className="flow swap" viewBox={"0 0 " + W + " " + H} width={W} height={H} role="group" aria-label="Money flowing to each part">
        <rect x={4} y={c} width={22} height={sum} rx={11} fill="var(--accent)" fillOpacity={0.85} />
        {rows.map(({ p, h, top: a }, i) => {
          const at = c;
          c += h;
          const mid = "M" + x0 + " " + (at + h / 2) + "C" + mx + " " + (at + h / 2) + " " + mx + " " + (a + h / 2) + " " + x1 + " " + (a + h / 2);
          const was = usual && p.usual > 0 ? Math.max(4, p.usual * k) : 0;
          const toggle = () => setPick(pick === p.key ? null : p.key);
          return (
            <g
              key={p.key}
              className={"k-" + partKind(p) + (pick && pick !== p.key ? " off" : "")}
              role="button"
              tabIndex={0}
              aria-pressed={pick === p.key}
              aria-label={partName(p) + " " + whole(p.cents)}
              data-part={p.key}
              onClick={toggle}
              onKeyDown={(e) => {
                if (e.key !== "Enter" && e.key !== " ") return;
                e.preventDefault();
                toggle();
              }}
            >
              <path
                d={
                  "M" + x0 + " " + at + "C" + mx + " " + at + " " + mx + " " + a + " " + x1 + " " + a + "V" + (a + h) +
                  "C" + mx + " " + (a + h) + " " + mx + " " + (at + h) + " " + x0 + " " + (at + h) + "Z"
                }
                fill="rgb(var(--c))"
                fillOpacity={0.5}
              />
              {!calm &&
                [0, 1].map((z) => (
                  <circle key={z} r={Math.min(5, Math.max(2, h * 0.16))} fill="#fff" fillOpacity={0.9}>
                    <animateMotion dur={3.2 + i * 0.25 + "s"} begin={"-" + (z * 1.7 + i * 0.4) + "s"} repeatCount="indefinite" path={mid} />
                  </circle>
                ))}
              <rect x={x1} y={a} width={8} height={h} rx={Math.min(4, h / 2)} fill="rgb(var(--c))" />
              {was > 0 && (
                <rect x={x1 - 3} y={a + h / 2 - was / 2} width={14} height={was} rx={5} fill="none" stroke="var(--ink)" strokeWidth={1.7} strokeDasharray="3 3" />
              )}
              <rect x={x1} y={a + h / 2 - 22} width={W - x1} height={44} fill="transparent" />
              <text x={x1 + 22} y={a + h / 2 - 3}>
                {partName(p).length > fit ? partName(p).slice(0, fit - 1) + "…" : partName(p)}
              </text>
              <text className="a" x={x1 + 22} y={a + h / 2 + 16}>
                {whole(p.cents) + (was > 0 ? " / " + fmt0(p.usual) : "")}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
function PartDetail({ part, m, n, panel, close, openAsk, find, setTab, month }) {
  const later = n.due.find((d) => d.later);
  const names = n.due.filter((d) => !d.later).map((d) => d.name).filter((x, i, a) => a.indexOf(x) === i);
  const cycle = m.period.mode === "cycle";
  const key = part.key;
  let line, act;
  if (key === "free") {
    line = m.past ? "This is what you kept in " + monthLabel(month) + "." : "That is " + whole(n.perDay) + " a day until " + horizonEnd(n) + ".";
    if (!m.past) act = ["Stash or spend?", openAsk];
  } else if (key === "held") {
    const next = later ? whole(later.cents) + " is for " + later.name + " on " + shortDay(later.date) + "." : "";
    line = !names.length ? next :
      (names.length === 1 ? names[0] + " comes" : names.length === 2 ? names[0] + " and " + names[1] + " come" : names[0] + " and " + (names.length - 1) + " more come") +
      " out before " + (n.horizon === "pay" ? "payday." : "the month ends.") + (next && " " + next);
    act = n.due.some((d) => d.skip)
      ? ["Check each one", () => (setTab("home"), setTimeout(showComing, 60))]
      : ["Edit bills", () => openSettings(setTab, "bills")];
  } else if (key === "basics") {
    line = n.basicsShort > 0 ? "Your usual basics cost " + wholeUp(n.basicsShort) + " more than this." : "This is set aside for " + basicsLike(n) + " until " + horizonEnd(n) + ".";
  } else if (key === "floor") {
    line = "This stays put so you never hit zero.";
    act = ["Change your floor", () => openSettings(setTab, "safety")];
  } else {
    const d = part.usual == null ? null : part.cents - part.usual;
    const share = Math.round((part.cents / Math.max(1, m.spent - m.parts.reduce((s, x) => (x.key === "_stash" ? s + x.cents : s), 0))) * 100) + "% of what you spent";
    line =
      key === "_stash"
        ? "You paid yourself first " + (cycle ? "this cycle." : m.past ? "in " + monthLabel(month) + "." : "this month.")
        : d == null
          ? "This is " + share + "."
          : "This is " + share + " and " + (Math.abs(d) < 500 ? "close to your usual." : fmt0(Math.abs(d)) + (d > 0 ? " above" : " below") + " your usual.");
    act = [key === "_un" ? "Sort them out" : key === "_stash" ? "See them" : "See the purchases", () => find(part, m.period)];
  }
  return (
    <div className="over g swap" role="status" ref={panel}>
      <button className="x" onClick={close} aria-label="Close">
        <Icon d="x" size={18} />
      </button>
      <h2>
        {partName(part)} {money(part.cents)}
      </h2>
      <p>{line}</p>
      {act && (
        <button className="act" onClick={act[1]}>
          {act[0]}
        </button>
      )}
    </div>
  );
}
function DayGrid({ src, n, m, month }) {
  const days = useMemo(() => I.days(src, n, month), [src, n, month]);
  const [sel, setSel] = useState(null);
  const cur = days.find((d) => d.date === sel) || days.find((d) => d.today) || days.slice().reverse().find((d) => d.spent > 0) || days[days.length - 1];
  const max = Math.max(1, ...days.map((d) => d.spent));
  // months line up on Sunday; a pay cycle starts its first row on payday
  const pad = m.period.mode === "month" ? new Date(days[0].date + "T12:00").getDay() : 0;
  const heads = Array.from({ length: 7 }, (_, i) => weekday(I.addDays(days[0].date, i - pad)));
  const said = (d) =>
    d.due.length ? d.due.map((x) => x.name).join(" and ") + " due" : d.future ? "nothing due" : d.spent ? money(d.spent) + " spent" : "nothing spent";
  const list = cur.list.slice().sort((a, b) => b.amount - a.amount);
  return (
    <section className="g" style={{ marginTop: 28 }} aria-labelledby="dg-h">
      <h2 className="card-h2" id="dg-h">
        {m.period.mode === "cycle" ? "Your pay cycle" : "Day by day"}
      </h2>
      <p className="dim" style={{ marginTop: 4 }}>
        Taller bars are bigger spending days.
      </p>
      <div className="cal">
        {heads.map((h, i) => (
          <span key={i} className="dow" aria-hidden="true">
            {h}
          </span>
        ))}
        {Array.from({ length: pad }, (_, i) => (
          <span key={"p" + i} />
        ))}
        {days.map((d) => (
          <button
            key={d.date}
            type="button"
            className={d.today ? "today" : void 0}
            aria-pressed={cur.date === d.date}
            aria-label={shortDay(d.date) + " " + said(d)}
            onClick={() => setSel(d.date)}
          >
            {+d.date.slice(8, 10)}
            {d.due.length ? (
              <span className="bar due" />
            ) : d.spent > 0 ? (
              <span className={"bar k-" + d.kind} style={{ height: 5 + 25 * Math.sqrt(d.spent / max) }} />
            ) : (
              <span className="bar none" />
            )}
          </button>
        ))}
      </div>
      <p className="cal-note" aria-live="polite">
        <b>{weekday(cur.date) + " " + shortDay(cur.date)}</b>{" "}
        <span className="dim">
          {cur.due.length
            ? cur.due.map((x) => x.name + " " + money(x.cents)).join(" · ") + (cur.due.length > 1 ? " are held for you" : " is held for you")
            : list.length
              ? list
                  .slice(0, 4)
                  .map((t) => (I.cleanName(t.merchant) || "Purchase") + " " + money(t.amount))
                  .join(" · ") + (list.length > 4 ? " · " + (list.length - 4) + " more" : "")
              : cur.future
                ? "Nothing due"
                : "Nothing spent"}
        </span>
      </p>
    </section>
  );
}
// Net per month (money in minus money out) as columns from one zero line. The
// sign is always printed, so it never rests on color alone.
function NetChart({ src, dataMonths, month, setMonth }) {
  const rows = dataMonths.slice(-6).map((m) => {
    const k = I.kept(src, m);
    return { m, net: k.kept, inc: k.in, out: k.spent, stash: Math.max(0, k.stashed) };
  });
  const maxPos = Math.max(0, ...rows.map((d) => d.net));
  const maxNeg = Math.max(0, ...rows.map((d) => -d.net));
  const span = Math.max(1, maxPos + maxNeg);
  const H = 124;
  const zeroY = Math.round((H * maxPos) / span);
  const signed = (c) => (c > 0 ? "+" : c < 0 ? "\u2212" : "") + fmt0(Math.abs(c));
  return (
    <div className="netchart" role="group" aria-label="Money you kept by month">
      <div className="nc-plot" style={{ height: H, marginBottom: maxNeg > 0 ? 22 : 0 }}>
        <div className="nc-zero" style={{ top: zeroY }} aria-hidden="true" />
        {rows.map((d) => {
          const sel = d.m === month,
            neg = d.net < 0;
          const h = d.net === 0 ? 0 : Math.max(3, Math.round((Math.abs(d.net) / span) * H));
          return (
            <button
              key={d.m}
              type="button"
              className={"nc-col" + (sel ? " on" : "") + (neg ? " neg" : "")}
              aria-pressed={sel}
              aria-label={monthLabel(d.m) + " " + signed(d.net) + " with " + fmt0(d.inc) + " in and " + fmt0(d.out) + " spent" + (d.stash > 0 ? " and " + fmt0(d.stash) + " stashed" : "")}
              onClick={() => setMonth(d.m)}
            >
              <span className="nc-bar" style={{ top: neg ? zeroY : zeroY - h, height: h }}>
                {!neg && d.stash > 0 && <i style={{ height: Math.min(100, (d.stash / Math.max(1, d.net)) * 100) + "%" }} />}
              </span>
              {(sel || rows.length < 5) && (
                <span className="nc-val" style={{ top: neg ? zeroY + h + 4 : zeroY - h - 21 }}>
                  {signed(d.net)}
                </span>
              )}
            </button>
          );
        })}
      </div>
      <div className="nc-axis" aria-hidden="true">
        {rows.map((d) => (
          <span key={d.m} className={d.m === month ? "on" : ""}>
            {monthShort(d.m)}
          </span>
        ))}
      </div>
    </div>
  );
}
// The Map tab: the money map, or what repeats.
function MapTab(p) {
  const { mapView, setMapView } = p;
  return (
    <div>
      <div className="seg wide viewpick" role="group" aria-label="View">
        {[
          ["map", "Money map"],
          ["repeats", "Repeats"],
        ].map(([k, l]) => (
          <button key={k} type="button" aria-pressed={mapView === k} onClick={() => setMapView(k)}>
            {l}
          </button>
        ))}
      </div>
      {mapView === "repeats" ? <Repeats {...p} /> : <MoneyMap {...p} />}
    </div>
  );
}
function MoneyMap(p) {
  const { now: n, src, month, setMonth, dataMonths, catById, income, txns, find, openAsk, setTab } = p;
  const [style, setStyle] = useState("blocks");
  const [usual, setUsual] = useState(false);
  const [pick, setPickRaw] = useState(null);
  const over = useRef(null);
  const m = useMemo(() => I.map(src, n, month), [src, n, month]);
  const part = m.parts.find((x) => x.key === pick);
  const canCompare = m.parts.some((x) => x.usual != null);
  const cycle = m.period.mode === "cycle";
  const setPick = (k) => {
    buzz(5);
    setPickRaw(k);
  };
  const openMonth = (v) => {
    setPickRaw(null);
    setMonth(v);
  };
  // the detail panel floats over the map: scroll just enough to keep the
  // tapped part in view above it
  useEffect(() => {
    if (!part || !over.current) return;
    const tile = document.querySelector('[data-part="' + part.key + '"]'),
      panel = over.current;
    if (!tile) return;
    const by = tile.getBoundingClientRect().bottom - (window.innerHeight - panel.offsetHeight - 116);
    if (by > 0) window.scrollBy({ top: by, behavior: prefersReduced() ? "auto" : "smooth" });
  }, [pick]);
  const past = dataMonths.filter((x) => x < CURRENT_MONTH).slice(-12).reverse();
  const inC = C.monthIncome(income, month),
    outC = C.monthSpend(txns, month);
  const asideC = txns.reduce(
    (s, t) => (C.monthOf(t.date) === month && !t.isTransfer && !t.billCovered && I.kindOf(catById[t.categoryId]) === "stash" ? s + t.amount : s),
    0,
  );
  return (
    <div>
      <div>
        <h1 className="screen-title">Where your money went</h1>
        <p className="screen-sub">
          {m.short > 0
            ? m.past
              ? monthLabel(month) + " went over by " + wholeUp(m.short) + "."
              : "You are " + wholeUp(m.short) + " short of your bills" + (n.floor > 0 && n.horizon !== "month" ? " and floor." : ".")
            : m.past
              ? asideC > 0 ? "You stashed " + fmt0(asideC) + " in " + monthLabel(month) + "." : "This is all of " + monthLabel(month) + "."
              : cycle
                ? "This starts at your last payday on " + shortDay(m.period.start) + "."
                : "This is " + monthLabel(month) + " so far."}
        </p>
        <div className="maptools">
          <div className="seg" role="group" aria-label="Map style">
            {[
              ["blocks", "Blocks"],
              ["flow", "Flow"],
            ].map(([k, l]) => (
              <button key={k} type="button" aria-pressed={style === k} onClick={() => setStyle(k)}>
                {l}
              </button>
            ))}
          </div>
          {canCompare && (
            <div className="seg">
              <button type="button" aria-pressed={usual} onClick={() => setUsual(!usual)}>
                Show usual
              </button>
            </div>
          )}
          {past.length > 0 && (
            <select className="perpick" value={m.past ? month : CURRENT_MONTH} onChange={(e) => openMonth(e.target.value)} aria-label="Period">
              <option value={CURRENT_MONTH}>{n.period.mode === "cycle" ? "This pay cycle" : "This month"}</option>
              {past.map((x) => (
                <option key={x} value={x}>
                  {monthLabel(x) + (x.slice(0, 4) !== CURRENT_MONTH.slice(0, 4) ? " " + x.slice(0, 4) : "")}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>
      {m.total > 0 ? (
        <div>
          {style === "flow" ? <Flow {...{ m, usual, pick, setPick }} /> : <Blocks {...{ m, usual, pick, setPick }} />}
          {usual && canCompare && (
            <p className="hint">{style === "flow" ? "The dashed outline is your usual." : "Plus means above your usual and minus means below."}</p>
          )}
          {part && <PartDetail key={part.key} {...{ part, m, n, openAsk, find, setTab, month }} panel={over} close={() => setPick(null)} />}
        </div>
      ) : (
        <div className="g empty">
          <span className="e-ic">
            <Icon d="map" />
          </span>
          Your map draws itself once money moves.
        </div>
      )}
      <DayGrid key={m.period.start + m.period.mode} {...{ src, n, m, month }} />
      {dataMonths.length > 0 && (
        <section className="g" style={{ marginTop: 16 }} aria-labelledby="nc-h">
          <h2 className="card-h2" id="nc-h">
            Month by month
          </h2>
          <p className="dim" style={{ marginTop: 4 }}>
            Bars show what you kept each month.{dataMonths.slice(-6).some((x) => I.kept(src, x).stashed > 0) && " The gold part is what you stashed."}
          </p>
          <NetChart {...{ src, dataMonths, month }} setMonth={openMonth} />
          <div className="sumline">
            <span>
              <b>{fmt0(inC)}</b> in
            </span>
            <span>
              <b>{fmt0(outC - asideC)}</b> spent
            </span>
            {asideC > 0 && (
              <span>
                <b>{fmt0(asideC)}</b> stashed
              </span>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
