// Short dates for sentences: "Nov 7" has no comma to trip over.
const shortDay = (iso) => monthShort(C.monthOf(iso)) + " " + +iso.slice(8, 10);
const weekday = (iso, long) =>
  new Date(iso + "T12:00").toLocaleDateString(CURRENT_LANG === "en" ? "en-US" : CURRENT_LANG, { weekday: long ? "long" : "short" });
const plural = (n, one) => n + " " + one + (n === 1 ? "" : "s");
// "payday" or "the end of November": where the current horizon stops.
const horizonEnd = (n) => (n.horizon === "pay" ? "payday" : "the end of " + monthLabel(n.month));
// "basics like groceries and transportation": the two biggest are enough.
const basicsLike = (n) => ["basics"].concat(n.basicsParts.slice(0, 2).map((c) => c.name.toLowerCase()).join(" and ") || []).join(" like ");
// How often this much money lasted, in words. `it` opens the sentence.
function lastedLine(n, odds, it) {
  const to = n.horizon === "pay" ? "to payday" : "to the end of the month";
  const times = Math.floor(odds * 10 + 1e-9);
  return times === 10
    ? it + " has always lasted " + to + "."
    : times === 0
      ? it + " almost never lasts " + to + " for you."
      : it + " lasted " + to + (times < 8 ? " only " : " ") + plural(times, "time") + " out of 10.";
}
function openSettings(setTab, page) {
  try {
    localStorage.setItem("stash.open", page);
  } catch (e) {}
  setTab("settings");
}

/* ---- The answer: one verdict and the sentence that explains it. Every number
   in it comes from the same basis as Home (BudgetInsights.now). ---- */
