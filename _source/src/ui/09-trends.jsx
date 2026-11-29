function NetChart({ income, txns, dataMonths, month, setMonth }) {
  // Net per month (money in minus money out) as columns from one zero line.
  // Polarity is the job: ahead = mint, behind = red, and the sign is always
  // printed too, so it never rests on color alone. Only the selected month
  // carries a value label; hover/focus shows the rest. The "By month" list
  // below the chart is its table view.
  const months = dataMonths.slice(-6);
  const rows = months.map((m) => {
    const net = C.netForMonth(income, txns, m);
    const inc = C.monthIncome(income, m);
    return { m, net, inc, out: inc - net };
  });
  const maxPos = Math.max(0, ...rows.map((d) => d.net));
  const maxNeg = Math.max(0, ...rows.map((d) => -d.net));
  const span = Math.max(1, maxPos + maxNeg);
  const H = 132; // plot height in px
  const zeroY = Math.round((H * maxPos) / span);
  const signed = (c) => (c > 0 ? "+" : c < 0 ? "\u2212" : "") + fmt0(Math.abs(c));
  return (
    <div className="netchart" role="group" aria-label="Money in minus money out, by month">
      <div className="nc-plot" style={{ height: H + "px", marginBottom: maxNeg > 0 ? "22px" : 0 }}>
        <div className="nc-zero" style={{ top: zeroY + "px" }} aria-hidden="true" />
        {rows.map((d) => {
          const sel = d.m === month;
          const neg = d.net < 0;
          const h = d.net === 0 ? 0 : Math.max(3, Math.round((Math.abs(d.net) / span) * H));
          return (
            <button
              key={d.m}
              type="button"
              className={"nc-col" + (sel ? " on" : "") + (neg ? " neg" : "")}
              aria-pressed={sel}
              aria-label={monthLabel(d.m) + ": " + signed(d.net) + " (" + fmt0(d.inc) + " in, " + fmt0(d.out) + " out)"}
              onClick={() => setMonth(d.m)}
            >
              <span
                className="nc-bar"
                style={neg ? { top: zeroY + "px", height: h + "px" } : { top: zeroY - h + "px", height: h + "px" }}
              />
              {sel && (
                <span className="nc-val" style={neg ? { top: zeroY + h + 4 + "px" } : { top: zeroY - h - 20 + "px" }}>
                  {signed(d.net)}
                </span>
              )}
              <span className="nc-tip" role="tooltip">
                <b>{monthLabel(d.m)}</b>
                <span>{signed(d.net)}</span>
                <span>{fmt0(d.inc) + " in \u00b7 " + fmt0(d.out) + " out"}</span>
              </span>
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
function Trends(p) {
  const { income, txns, dataMonths, month, setMonth, catById, sfHist } = p;
  const catRows = useMemo(() => {
    const sums = {};
    txns.forEach((t) => {
      if (t.isTransfer || t.billCovered || C.monthOf(t.date) !== month) return;
      const k = t.categoryId || "_un";
      sums[k] = (sums[k] || 0) + t.amount;
    });
    return Object.keys(sums)
      .map((k) => ({
        id: k,
        name: k === "_un" ? "Uncategorized" : catById[k] ? catById[k].name : k,
        icon: k === "_un" ? "🏷" : catById[k] ? catById[k].icon : "",
        cents: sums[k],
      }))
      .filter((r) => r.cents > 0)
      .sort((a, b) => b.cents - a.cents);
  }, [txns, month, catById]);
  const catMax = Math.max(1, ...catRows.map((r) => r.cents));
  // one actionable nudge from the spending data: biggest flexible category
  // first, then the sharpest month-over-month rise, then the biggest overall
  const tip = useMemo(() => {
    const runway = p.runway;
    const T = (p.settings && p.settings.targetRunway) || 3;
    const hasRunway = runway != null && runway !== Infinity && p.burn > 0;
    // Survival: protect + celebrate small wins, never shame.
    if (hasRunway && runway < 1) {
      const wks = Math.max(1, Math.round(runway * 4.3));
      return (
        "🛟 Your safety net covers about " +
        wks +
        " week" +
        (wks === 1 ? "" : "s") +
        " right now. Even $20 stashed stretches it."
      );
    }
    // Biggest flexible category → trim, framed as a year-long habit (the teach).
    if (catRows.length) {
      const wantIds = {};
      (p.categories || []).forEach((c) => {
        if (c.class === "WANT") wantIds[c.id] = 1;
      });
      const topWant = catRows.find((r) => wantIds[r.id]);
      if (topWant && topWant.cents >= 2e3) {
        const trim = Math.round(topWant.cents * 0.15);
        return (
          topWant.icon +
          " " +
          topWant.name +
          " is your biggest flexible category at " +
          fmt0(topWant.cents) +
          "/mo. Trimming ~15% is " +
          fmt0(trim) +
          "/mo — about " +
          fmt0(trim * 12) +
          " a year toward your stash."
        );
      }
    }
    // Building vs growth coaching, tuned to how much room you have.
    if (hasRunway && runway < T) {
      return (
        "🌱 You're at " +
        runway.toFixed(1) +
        " months of cushion, building toward your " +
        T +
        "-month goal. In My Stash leans a little cautious until you get there — every set-aside counts."
      );
    }
    if (hasRunway) {
      return (
        "🚀 " +
        runway.toFixed(1) +
        " months saved — past your safety goal. From here it's opportunity cost: even $50/week of wants is about " +
        fmt0(C.c(50) * 52) +
        " a year."
      );
    }
    const idx = dataMonths.indexOf(month);
    const prev = idx > 0 ? dataMonths[idx - 1] : null;
    if (prev && catRows.length) {
      const prevSums = {};
      txns.forEach((t) => {
        if (t.isTransfer || C.monthOf(t.date) !== prev) return;
        const k = t.categoryId || "_un";
        prevSums[k] = (prevSums[k] || 0) + t.amount;
      });
      let best = null;
      catRows.forEach((r) => {
        const rise = r.cents - (prevSums[r.id] || 0);
        if (rise >= 2500 && (!best || rise > best.rise))
          best = {
            r,
            rise,
          };
      });
      if (best)
        return (
          best.r.icon +
          " " +
          best.r.name +
          " is up " +
          fmt0(best.rise) +
          " vs " +
          monthLabel(prev) +
          " — worth a look."
        );
    }
    if (!catRows.length) return null;
    const top = catRows[0];
    return (
      "💡 Biggest category: " +
      top.name +
      " at " +
      fmt0(top.cents) +
      ". Small trims here grow your stash fastest."
    );
  }, [catRows, txns, dataMonths, month, p.runway, p.burn]);
  const savePts = useMemo(() => {
    const days = Object.keys(sfHist || {}).sort();
    return days
      .map((d) => ({
        d,
        v: sfHist[d] ? sfHist[d].save : null,
      }))
      .filter((x) => x.v != null)
      .slice(-60);
  }, [sfHist]);
  const line = useMemo(() => {
    if (savePts.length < 2) return null;
    const W = 320,
      H = 92,
      P = 10;
    const vs = savePts.map((x) => x.v);
    const mn = Math.min(...vs),
      mx = Math.max(...vs),
      span = Math.max(1, mx - mn);
    const pts = savePts
      .map(
        (x, i) =>
          (P + (i * (W - 2 * P)) / (savePts.length - 1)).toFixed(1) +
          "," +
          (H - P - ((x.v - mn) / span) * (H - 2 * P)).toFixed(1),
      )
      .join(" ");
    return {
      pts,
      W,
      H,
      last: savePts[savePts.length - 1],
      first: savePts[0],
    };
  }, [savePts]);
  const monthsHist = dataMonths.slice(-6).slice().reverse();
  return (
    <div>
      <h2 className="screen-title">Trends</h2>
      <p className="screen-sub">History, and where the money goes.</p>
      {tip && (
        <section className="card">
          <div className="eyebrow">Quick tip</div>
          <div
            className="sub"
            style={{
              marginTop: 6,
              fontSize: "var(--t-sub)",
              color: "var(--ink2)",
            }}
          >
            {tip}
          </div>
        </section>
      )}
      {dataMonths.length > 0 && (
        <section className="card center">
          <div className="eyebrow">Month by month</div>
          <NetChart
            {...{
              income,
              txns,
              dataMonths,
              month,
              setMonth,
            }}
          />
          <div className="chart-note">Money in minus money out. Tap a month to see it across the app.</div>
        </section>
      )}
      <section className="card">
        <div className="eyebrow">
          {"Where it went · "}
          {monthLabel(month)}
        </div>
        {catRows.length === 0 && (
          <div
            className="empty"
            style={{
              padding: "14px 0 6px",
            }}
          >
            {"No spending recorded for "}
            {monthLabel(month)}
            {" yet."}
          </div>
        )}
        {catRows.map((r) => (
          <div key={r.id} className="row">
            <div className="row-line">
              <span className="row-name">
                <span className="ic">{r.icon}</span>
                {r.name}
              </span>
              <span className="row-amt">{fmt0(r.cents)}</span>
            </div>
            <div className="meter">
              <i
                style={{
                  width: Math.min(100, (r.cents / catMax) * 100) + "%",
                }}
              />
            </div>
          </div>
        ))}
      </section>
      {line && (
        <section className="card">
          <div className="eyebrow">Savings over time</div>
          <svg viewBox={"0 0 " + line.W + " " + line.H} width="100%" aria-label="Savings balance history">
            <polyline
              points={line.pts}
              fill="none"
              stroke="var(--accent)"
              strokeWidth="2.2"
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          </svg>
          <div className="chart-note">
            {monthShort(C.monthOf(line.first.d))} {+line.first.d.slice(8, 10)} {fmt0(line.first.v)}
            {" → today "}
            {fmt0(line.last.v)}
          </div>
        </section>
      )}
      {monthsHist.length > 0 && (
        <section className="card">
          <div className="eyebrow">By month</div>
          {monthsHist.map((m) => {
            const inC = C.monthIncome(income, m),
              outC = C.monthSpend(txns, m);
            const setAsideC = txns.reduce(
              (x, t) =>
                C.monthOf(t.date) === m &&
                !t.isTransfer &&
                !t.billCovered &&
                (catById[t.categoryId] || {}).class === "SAVING"
                  ? x + t.amount
                  : x,
              0,
            );
            const spentC = outC - setAsideC;
            return (
              <div key={m} className="row">
                <div className="row-line">
                  <span className="row-name">{monthLabel(m)}</span>
                  <span className={"row-amt" + (inC - outC < 0 ? " " : "")}>
                    {inC - outC >= 0 ? "+" : ""}
                    {fmt0(inC - outC)}
                  </span>
                </div>
                <div className="row-meta">
                  <span>
                    {fmt0(inC)}
                    {" in · "}
                    {fmt0(spentC)}
                    {" spent"}
                    {setAsideC > 0 ? " · " + fmt0(setAsideC) + " set aside" : ""}
                  </span>
                </div>
              </div>
            );
          })}
        </section>
      )}
    </div>
  );
}
function Budget(p) {
  const { categories, txns, month, planned, setPlanned, unassigned, baseline, rev } = p;
  const [editing, setEditing] = useState(null);
  const groups = [
    ["NEED", "Essentials", "Rent, groceries, the van \u2014 the must-pays"],
    ["WANT", "Fun & extras", "The spending that's a choice"],
    ["SAVING", "Future you", "Savings and safety net"],
  ];
  const zero = unassigned === 0;
  return (
    <div>
      <h2 className="screen-title">
        {monthLabel(month)}
        {" budget"}
      </h2>
      <p className="screen-sub">
        {"Give every dollar of your "}
        {fmt0(baseline.value)}
        {" plan a job."}
      </p>
      <section
        className="card"
        style={{
          paddingTop: 13,
          paddingBottom: 13,
        }}
      >
        <div className="row-line">
          <span className="row-name">{zero ? "Fully planned" : "Still to assign"}</span>
          <span className="row-amt">
            {zero ? <span className="tag ok">✓ fully planned</span> : fmt0(unassigned)}
          </span>
        </div>
        {!zero && <div className="sub">Tap a category to adjust its plan until this hits $0.</div>}
      </section>
      {groups.map(([cls, label, sub]) => {
        const members = categories.filter((c) => c.class === cls && !c.archived);
        if (!members.length) return null;
        return (
          <section key={cls} className="card">
            <h3>{label}</h3>
            <div
              className="sub"
              style={{
                marginBottom: 4,
              }}
            >
              {sub}
            </div>
            {members.map((cat) => {
              const pl = planned(cat.id),
                sp = C.spentForEnvelope(txns, month, cat.id);
              const r = {
                cat,
                planned: pl,
                spent: sp,
                left: pl - sp,
              };
              const isEd = editing === cat.id;
              return (
                <div key={cat.id}>
                  <EnvelopeRow r={r} onTap={() => setEditing(isEd ? null : cat.id)} />
                  {isEd && (
                    <div
                      className="fund-actions"
                      style={{
                        marginTop: 0,
                        marginBottom: 10,
                      }}
                    >
                      <input
                        key={month + rev + cat.id}
                        type="number"
                        inputMode="decimal"
                        defaultValue={(pl / 100).toFixed(0)}
                        aria-label={"Plan for " + cat.name}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            setPlanned(cat.id, e.target.value);
                            setEditing(null);
                          }
                        }}
                        id={"plan-" + cat.id}
                      />
                      <button
                        className="btn primary"
                        onClick={() => {
                          const el = document.getElementById("plan-" + cat.id);
                          setPlanned(cat.id, el.value);
                          setEditing(null);
                        }}
                      >
                        Set plan
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </section>
        );
      })}
    </div>
  );
}
