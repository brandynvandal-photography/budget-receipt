function Funds({ sinkingFunds, catById, adjustFund }) {
  const [amounts, setAmounts] = useState({});
  return (
    <div>
      <h2 className="screen-title">Rainy-day funds</h2>
      <p className="screen-sub">
        Big bills you can see coming. Save a little monthly so the repair bill lands on a full fund, not your
        cushion.
      </p>
      {sinkingFunds.map((f) => {
        const st = C.fundStatus(f, TODAY);
        const cat = catById[f.categoryId];
        const pct = f.targetBalance > 0 ? f.balance / f.targetBalance : 0;
        const funded = st.remaining === 0;
        return (
          <section key={f.id} className="card">
            <div className="row-line">
              <span className="row-name">
                <span className="ic">{cat ? cat.icon : "\u25CD"}</span>
                {f.name}
              </span>
              <span className="row-amt">
                {fmt0(f.balance)}{" "}
                <small>
                  {"of "}
                  {fmt0(f.targetBalance)}
                </small>
              </span>
            </div>
            <div className={"meter" + (st.onTrack ? "" : " warn-track")}>
              <i
                style={{
                  width: Math.min(100, pct * 100) + "%",
                }}
              />
            </div>
            <div className="row-meta">
              <span>{money(st.setAside)}/mo planned</span>
              {funded ? (
                <span className="tag ok">✓ full</span>
              ) : !st.onTrack ? (
                <span className="tag close">
                  {"\u23F3 behind \u2014 add "}
                  {money(st.catchUp)}/mo
                </span>
              ) : st.monthsUntilFunded !== Infinity ? (
                <span>
                  full in ~{st.monthsUntilFunded}
                  {" mo"}
                </span>
              ) : null}
            </div>
            <div className="fund-actions">
              <input
                type="number"
                inputMode="decimal"
                placeholder="Amount $"
                value={amounts[f.id] || ""}
                onChange={(e) =>
                  setAmounts({
                    ...amounts,
                    [f.id]: e.target.value,
                  })
                }
              />
              <button
                className="btn primary"
                onClick={() => {
                  adjustFund(f.id, amounts[f.id], 1);
                  setAmounts({
                    ...amounts,
                    [f.id]: "",
                  });
                }}
              >
                Add
              </button>
              <button
                className="btn quiet"
                onClick={() => {
                  adjustFund(f.id, amounts[f.id], -1);
                  setAmounts({
                    ...amounts,
                    [f.id]: "",
                  });
                }}
              >
                Take out
              </button>
            </div>
          </section>
        );
      })}
      <div className="footnote">Moving money here isn't spending — it never touches your monthly budget.</div>
    </div>
  );
}