// Two taps at most: need or want, then what kind. The kind sets how much slack
// the engine gives and which category "I bought it" logs to.
const ASK_KINDS = {
  need: ["food", "gas", "bills", "emergency"],
  want: ["general", "fun"],
};
const BUCKETS = {
  food: { cat: "gro", kind: "need", icon: "cart", what: "for food" },
  gas: { cat: "trans", kind: "need", icon: "car", what: "for gas" },
  bills: { cat: "bills", kind: "bill", icon: "bill", what: "for bills" },
  emergency: { cat: "gen", kind: "need", icon: "heart", what: "for an emergency" },
  general: { cat: "gen", kind: "spend", icon: "bag", what: "" },
  fun: { cat: "dine", kind: "spend", icon: "star", what: "for fun" },
};
// With enough history the answer replays past stretches (BudgetInsights.decide).
function answerFromPast(n, cents, bucket, settings, totalCushion) {
  const kind = bucket === "emergency" ? bucket : ASK_KINDS.need.indexOf(bucket) !== -1 ? "need" : "want";
  const key = bucket === "food" || bucket === "gas" ? BUCKETS[bucket].cat : null;
  const v = I.decide(n, cents, kind, key),
    red = v.verdict === "RED";
  const tail = "until " + (n.horizon === "pay" ? "payday" : "month end");
  const no = red ? "v_stash" : "v_need";
  const [head, why] = {
    bank: [
      "v_stash",
      n.floor > 0 && n.bank >= cents
        ? "This would drop your bank to " + moneyTight(n.bank - cents) + " and below your " + whole(n.floor) + " floor."
        : n.bank > 0
          ? "That is more than the " + whole(n.bank) + " in your bank."
          : "Your bank has nothing left to spend.",
    ],
    cushion: ["v_stash", "Even your safety net of " + whole(totalCushion) + " can't cover this."],
    net: ["v_safetynet", "Emergencies are what it's for and you'd have " + whole(v.netAfter || 0) + " of cover left."],
    already: [no, n.pot < 0 ? "You are already " + wholeUp(-n.pot) + " short " + (n.held > 0 ? "of your bills." : tail + ".") : "Even without this your money may not last " + tail + "."],
    bills: [no, "This leaves you " + wholeUp(-v.left) + " short " + (n.held > 0 ? "of the " + whole(n.held) + " held for bills." : tail + ".")],
    basics: ["v_stash", "This takes " + wholeUp(-v.after) + " out of your money for " + basicsLike(n) + "."],
    odds: [red ? "v_stash" : kind === "want" ? "v_pinch" : "v_need", kind === "want" ? lastedLine(n, v.odds, "What's left") : "This leaves " + whole(v.left) + " for everything else " + tail + "."],
    dent: ["v_pinch", "It fits but drops your safety net below your " + settings.targetRunway + "-month goal."],
    slow: ["v_pinch", "It fits but eats into the " + whole(n.slow) + " to keep for a slow month."],
    heads: ["v_spend", "You need it but go easy because " + lastedLine(n, v.odds, "what's left").replace("lasted", "has lasted")],
    ok: ["v_spend", v.after < 0 ? "Emergencies come first and you still have " + whole(v.left) + " " + tail + "." : lastedLine(n, v.odds, "What's left")],
  }[v.reason];
  return { verdict: v.verdict, head: tr(head), why, after: v.after, heads: v.reason === "heads", fine: I.mostYes(n, kind, key), stash: cents <= n.safe ? cents : n.safe };
}
function answerFor(n, cents, bucket, settings, savedTotal, totalCushion) {
  if (n.replay) return answerFromPast(n, cents, bucket, settings, totalCushion);
  const e = n.engine,
    leniency = C.bucketLeniency(bucket);
  const v = C.simpleVerdict(cents, e.left, e.projected, e.perDay, leniency, e.ctx);
  // The engine gives essentials some slack. When Home already says the money
  // runs out a yes would contradict it, so it becomes "you need it" instead.
  const short = n.end < 0 && v.verdict !== "RED" && v.tier !== "hard" && v.reason !== "net";
  if (short) {
    v.verdict = "AMBER";
    v.tier = "hard";
    v.reason = "trend";
  }
  const after = n.free - cents;
  const pay = n.horizon === "pay";
  const tail = pay ? "until payday" : "this month";
  const atEnd = pay ? "be " : "end " + monthLabel(n.month) + " ";
  const atPayday = pay ? " at payday" : "";
  const perAfter = Math.max(0, Math.floor(after / n.days));
  const leftOrShort = (c) => (c < 0 ? wholeUp(-c) + " short" : "with " + whole(c) + " left");
  const perDay = n.pace != null ? fmt0(n.pace) + " a day" : "";
  const [head, why] = {
    bank: [
      "v_stash",
      n.floor > 0
        ? "This would drop your bank to " + moneyTight(v.bankAfter || 0) + " and below your " + whole(n.floor) + " floor."
        : v.bank > 0
          ? "That is more than the " + whole(v.bank) + " in your bank."
          : "Your bank has nothing left to spend.",
    ],
    cushion: ["v_stash", "Even your safety net of " + whole(totalCushion) + " can't cover this."],
    net: ["v_safetynet", "Emergencies are what it's for and you'd have " + whole(v.netAfter || 0) + " of cover left."],
    dent: ["v_pinch", "It fits but drops your safety net below your " + settings.targetRunway + "-month goal."],
    squeeze: ["v_pinch", "It fits but cuts your daily budget from " + whole(n.perDay) + " to " + whole(perAfter) + " " + tail + "."],
    left: [
      "v_stash",
      "This leaves you " + wholeUp(-after) + " short " + tail + (n.held > 0 ? " after the " + whole(n.held) + " held for bills." : "."),
    ],
    pace: ["v_stash", "At your usual " + perDay + " you'd " + atEnd + leftOrShort(v.projAfter) + atPayday + "."],
    mostleft: ["v_pinch", "It's most of what's free and leaves only " + whole(after) + " " + tail + "."],
    trend: [
      v.verdict === "RED" ? "v_stash" : "v_need",
      "Even without this you'd " + atEnd + leftOrShort(n.end) + atPayday + (perDay ? " at about " + perDay : "") + ".",
    ],
    bigday: [
      "v_pinch",
      "That uses " + plural(n.perDay ? Math.round(cents / n.perDay) : 0, "day") + " of budget in one go at " + whole(n.perDay) + " a day.",
    ],
    want: [
      "v_pinch",
      n.free > 0
        ? "That's a big bite for a want at " + Math.round((cents / n.free) * 100) + "% of what's free " + tail + "."
        : "That's a want and more than you have free " + tail + ".",
    ],
    float: [
      v.verdict === "RED" ? "v_stash" : "v_need",
      "That would leave " + moneyTight(v.bankAfter || 0) + " in the bank and next month's bills need more.",
    ],
    reserved: [
      v.verdict === "RED" ? "v_stash" : "v_need",
      "This leaves you " + wholeUp(-after) + " short of the " + whole(n.held) + " held for bills.",
    ],
    ok: [
      "v_spend",
      after < 0
        ? "Emergencies come first even though this takes " + wholeUp(-after) + " held for bills."
        : "You keep " + whole(after) + " " + tail + " or " + whole(perAfter) + " a day.",
    ],
  }[v.reason];
  let text = why;
  // Say plainly why the answer is firmer than the month's math.
  if (v.stance === "survival") {
    if (v.tier === "hard" && v.verdict === "AMBER") text = text.replace(/\.$/, "") + " and your safety net is thin.";
    else if (v.tier === "soft") text = text.replace(/\.$/, "") + " and money is tight right now.";
  }
  const fine = n.end < 0 ? 0 : C.maxGreen(e.left, e.projected, e.perDay, leniency, e.ctx, Math.max(cents, e.left, 0));
  // What could be stashed instead: never more than is really spare.
  const room = Math.max(0, n.pace == null ? n.free * 0.25 : n.end);
  const stash = cents <= room ? cents : Math.floor(room / 500) * 500;
  return { verdict: v.verdict, head: tr(head), why: text, after, fine, stash };
}

