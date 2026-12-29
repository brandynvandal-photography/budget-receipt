/* ---- Savings places: "is money sent to Fidelity savings?" The rules live in
   BudgetPlaces; what the person said lives in settings.savePlaces ---- */
function usePlaceActions({ settings, setSetting, say }) {
  const old = settings.savePlaces || {};
  const save = (map, msg) => {
    setSetting("savePlaces", map);
    say(msg, () => setSetting("savePlaces", old));
  };
  const set = (k, as, more) =>
    save({ ...old, [k.key]: { as, name: k.name, at: TODAY, ...more } }, as === "later" ? k.name + " counts as money for later now." : k.one ? "That one counts as savings now." : k.name + " counts as savings now.");
  return {
    set,
    // From an entry: a known place or a named label covers all of its entries.
    mark: (r, isInc, as) => {
      const label = (isInc ? r.source : r.merchant) || "";
      const k = PL.keyOf(label, r.id);
      set({ ...k, name: k.name || I.cleanName(label) || "This" }, as || (k.known ? PL.INVEST.id : "emg"));
    },
    move: (key, as) => save({ ...old, [key]: { ...old[key], as } }, (old[key].name || "It") + " goes to the new category now."),
    no: (key, name) =>
      save(/^[lr]:/.test(key) ? without(old, key) : { ...old, [key]: { as: "no", name, at: TODAY } }, (name || "It") + " no longer counts as savings."),
  };
}
// Asked once per place. With a starting amount we also have to know if the
// transfers are part of it or they would be counted twice.
function PlaceCard({ ask: g, act, start }) {
  const [step, setStep] = useState(0);
  const yes = (more) => act.set(g, PL.INVEST.id, more);
  return (
    <section className="g tip swap" key={step} aria-label="Is this savings?">
      <IconChip kind="stash" icon="grow" />
      {step === 0 ? (
        <div>
          <h2>You sent {fmt0(g.cents)} to {g.name}</h2>
          <p className="dim">Is that money you are saving?</p>
        </div>
      ) : (
        <div>
          <h2>Is it already in your {fmt0(start)}?</h2>
          <p className="dim">That is the starting amount you gave us.</p>
        </div>
      )}
      {step === 0 ? (
        <div className="btn-row">
          <button className="act" onClick={() => (start > 0 ? setStep(1) : yes())}>
            Yes it's savings
          </button>
          <button className="act soft" onClick={() => act.set(g, "later")}>
            It's for retirement
          </button>
          <button className="act soft" onClick={() => act.no(g.key, g.name)}>
            No
          </button>
        </div>
      ) : (
        <div className="btn-row">
          <button className="act" onClick={() => yes({ from: I.addDays(g.end, 1) })}>
            Yes it's in there
          </button>
          <button className="act soft" onClick={() => yes()}>
            Add it on top
          </button>
        </div>
      )}
    </section>
  );
}