function AskSheet({ now, settings, categories, catById, src, savedTotal, totalCushion, addTxn, stashIt, say, setTab, close }) {
  const [amt, setAmt] = useState("");
  const [bucket, setBucket] = useState("general");
  const [answer, setAnswer] = useState(null);
  const cents = C.parseDollars((amt || "0").replace(/\.$/, "")) || 0;
  const side = ASK_KINDS.need.indexOf(bucket) !== -1 ? "need" : "want";
  const press = (k) => {
    buzz(5);
    setAmt((a) => {
      if (k === "del") return a.slice(0, -1);
      if (k === "." && a.indexOf(".") !== -1) return a;
      const next = cleanMoneyInput((a === "0" ? "" : a) + (k === "." && !a ? "0." : k));
      return next.replace(".", "").length > 7 ? a : next;
    });
  };
  const ask = () => {
    if (!(cents > 0)) return;
    const a = answerFor(now, cents, bucket, settings, savedTotal, totalCushion);
    buzz(a.verdict === "RED" ? [10, 40, 10] : a.verdict === "AMBER" ? 14 : 8);
    setAnswer(a);
  };
  // a keyboard types straight into the amount
  const live = useRef({});
  live.current = { press, ask, answer };
  useEffect(() => {
    const onKey = (e) => {
      const l = live.current;
      if (l.answer || e.metaKey || e.ctrlKey || e.altKey) return;
      if (/^[0-9.]$/.test(e.key)) l.press(e.key);
      else if (e.key === "Backspace") l.press("del");
      else if (e.key === "Enter" && !(e.target.closest && e.target.closest("button:not(.pad button)"))) l.ask();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const bought = () => {
    const b = BUCKETS[bucket];
    addTxn({
      date: TODAY,
      merchant: "Asked · " + C.SPEND_BUCKETS.find((x) => x.id === bucket).label,
      amount: (cents / 100).toFixed(2),
      categoryId: catById[b.cat] ? b.cat : "gen",
    });
    buzz(8);
    say("Logged " + moneyTight(cents) + ".");
    close();
  };
  let body;
  if (now.empty)
    body = (
      <div>
        <h3>Stash or spend?</h3>
        <p className="dim">Connect a bank or add your income first so the answer is real.</p>
        <button
          className="act wide"
          style={{ marginTop: 20 }}
          onClick={() => {
            close();
            openSettings(setTab, "banks");
          }}
        >
          Connect a bank
        </button>
      </div>
    );
  else if (answer) {
    const a = answer,
      red = a.verdict === "RED",
      green = a.verdict === "GREEN";
    const b = BUCKETS[bucket],
      capKey = I.cap(settings, b.cat, TODAY) != null ? b.cat : I.cap(settings, "_all", TODAY) != null ? "_all" : null;
    const cap = capKey && I.cap(settings, capKey, TODAY);
    const overCap = cap != null && b.kind !== "bill" && I.spentToday(src, now, capKey) + cents > cap;
    const change = (
      <button className="act soft" onClick={() => setAnswer(null)}>
        Change it
      </button>
    );
    const stash = (cls) =>
      a.stash > 0 ? (
        <button
          className={cls}
          onClick={() => {
            stashIt(a.stash);
            close();
          }}
        >
          Stash {moneyTight(a.stash)}
        </button>
      ) : (
        <button className={cls} onClick={close}>
          Not today
        </button>
      );
    const buy = (cls) => (
      <button className={cls} onClick={bought}>
        I bought it
      </button>
    );
    body = (
      <div>
        <div className="ans" role="status">
          <div className={"play " + (green ? "go-spend" : red ? "go-stash" : "go-hold")} aria-hidden="true">
            <svg className="coinb" viewBox="0 0 84 84">
              <circle cx="42" cy="42" r="42" fill="rgb(var(--coin))" />
              <rect x="36" y="15" width="12" height="32" rx="6" fill="#5b3d12" />
            </svg>
            <svg className="pk" width="132" height="106" viewBox="4 21 56 41">
              <path d={POCKET} fill="var(--accent)" fillOpacity={0.78} />
            </svg>
          </div>
          <h3>{a.head}</h3>
          <p>{a.why}</p>
        </div>
        <Split
          parts={[
            ...(a.after > 0 ? [["Left", a.after, "stash"]] : now.free > 0 ? [["Free", now.free, "stash"]] : []),
            ["This", cents, "spend"],
          ]}
        />
        <p className="fine">
          {overCap
            ? "This goes over your " + fmt0(cap) + " a day cap" + (capKey === "_all" ? "." : " for " + catById[capKey].name + ".")
            : a.heads && a.fine >= 100
              ? whole(a.fine) + " or less would be safer."
              : green && a.fine > cents
              ? "You could go up to " + whole(a.fine) + " " + (b.what ? b.what + " " : "") + "and still be fine."
              : a.fine >= 100
                ? whole(a.fine) + " or less gets a yes" + (b.what ? " " + b.what : "") + "."
                : now.horizon === "pay" && now.payAmount > 0
                  ? "Payday brings " + fmt0(now.payAmount) + " in " + plural(now.days, "day") + "."
                  : "Nothing extra fits right now."}
        </p>
        {!red && !green ? (
          <div>
            <div className="two">
              {buy("act soft")}
              {stash("act")}
            </div>
            <button className="linklike ask-again" onClick={() => setAnswer(null)}>
              Change it
            </button>
          </div>
        ) : (
          <div>
            <div className="two">
              {change}
              {green ? buy("act") : stash("act")}
            </div>
            {red && (
              <button className="linklike ask-again" onClick={bought}>
                I bought it anyway
              </button>
            )}
          </div>
        )}
      </div>
    );
  } else
    body = (
      <div>
        <div className="ask-head">
          <h3>Stash or spend?</h3>
          <button className="x" onClick={close} aria-label="Close">
            <Icon d="x" size={20} />
          </button>
        </div>
        <div className="stage" aria-live="polite" aria-label={"$" + (amt || "0")}>
          <span className={"amt" + (cents ? "" : " zero")} style={{ fontSize: Math.min(78, 300 / ((amt.length || 1) * 0.6 + 0.6)) + "px" }}>
            {"$" + (amt || "0")}
          </span>
        </div>
        <div className="seg wide" role="group" aria-label="Is it a need or a want?">
          {[
            ["need", "I need it"],
            ["want", "I want it"],
          ].map(([k, l]) => (
            <button key={k} type="button" aria-pressed={side === k} onClick={() => setBucket(ASK_KINDS[k][0])}>
              {l}
            </button>
          ))}
        </div>
        <div className="buckets" role="group" aria-label="What is it for?">
          {ASK_KINDS[side].map((id) => (
            <button
              key={id}
              type="button"
              className={"bucket k-" + BUCKETS[id].kind + (bucket === id ? " on" : "")}
              aria-pressed={bucket === id}
              onClick={() => {
                buzz(6);
                setBucket(id);
              }}
            >
              <Icon d={BUCKETS[id].icon} size={18} />
              {C.SPEND_BUCKETS.find((x) => x.id === id).label}
            </button>
          ))}
        </div>
        <div className="pad">
          {["1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "0", "del"].map((k) => (
            <button
              key={k}
              type="button"
              aria-label={k === "del" ? "Delete" : k === "." ? "Point" : k}
              onClick={() => press(k)}
              style={k === "del" ? { display: "grid", placeItems: "center" } : void 0}
            >
              {k === "del" ? <Icon d="back" size={24} /> : k}
            </button>
          ))}
        </div>
        <button className="act wide" onClick={ask} disabled={!(cents > 0)}>
          Ask
        </button>
      </div>
    );
  return (
    <div>
      <div className="sheet-bg" onClick={close} />
      <DragSheetShell close={close}>
        <div key={answer ? "a" : "q"} className="swap">
          {body}
        </div>
      </DragSheetShell>
    </div>
  );
}

/* ---- Home ---- */
function Kpi({ kind, icon, label, value, on, onClick }) {
  return (
    <span>
      <button type="button" className={"kpi k-" + kind} aria-pressed={on} onClick={onClick}>
        <IconChip kind={kind} icon={icon} />
        <span>
          <span className="kl">{label}</span>
          <strong>{value}</strong>
        </span>
      </button>
    </span>
  );
}
// How far the money reaches, a day per bead.
function Beads({ n }) {
  const lasts = Math.min(n.lasts, n.days);
  if (n.days > 14)
    return (
      <div className="meter" style={{ margin: "18px 0 8px", height: 14 }}>
        <i style={{ width: (lasts / n.days) * 100 + "%" }} />
      </div>
    );
  const tight = n.days > 8;
  return (
    <div className="beads" role="img" aria-label={"Covers " + Math.floor(lasts) + " of " + plural(n.days, "day")}>
      {Array.from({ length: n.days + 1 }, (_, i) => {
        const iso = I.addDays(TODAY, i),
          last = i === n.days;
        const bill = n.due.some((d) => d.date === iso);
        return (
          <span key={i}>
            <b className={last ? "pay" : void 0} style={{ animationDelay: i * 0.04 + "s" }}>
              {!last && <u style={{ width: Math.max(0, Math.min(1, lasts - i)) * 100 + "%" }} />}
              {last ? <Icon d="down" size={15} /> : bill ? <Icon d="bill" size={14} /> : null}
            </b>
            {i === 0 ? "Now" : last || !tight ? weekday(iso) : "\u00a0"}
          </span>
        );
      })}
    </div>
  );
}
const showComing = () => {
  const el = document.getElementById("cu-h");
  if (el) el.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
};
function SimpleHome(p) {
  const { now: n, src, settings, savedTotal, savedReady, invested, placeAsk, burn, setSetting, setTab, catById, stashIt, openAsk, find, openRepeats } = p;
  const act = useRepeatActions(p);
  const placeAct = usePlaceActions(p);
  const tip = useMemo(() => (n.empty ? null : I.tips(src, n)[0]), [src, n]);
  const plan = useMemo(() => (n.empty ? null : I.plan(src, n)), [src, n]);
  const planAct = usePlanActions(p);
  const planDue = I.planDue(settings, n),
    planKind = nextPlan(plan, settings);
  const payAct = usePayActions(p),
    payAsk = PD.ask(p.data.settings, p.found),
    payChange = PD.changed(p.data.settings, p.found);
  const netDone = plan && !(settings.savingsGoal > 0) && plan.met > (settings.netStep || 0);
  const watch = useWatchActions(p);
  const refunds = useMemo(() => W.refunds(src), [src]);
  const low = useMemo(() => (n.empty ? null : W.low(src, n)), [src, n]);
  const laterAct = useLaterActions(p);
  const quit = useMemo(() => CR.quit(src, settings.noCredit, lastRead(settings)), [src, settings]);
  const cardPay = quit && !low ? CR.canPay(src, n) : null;
  const seeCards = () => find(onCardQuery(n.cards), n.period);
  const [pick, setPick] = useState("free");
  const goSet = (page) => openSettings(setTab, page);
  // The list below has a "Not due" button on each expected charge.
  const checkBills = () => (n.due.length ? showComing() : goSet("bills"));
  const end = horizonEnd(n);
  const until = n.horizon === "pay" ? n.payEnd : n.period.end;
  const setCap = (key, cents) => {
    const caps = { ...(settings.caps || {}) };
    if (cents) caps[key] = { cents, until };
    else delete caps[key];
    setSetting("caps", caps);
    buzz(8);
  };
  const capLine = (key, cap) => fmt0(cap) + " a day is your cap and today is at " + fmt0(I.spentToday(src, n, key)) + ".";
  const stashBtn = (cents, label) =>
    cents >= 100 ? (
      <button className="act" onClick={() => stashIt(cents)}>
        {label || "Stash " + fmt0(cents)}
      </button>
    ) : null;

  const views = {};
  const list = [];
  if (!n.empty) {
    // free: the arithmetic behind the big number
    const basicsPart = n.basics > 0 ? [["Basics", n.basics, "need"]] : [];
    views.free = (
      <div>
        <h2>
          {n.free < 0
            ? "You are " + wholeUp(-n.free) + " short of your bills" + (n.floor > 0 && n.horizon !== "month" ? " and floor" : "")
            : n.basicsShort > 0
              ? "You have " + whole(n.pot) + " for basics until " + end
              : !n.replay
                ? whole(n.perDay) + " a day gets you to " + end
                : n.perDay >= 100
                  ? whole(n.perDay) + " a day for extras until " + end
                  : "Nothing extra is free until " + end}
        </h2>
        <Split
          parts={
            n.horizon === "month"
              ? [["Came in", n.monthIn, "stash"], ["Went out", n.monthOut, "spend"], ...(n.held > 0 ? [["Bills", n.held, "bill"]] : []), ...basicsPart]
              : [
                  ["Bank", Math.max(0, n.bank), "stash"],
                  ...(n.held > 0 ? [["Bills", n.held, "bill"]] : []),
                  ...basicsPart,
                  ...(n.onCards > 0 ? [["On cards", n.onCards, "spend"]] : []),
                  ...(n.floor > 0 ? [["Floor", n.floor, "floor"]] : []),
                ]
          }
        />
        {Object.keys(settings.caps || {}).map((key) => {
          const cap = I.cap(settings, key, TODAY);
          return cap == null || (key !== "_all" && !catById[key]) ? null : (
            <p key={key}>
              {(key === "_all" ? "Your cap" : catById[key].name + " cap") + " is " + fmt0(cap) + " a day."}{" "}
              <button className="linklike" onClick={() => setCap(key, 0)}>
                Remove
              </button>
            </p>
          );
        })}
        {n.basicsShort > 0 && <p>Your usual basics cost about {wholeUp(n.basics + n.basicsShort)}.</p>}
        {n.slow > 0 && n.free >= 100 && <p>Try to keep {whole(Math.min(n.slow, n.free))} back in case your next stretch is slow.</p>}
        {n.free < 0 ? (
          <button className="act soft" onClick={checkBills}>
            Check your bills
          </button>
        ) : (
          n.bank == null &&
          !(settings.bankLinks || []).length && (
            <button className="act soft" onClick={() => goSet("banks")}>
              Connect a bank
            </button>
          )
        )}
      </div>
    );
    // lasts: does it reach payday?
    if (n.pace > 0) {
      const holding = I.cap(settings, "_all", TODAY);
      const out = n.runsOut && (I.dayDiff(TODAY, n.runsOut) < 7 ? weekday(n.runsOut, true) : shortDay(n.runsOut));
      const today = n.runsOut === TODAY;
      const hold = n.replay ? n.holdDay : n.perDay; // a cap counts basics too
      list.push(["lasts", n.makesIt ? "stash" : "spend", "down", "Lasts to", n.makesIt ? (n.horizon === "pay" ? "Payday" : "Month end") : today ? "Today" : I.dayDiff(TODAY, n.runsOut) < 7 ? weekday(n.runsOut) : shortDay(n.runsOut)]);
      views.lasts = (
        <div>
          <h2>{n.makesIt ? (n.odds < 0.8 && n.replay ? "You will likely make it to " : "You make it to ") + end : today ? "Nothing is free right now" : "Money " + (n.replay ? "may run" : "runs") + " out " + (I.dayDiff(TODAY, n.runsOut) < 7 ? out : "on " + out)}</h2>
          <p className="dim">
            {n.replay
              ? n.pot > 0 && lastedLine(n, n.odds, "This much")
              : "Your usual " + fmt0(n.pace) + " a day " + (n.end < 0 ? "ends " + wholeUp(-n.end) + " short." : "leaves you " + whole(n.end) + ".")}
          </p>
          <Beads n={n} />
          {n.makesIt ? (
            stashBtn(n.safe)
          ) : holding != null ? (
            <div>
              <p>{capLine("_all", holding)}</p>
              <button className="act soft" onClick={() => setCap("_all", 0)}>
                Remove the cap
              </button>
            </div>
          ) : hold >= 100 ? (
            <button className="act" onClick={() => setCap("_all", Math.floor(hold / 100) * 100)}>
              Hold {whole(hold)} a day
            </button>
          ) : (
            <button className="act soft" onClick={checkBills}>
              Check your bills
            </button>
          )}
        </div>
      );
    }
    // what the cards are owed, or what went on them when the bank won't say
    if (n.owed > 0 || n.onCards >= 100) {
      list.push(["owe", "spend", "bill", n.owed != null ? "You owe" : "On cards", wholeUp(n.owed != null ? n.owed : n.onCards)]);
      views.owe = <OweView n={n} q={quit} off={() => goSet("credit")} see={seeCards} />;
    }
    if (quit) {
      list.push(["quit", "stash", "star", "Off credit", plural(quit.days, "day")]);
      views.quit = <QuitView q={quit} pay={watch.isNew("pay:" + n.period.start) ? null : cardPay} see={seeCards} />;
    }
    // the category furthest above its usual, or simply the biggest one
    const up = I.above(src, n);
    const top = up || I.byCategory(src, n.period, I.addDays(TODAY, 1)).find((c) => c.cents > 0 && (c.kind === "need" || c.kind === "spend"));
    if (top) {
      const cap = I.cap(settings, top.key, TODAY);
      const elapsed = I.dayDiff(n.period.start, TODAY) + 1;
      const target = Math.max(100, Math.floor(Math.max(top.usual || 0, top.cents / 2) / elapsed / 100) * 100);
      list.push(["top", top.kind, catIcon(top.key), top.name, up ? "+" + fmt0(up.over) : whole(top.cents)]);
      views.top = (
        <div>
          <h2>{up ? top.name + " went " + fmt0(up.over) + " above your usual" : "Your biggest spend is " + top.name + " at " + whole(top.cents)}</h2>
          {top.usual != null && <Split parts={[["Usual", top.usual, "floor"], ["So far", top.cents, "spend"]]} />}
          {cap != null && <p>{capLine(top.key, cap)}</p>}
          <div className="btn-row" style={{ marginTop: 14 }}>
            {cap != null ? (
              <button className="act soft" style={{ marginTop: 0 }} onClick={() => setCap(top.key, 0)}>
                Remove the cap
              </button>
            ) : (
              I.canTrim(catById[top.key]) && (
                <button className="act" style={{ marginTop: 0 }} onClick={() => setCap(top.key, target)}>
                  Cap it at {fmt0(target)} a day
                </button>
              )
            )}
            <button className="act soft" style={{ marginTop: 0 }} onClick={() => find(top, n.period)}>
              See the purchases
            </button>
          </div>
        </div>
      );
    }
    // small repeat buys
    const rep = I.repeats(src, n);
    if (rep) {
      const two = Math.floor((rep.each * 2) / 100) * 100;
      list.push(["rep", I.kindOf(catById[rep.key]), catIcon(rep.key), rep.name, fmt0(rep.cents) + "/mo"]);
      views.rep = (
        <div>
          <h2>
            {rep.times} stops at {rep.name} added up to {fmt0(rep.cents)}
          </h2>
          <p className="dim">That is about {moneyTight(rep.each)} each over the last 30 days.</p>
          <div className="btn-row">
            {rep.easy && two <= n.safe && stashBtn(two, "Skip two and stash " + fmt0(two))}
            <button className="act soft" onClick={openRepeats}>
              See what repeats
            </button>
          </div>
        </div>
      );
    }
    // what the stash would cover
    const days = I.covers(savedReady, burn);
    if (days != null) {
      const net = Math.floor((src.totalCushion / burn) * 10) / 10;
      const netMonths = net >= 0 ? net + (net === 1 ? " month" : " months") : null;
      const more = Math.min(2500, n.safe);
      const span = days >= 60 ? (days / 30).toFixed(1) + " months" : plural(days, "day");
      list.push(["covers", "bill", "shield", "Stash covers", days >= 60 ? (days / 30).toFixed(1) + " mo" : span]);
      views.covers = (
        <div>
          <h2>{savedReady > 0 ? "Your stash covers " + span : invested > 0 ? "Your stash is all invested" : "Your stash is ready for its first dollars"}</h2>
          <p className="dim">
            {netMonths != null && savedTotal > 0
              ? "Your bank and stash together cover " + netMonths + " of your " + settings.targetRunway + "-month goal."
              : "Even a little each payday adds up."}
            {invested > 0 && " Your " + fmt0(invested) + " in investments is not counted here."}
          </p>
          {more >= 500 ? stashBtn(more, "Stash " + fmt0(more) + (savedTotal > 0 ? " more" : "")) : <p>Nothing extra fits before {end}.</p>}
        </div>
      );
    }
  }
  const shown = views[pick] ? pick : "free";
  const hasBank = (settings.bankLinks || []).length > 0;

  /* first steps: real settings that sharpen every answer, until done or hidden */
  const steps = [];
  if (!hasBank && n.bank == null && !(n.monthIn > 0))
    steps.push(["banks", "bank", "Connect a bank", "Your spending then tracks itself."]);
  if (!n.freelance && !payAsk && !(settings.paycheck || {}).payDate) steps.push(["plan", "down", "Set your payday", "Every answer then paces to your next check."]);
  if (!(settings.commitments || []).length) steps.push(["bills", "bill", "Add your bills", "Rent and other must-pays get held back first."]);
  if (!(settings.lock && settings.lock.enabled)) steps.push(["privacy", "lock", "Turn on a PIN", "Your balances stay private."]);

  /* coming up: what is being held back, in date order */
  const coming = n.due.map((d) => ({ key: d.id + d.date, date: d.date, name: d.name, cents: d.cents, loop: d.sub, due: d.skip ? d : null, sub: d.later ? relDate(d.date) + " · " + (d.cents < d.of ? "part of " + fmt0(d.of) : "set aside early") : d.late ? "Any day now" : "" }));
  if (n.nextPay) coming.push({ key: "pay", date: n.nextPay, name: "Payday", cents: n.payAmount || null, pay: true, sub: n.advance ? relDate(n.nextPay) + " · after your " + n.advance.name + " advance" : "" });
  coming.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  // No date is promised for a refund so it waits at the end and counts for nothing.
  refunds.forEach((r) => !r.got && coming.push({ key: "rf" + r.id, name: r.name + " refund", cents: r.cents, pay: true, back: true, sub: r.days > 0 ? "Waiting " + plural(r.days, "day") : "Watching for it" }));

  const recent = []
    .concat(
      src.txns.filter((t) => !String(t.id || "").startsWith("rec") && !t.isTransfer).map((t) => ({ t, inc: false })),
      src.income.filter((e) => !String(e.id || "").startsWith("rec") && !e.isTransfer).map((e) => ({ t: e, inc: true })),
    )
    .sort((a, b) => (a.t.date < b.t.date ? 1 : a.t.date > b.t.date ? -1 : (b.t._m || 0) - (a.t._m || 0)))
    .slice(0, 3);
  const share = n.horizon === "month" ? (n.monthIn > 0 ? n.free / n.monthIn : 0) : n.bank > 0 ? n.free / n.bank : 0;

  // One card at a time. What could cost money soonest goes first.
  const card = () => {
    if (low && n.free >= 0 && watch.isNew(low.id)) return <LowCard key={low.id} low={low} act={watch} see={coming.length ? showComing : null} />;
    if (payAsk) return <PayAsk key={payAsk.key} m={payAsk} act={payAct} />;
    if (n.advance && watch.isNew("adv:" + n.advance.name + n.advance.date)) return <AdvanceCard key={n.advance.date} a={n.advance} left={n.payAmount} act={watch} />;
    const maybeCard = CR.ask(settings.bankLinks, p.sfMap, settings.notCard)[0];
    if (maybeCard) return <CardAsk key={maybeCard} name={maybeCard} setRole={p.setRole} say={p.say} no={() => setSetting("notCard", { ...settings.notCard, [maybeCard]: 1 })} />;
    if (!settings.cardsSeen && src.txns.some((t) => t.onCard && !t.isTransfer)) return <CardsNew names={n.cards.map((c) => c.name)} done={() => setSetting("cardsSeen", 1)} />;
    if (quit && quit.fresh.length)
      return (
        <CardUsed
          key={quit.fresh[0].id}
          {...{ n }}
          q={quit}
          see={seeCards}
          done={() => setSetting("noCredit", { ...settings.noCredit, seen: Object.fromEntries(src.txns.filter((t) => t.card && t.date >= I.addDays(TODAY, -21)).map((t) => [t.id, 1])) })}
        />
      );
    if (n.basics > 0 && !settings.basicsSeen)
      return (
        <section className="g tip swap" aria-label="How free to spend works">
          <IconChip kind="need" icon="cart" />
          <div>
            <h2>Your basics come out first now</h2>
            <p className="dim">
              We set aside {whole(n.basics)} for {basicsLike(n)} until {end}.
            </p>
          </div>
          <div className="btn-row">
            <button className="act" onClick={() => setSetting("basicsSeen", 1)}>
              Got it
            </button>
          </div>
        </section>
      );
    if (SL.doubt((settings.laterAnchor || {}).names, (settings.later || {}).accts).length) return <LaterDoubt p={p} />;
    if (settings.laterAnchor && settings.laterAnchor.cents > 0 && !(settings.later || {}).seen) return <LaterMoved cents={settings.laterAnchor.cents} act={laterAct} />;
    const check = n.horizon === "pay" && n.free >= 0 && PD.landed({ today: TODAY, income: p.data.income, settings, found: p.found });
    if (check && watch.isNew("paid:" + check.date)) {
      const want = planDue ? planDue.cents : settings.savePlan || settings.monthlySavings > 0 ? 0 : ((plan && plan.save) || {}).each || 0;
      const stash = Math.min(want, n.safe) >= 500 ? Math.min(want, n.safe) : 0;
      return <PaydayCard key={check.date} act={watch} {...{ check, n, stash, planAct, stashIt, settings }} />;
    }
    if (payChange) return <PayChanged change={payChange} act={payAct} />;
    const refund = refunds.find((r) => r.got) || refunds.find((r) => r.ask);
    if (refund) return <RefundCard key={refund.id} r={refund} act={watch} />;
    const late = n.empty ? null : W.late(n);
    if (late && watch.isNew("late:" + late.skip)) return <LateBill key={late.skip} d={late} act={watch} notDue={act.notDue} />;
    const high = n.empty ? null : W.high(src, n);
    if (high && watch.isNew(high.id)) return <HighBill key={high.id} b={high} act={watch} find={find} />;
    if (netDone) return <NetReached plan={plan} setSetting={setSetting} />;
    if (placeAsk) return <PlaceCard key={placeAsk.key} ask={placeAsk} act={placeAct} start={settings.savingsAnchor || settings.savedNow ? 0 : settings.savedStart || 0} />;
    if (planDue) return <PlanDue due={planDue} plan={plan} act={planAct} />;
    if (quit && quit.mark && watch.isNew(quit.id)) return <QuitMark key={quit.id} q={quit} done={() => watch.seen(quit.id)} />;
    if (cardPay && watch.isNew("pay:" + n.period.start)) return <PayCard key={n.period.start} pay={cardPay} done={() => watch.seen("pay:" + n.period.start)} />;
    const recap = W.recap(src, n);
    if (recap && watch.isNew(recap.id)) return <RecapCard key={recap.id} r={recap} act={watch} safe={n.safe} stashIt={stashIt} openMap={() => setTab("trends")} />;
    if (planKind) return <PlanTip key={planKind} kind={planKind} {...{ plan, n }} act={planAct} />;
    const later = laterView(settings, src),
      match = later.match || {};
    // Only when the extra fits: a match is no help to someone short on rent.
    if (match.state === "gap" && match.adds >= 100 && !low && n.safe >= match.cost && !(settings.tipsOff || {})["match:" + match.upTo])
      return <MatchTip v={later} act={laterAct} hide={() => setSetting("tipsOff", { ...(settings.tipsOff || {}), ["match:" + match.upTo]: "9999" })} />;
    return tip && <TipCard key={tip.type + tip.id} {...{ tip, act, stashIt, openRepeats }} safe={n.safe} />;
  };

  return (
    <div>
      {n.empty ? (
        <section className="hero">
          <Wave level={0.16} />
          <div className="t">
            <h1 className="screen-title" style={{ margin: "0 0 8px" }}>
              Let's find your number
            </h1>
            <span className="hero-note">Connect a bank or add cash to see what's free to spend.</span>
            {!hasBank && (
              <button className="act" onClick={() => goSet("banks")}>
                Connect a bank
              </button>
            )}
          </div>
        </section>
      ) : (
        <button type="button" className="hero" onClick={() => setPick("free")} aria-label={n.free < 0 ? "Short by " + wholeUp(-n.free) : "Free to spend " + whole(n.free) + " until " + end}>
          <Wave level={Math.max(0.03, share)} />
          <span className="t">
            {n.free < 0 ? "Short by" : "Free to spend"}
            {n.free < 0 ? <span className="big neg">{wholeUp(-n.free)}</span> : <BigMoney cents={n.free} />}
            <span className="hero-note">
              {(n.basicsShort > 0 ? whole(n.pot) + " for basics " : "") + (n.horizon === "pay" ? "until " + (n.days < 7 ? weekday(n.payEnd, true) : shortDay(n.payEnd)) : "until " + end)}
            </span>
          </span>
        </button>
      )}
      {list.length > 0 && (
        <div className={"kpis" + (list.length % 2 ? " odd" : "")} role="group" aria-label="Your numbers">
          {list.map(([id, kind, icon, label, value]) => (
            <Kpi key={id} {...{ kind, icon, label, value }} on={shown === id} onClick={() => setPick(shown === id ? "free" : id)} />
          ))}
        </div>
      )}
      <button type="button" className="ask" onClick={openAsk} style={list.length ? void 0 : { marginTop: 18 }}>
        <PocketMark size={36} fill="var(--on-accent)" />
        Stash or spend?
        <i>$0</i>
      </button>
      {!n.empty && (
        <section key={shown} className="g det swap" aria-live="polite">
          {views[shown]}
        </section>
      )}
      {card()}
      <div>
        {!settings.checklistHidden && steps.length > 0 && (
          <section aria-labelledby="ck-h">
            <div className="head">
              <h2 id="ck-h">Next steps</h2>
              <button className="linklike" onClick={() => setSetting("checklistHidden", true)}>
                Hide
              </button>
            </div>
            <div className="g list">
              {steps.map(([page, icon, t, s]) => (
                <button key={page} className="row" onClick={() => goSet(page)}>
                  <IconChip kind="floor" icon={icon} />
                  <span>
                    <span className="row-t">{t}</span>
                    <br />
                    <span className="row-s">{s}</span>
                  </span>
                  <span className="navrow-chev" aria-hidden="true">
                    ›
                  </span>
                </button>
              ))}
            </div>
          </section>
        )}
        {coming.length > 0 && (
          <section aria-labelledby="cu-h">
            <div className="head">
              <h2 id="cu-h">Coming up</h2>
              <button className="linklike" onClick={openRepeats}>
                See repeats
              </button>
            </div>
            <div className="g list">
              {coming.map((u) => (
                <div key={u.key} className="row">
                  <IconChip kind={u.pay ? "stash" : u.loop ? "need" : "bill"} icon={u.back ? "bag" : u.pay ? "down" : u.loop ? "loop" : "bill"} />
                  <span>
                    <div className="row-t">{u.name}</div>
                    <div className="row-s">{u.sub || relDate(u.date)}</div>
                  </span>
                  <span className={"row-a" + (u.pay ? " pos" : "")}>
                    {u.cents == null ? "" : (u.pay ? "+" : "") + money(u.cents)}
                    {u.due && (
                      <button className="notdue" onClick={() => act.notDue(u.due)} aria-label={u.name + " is not due"}>
                        Not due
                      </button>
                    )}
                  </span>
                </div>
              ))}
            </div>
          </section>
        )}
        {recent.length > 0 && (
          <section aria-labelledby="rc-h">
            <div className="head">
              <h2 id="rc-h">Latest</h2>
              <button className="linklike" onClick={() => setTab("activity")}>
                See all
              </button>
            </div>
            <div className="g list">
              {recent.map(({ t, inc }) => {
                const cat = catById[t.categoryId],
                  tucked = !inc && I.kindOf(cat) === "stash",
                  up = inc || (tucked ? t.amount > 0 : t.amount < 0);
                return (
                  <div key={(inc ? "i" : "t") + t.id} className="row">
                    {inc ? <IconChip kind="income" icon="down" /> : <CatChip cat={cat} />}
                    <span>
                      <div className="row-t">{inc ? I.cleanName(t.source) || "Deposit" : I.cleanName(t.merchant) || (cat ? cat.name : "Spending")}</div>
                      <div className="row-s">{relDate(t.date) + (tucked ? (up ? " · stashed" : " · taken back out") : "")}</div>
                    </span>
                    <span className={"row-a" + (up ? " pos" : "")}>
                      {(up ? "+" : tucked ? "−" : "") + money(Math.abs(t.amount))}
                    </span>
                  </div>
                );
              })}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
