// The one money field. Text input with the decimal keypad, a "$" drawn in
// (CSS .money), and the shared typing rule: digits + one point + two
// decimals; commas and stray characters are dropped, so "1,500" works.
// allowNegative lets a leading minus through (refunds / taking savings back).
// Handlers get the usual e.target.value, already cleaned, so it drops into
// any existing onChange/onBlur. Controlled with `value`, else `defaultValue`.
function MoneyInput({ value, defaultValue, onChange, onBlur, allowNegative, className, ...rest }) {
  const controlled = value !== undefined;
  const [inner, setInner] = useState(defaultValue != null ? String(defaultValue) : "");
  const v = controlled ? (value == null ? "" : String(value)) : inner;
  const clean = (raw) => {
    const neg = !!allowNegative && /^\s*[-\u2212]/.test(raw);
    return (neg ? "-" : "") + cleanMoneyInput(raw);
  };
  return (
    <input
      {...rest}
      className={"money" + (className ? " " + className : "")}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      value={v}
      onChange={(e) => {
        const c = clean(e.target.value);
        if (!controlled) setInner(c);
        if (onChange) onChange({ target: { value: c } });
      }}
      onBlur={onBlur ? () => onBlur({ target: { value: v } }) : undefined}
    />
  );
}
// Count-up / tween for money values. Animates 0 -> value once on first paint
// of the session, then previous -> next whenever the value changes (e.g. after
// logging a transaction). Snaps instantly under prefers-reduced-motion.
let INTRO_DONE = false;
function prefersReduced() {
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch (e) {
    return false;
  }
}
function useCountUp(target) {
  const reduced = prefersReduced();
  const start = reduced || INTRO_DONE ? target : 0;
  const [val, setVal] = useState(start);
  const shown = useRef(start);
  const raf = useRef(0);
  useEffect(() => {
    INTRO_DONE = true;
  }, []);
  useEffect(() => {
    if (reduced) {
      shown.current = target;
      setVal(target);
      return;
    }
    // always animate FROM whatever is currently displayed — if the total
    // updates mid-flight (anchors settling at boot) the count continues
    // smoothly to the new total instead of restarting or overshooting
    const from = shown.current,
      to = target;
    if (from === to) {
      setVal(to);
      return;
    }
    const dur = 600,
      t0 = performance.now();
    const step = (now) => {
      const p = Math.min(1, (now - t0) / dur);
      const e = 1 - Math.pow(1 - p, 3);
      const v = Math.round(from + (to - from) * e);
      shown.current = v;
      setVal(v);
      if (p < 1) raf.current = requestAnimationFrame(step);
    };
    cancelAnimationFrame(raf.current);
    raf.current = requestAnimationFrame(step);
    // rAF is suspended in hidden/backgrounded tabs (and iOS Low Power) —
    // guarantee the number lands on the true value regardless
    const snap = setTimeout(() => {
      cancelAnimationFrame(raf.current);
      shown.current = to;
      setVal(to);
    }, dur + 100);
    return () => {
      cancelAnimationFrame(raf.current);
      clearTimeout(snap);
    };
  }, [target, reduced]);
  return val;
}
// tiny haptic helper — Android only (iOS Safari has no vibrate); pure bonus
function buzz(pattern) {
  if (navigator.vibrate)
    try {
      navigator.vibrate(pattern);
    } catch (e) {}
}
// Swipe-left-to-delete list row (native mobile idiom). Horizontal drags
// track the finger 1:1; vertical swipes stay with the page scroll. Release
// past halfway snaps open a Delete button; tapping elsewhere closes it.
// Every row also opens an edit sheet with Delete, so this is a touch shortcut.
const SWIPE_OPEN = 84;
function SwipeRow({ className, onDelete, children }) {
  const [dx, setDx] = useState(0);
  const [open, setOpen] = useState(false);
  const drag = useRef(null);
  const swallow = useRef(false);
  const begin = (e) => {
    const t = e.touches[0];
    drag.current = {
      x: t.clientX,
      y: t.clientY,
      base: open ? -SWIPE_OPEN : 0,
      cur: open ? -SWIPE_OPEN : 0,
      active: false,
    };
  };
  const move = (e) => {
    const d = drag.current;
    if (!d) return;
    const t = e.touches[0];
    const mx = t.clientX - d.x,
      my = t.clientY - d.y;
    if (!d.active) {
      if (Math.abs(my) > 10 && Math.abs(my) > Math.abs(mx)) {
        drag.current = null;
        return;
      }
      if (Math.abs(mx) < 10) return;
      d.active = true;
    }
    d.cur = Math.min(0, Math.max(-SWIPE_OPEN - 28, d.base + mx));
    setDx(d.cur);
  };
  const finish = () => {
    const d = drag.current;
    drag.current = null;
    if (!d || !d.active) return;
    swallow.current = true;
    setTimeout(() => {
      swallow.current = false;
    }, 300);
    const willOpen = d.cur < -SWIPE_OPEN / 2;
    if (willOpen && !open) buzz(8);
    setOpen(willOpen);
    setDx(willOpen ? -SWIPE_OPEN : 0);
  };
  const clickCapture = (e) => {
    if (e.target.closest && e.target.closest(".swipe-under")) return;
    if (swallow.current) {
      swallow.current = false;
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (open) {
      setOpen(false);
      setDx(0);
      e.preventDefault();
      e.stopPropagation();
    }
  };
  const dragging = drag.current && drag.current.active;
  return (
    <div
      className="swipe-wrap"
      onTouchStart={begin}
      onTouchMove={move}
      onTouchEnd={finish}
      onTouchCancel={finish}
      onClickCapture={clickCapture}
    >
      {dx < 0 ? (
        <div
          className="swipe-under"
          style={{
            width: -dx + "px",
          }}
        >
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              buzz(12);
              onDelete();
            }}
          >
            Delete
          </button>
        </div>
      ) : null}
      <div
        className={className}
        style={{
          transform: "translateX(" + dx + "px)",
          transition: dragging ? "none" : "transform .22s cubic-bezier(.22,.61,.36,1)",
        }}
      >
        {children}
      </div>
    </div>
  );
}
// Bottom sheet with a live grab handle: drag the grabber down to dismiss.
// Fulfils the affordance the drawn grabber already promises.
function DragSheetShell({ close, children }) {
  const ref = useRef(null);
  const drag = useRef(null);
  const start = (e) => {
    drag.current = {
      y: e.touches[0].clientY,
      dy: 0,
    };
  };
  const move = (e) => {
    const d = drag.current;
    if (!d || !ref.current) return;
    d.dy = Math.max(0, e.touches[0].clientY - d.y);
    ref.current.style.transition = "none";
    ref.current.style.transform = "translateY(" + d.dy + "px)";
  };
  const end = () => {
    const d = drag.current;
    drag.current = null;
    if (!d || !ref.current) return;
    const el = ref.current;
    el.style.transition = "transform .22s ease";
    if (d.dy > 90) {
      el.style.transform = "translateY(110%)";
      buzz(8);
      setTimeout(close, 180);
    } else {
      el.style.transform = "";
    }
  };
  // Capture the element that opened the sheet at first render — before focus is
  // moved into the dialog — so we can hand focus back on close.
  const opener = useRef(null);
  if (opener.current === null && typeof document !== "undefined") opener.current = document.activeElement;
  // a11y: present the sheet as a modal dialog — label it from its heading, move
  // focus into it on open, trap Tab inside, close on Escape, and restore focus
  // to whatever opened it on close. Covers every sheet (Add + bank Inbox).
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const h = el.querySelector("h3");
    if (h) {
      if (!h.id) h.id = "sheet-title-" + Math.random().toString(36).slice(2, 8);
      el.setAttribute("aria-labelledby", h.id);
    }
    const focusables = () =>
      Array.prototype.slice
        .call(
          el.querySelectorAll(
            'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])',
          ),
        )
        .filter((n) => n.offsetParent !== null || n.getClientRects().length);
    try {
      el.focus();
    } catch (e) {}
    const onKey = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        close();
        return;
      }
      if (e.key !== "Tab") return;
      const f = focusables();
      if (!f.length) {
        e.preventDefault();
        el.focus();
        return;
      }
      const a = f[0],
        b = f[f.length - 1];
      if (e.shiftKey && (document.activeElement === a || document.activeElement === el)) {
        e.preventDefault();
        b.focus();
      } else if (!e.shiftKey && document.activeElement === b) {
        e.preventDefault();
        a.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      // Hand focus back to whatever opened the sheet. This cleanup runs in the
      // passive phase — after React has removed the sheet's DOM (which drops
      // focus to <body>) — so a synchronous focus() lands correctly and, unlike
      // requestAnimationFrame, still fires if the tab isn't foregrounded.
      const t = opener.current;
      if (t && t.focus && t.isConnected) {
        try {
          t.focus();
        } catch (e) {}
      }
    };
  }, []);
  return (
    <div className="sheet" ref={ref} role="dialog" aria-modal="true" tabIndex={-1}>
      <div className="grab-zone" onTouchStart={start} onTouchMove={move} onTouchEnd={end} onTouchCancel={end}>
        <div className="grabber" />
      </div>
      {children}
    </div>
  );
}
// Cash is the one thing a bank can't report, so logging it is always one tap
// from Home and Activity.
function AddCash({ openSheet }) {
  return (
    <button
      className="addbtn"
      type="button"
      aria-label="Add cash"
      onClick={() => {
        buzz(6);
        openSheet("income");
      }}
    >
      <Icon d="plus" size={18} />
      Cash
    </button>
  );
}
// Review sheet for bank rows pulled by the SimpleFIN Action. Modeled on the
// receipt-scanner review: check/uncheck, fix kind, confirm. Unchecked rows
// are remembered as dismissed so the inbox never re-offers them.
function InboxSheet({ rows, unmapped, categories, merchantMap, importInbox, close }) {
  const R = window.BudgetReceipt;
  const [items, setItems] = useState(() =>
    rows.map((r) => ({
      ...r,
      kind:
        r.kind === "spend" && /transfer|xfer|fidelity|vanguard|to savings/i.test(r.label || "")
          ? "transfer"
          : r.kind,
      include: true,
      categoryId: r.kind !== "income" && R ? R.guessCategory(r.label, categories, merchantMap) || "" : "",
    })),
  );
  const [roles, setRoles] = useState(() => {
    const o = {};
    (unmapped || []).forEach((b) => {
      o[b.account] = /fidelity|saving|invest|401|ira|broker|vanguard/i.test(b.account || "")
        ? "save"
        : "bank";
    });
    return o;
  });
  const included = items.filter((i) => i.include).length;
  const save = () => {
    importInbox(
      items.filter((i) => i.include),
      items.filter((i) => !i.include).map((i) => i.id),
      roles,
    );
    buzz([8, 30, 8]);
    close();
  };
  return (
    <div>
      <div className="sheet-bg" onClick={close} />
      <DragSheetShell close={close}>
        <h3>{rows.length ? rows.length + " new from your bank" : "New bank connection"}</h3>
        {(unmapped || []).length > 0 && (
          <div
            style={{
              marginBottom: 10,
            }}
          >
            <div
              className="hint"
              style={{
                margin: "0 0 6px",
              }}
            >
              Where should each account count?
            </div>
            {unmapped.map((b) => {
              const bc = C.parseDollars(String(b.balance));
              return (
                <div key={b.account} className="scanrow">
                  <div className="s-main">
                    <div className="s-label">{b.account}</div>
                    <div
                      style={{
                        color: "var(--muted)",
                        fontSize: "var(--t-caption)",
                      }}
                    >
                      {bc != null ? money(bc) : ""}
                    </div>
                  </div>
                  <select
                    className="catpick"
                    value={roles[b.account]}
                    onChange={(e) =>
                      setRoles({
                        ...roles,
                        [b.account]: e.target.value,
                      })
                    }
                  >
                    <option value="bank">In the bank</option>
                    <option value="save">Savings</option>
                    <option value="credit">Credit card</option>
                    <option value="ignore">Ignore</option>
                  </select>
                </div>
              );
            })}
          </div>
        )}
        {items.length > 0 && (
          <div className="scanlist">
            {items.map((r, i) => (
              <div key={r.id} className="scanrow">
                <input
                  type="checkbox"
                  checked={r.include}
                  onChange={() =>
                    setItems(
                      items.map((x, j) =>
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
                    <span
                      style={{
                        alignSelf: "center",
                        color: "var(--muted)",
                        fontSize: "var(--t-caption)",
                      }}
                    >
                      {monthShort(C.monthOf(r.date))} {+r.date.slice(8, 10)}
                    </span>
                    <select
                      className="catpick kindpick"
                      value={r.kind}
                      onChange={(e) =>
                        setItems(
                          items.map((x, j) =>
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
                      <option value="transfer">transfer</option>
                    </select>
                  </div>
                </div>
                <span
                  className={
                    "s-amt" + (r.kind === "income" ? " pos-amt" : r.kind === "refund" ? " ref-amt" : "")
                  }
                >
                  {r.kind === "income" ? "+" : r.kind === "refund" ? "−" : ""}
                  {money(r.cents)}
                </span>
              </div>
            ))}
          </div>
        )}
        <div
          className="f-grid"
          style={{
            marginTop: 10,
          }}
        >
          <button className="btn quiet" onClick={close}>
            Later
          </button>
          <button
            className="save"
            style={{
              gridColumn: "auto",
            }}
            onClick={save}
          >
            {included ? "Add " + included : "Skip all"}
          </button>
        </div>
        <div className="hint">
          Unchecked rows won't be offered again and transfers never count as spending.
        </div>
      </DragSheetShell>
    </div>
  );
}
// tagline types itself on, then winks
function TypeOn({ text }) {
  return (
    <span>
      {[...text].map((ch, i) => (
        <span
          key={i}
          className="ty"
          style={{
            animationDelay: i * 45 + "ms",
          }}
        >
          {ch}
        </span>
      ))}
    </span>
  );
}
// The brand: a see-through pocket with a coin inside. The coin drops in for
// "Stash it" and lifts out for "Spend it".
const POCKET =
  "M5 26.5c0-2.6 2.3-4.2 4.7-3.3C17 26 21 32 32 32s15-6 22.3-8.8c2.4-.9 4.7.7 4.7 3.3V41c0 4.6-1.9 7.5-5.8 9.5l-16.7 8.6c-2.9 1.5-6.1 1.5-9 0L10.8 50.5C6.9 48.5 5 45.6 5 41Z";
function PocketMark({ size, fill, animate }) {
  const w = size || 30;
  return (
    <svg width={w} height={w} viewBox="0 0 64 64" overflow="visible" className={animate ? "mark-in" : void 0} aria-hidden={true}>
      <circle cx={32} cy={22} r={17} fill="rgb(var(--coin))" />
      <rect className="slot" x={29.7} y={11} width={4.6} height={13} rx={2.3} fill="#5b3d12" />
      <path d={POCKET} fill={fill || "var(--accent)"} fillOpacity={0.8} />
    </svg>
  );
}
function LogoMark() {
  return (
    <div className="logo">
      <PocketMark size={32} />
      <span>inmystash</span>
    </div>
  );
}
// Line icons on a 24 grid, one stroke weight.
const ICON_PATHS = {
  home: "M4 11 12 4l8 7v8a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1Z",
  map: "M5 4h6v9H5ZM13 4h6v5h-6ZM13 11h6v9h-6ZM5 15h6v5H5Z",
  list: "M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01",
  tuck: "M4 10c0-2 1.5-2 3-1 2 2 3 3 5 3s3-1 5-3c1.5-1 3-1 3 1v4c0 4-3 6-8 6s-8-2-8-6ZM8.5 7a3.5 3.5 0 0 1 7 0",
  cart: "M3 5h2l2 10h11l2-7H6M9 20h.01M17 20h.01",
  cup: "M5 8h11v6a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5ZM16 10h2a2 2 0 0 1 0 5h-2M9 4v1M12 4v1",
  car: "M5 16H3v-3l3-1 2.5-4H15l3 4 3 1v3h-2M9 16h6M7 18a2 2 0 1 0 0-4 2 2 0 0 0 0 4M17 18a2 2 0 1 0 0-4 2 2 0 0 0 0 4",
  bill: "M6 3h12v18l-3-2-3 2-3-2-3 2ZM9 8h6M9 12h6",
  star: "m12 4 2.4 5 5.6.7-4 3.8 1 5.5-5-2.7L7 19l1-5.5-4-3.8L9.6 9Z",
  loop: "M4 11a8 8 0 0 1 14-5l2 2M20 4v4h-4M20 13a8 8 0 0 1-14 5l-2-2M4 20v-4h4",
  bolt: "M13 3 5 14h6l-1 7 8-11h-6Z",
  shield: "M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6Z",
  plane: "M10 14 4 12l1-2 6 1 4-6 2 1-2 6 5 3-1 2-6-1-3 4-2-1Z",
  bag: "M5 8h14l-1 12H6ZM9 8a3 3 0 0 1 6 0",
  tag: "M4 4h8l8 8-8 8-8-8ZM8 8h.01",
  heart: "M12 20C6 16 4 13 4 9.5A4 4 0 0 1 12 8a4 4 0 0 1 8 1.5C20 13 18 16 12 20Z",
  down: "M12 5v14M6 13l6 6 6-6",
  swap: "M7 7h12l-3-3M17 17H5l3 3",
  x: "M6 6l12 12M18 6 6 18",
  grow: "M4 18l5-6 4 3 7-9M15 6h5v5",
  plus: "M12 5v14M5 12h14",
  back: "M9 6h11v12H9l-6-6ZM12 10l4 4M16 10l-4 4",
  search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14M16 16l4 4",
  lock: "M6 11h12v9H6ZM8.5 11V8a3.5 3.5 0 0 1 7 0v3",
  bank: "M4 9l8-5 8 5ZM6 9v8M10 9v8M14 9v8M18 9v8M4 20h16",
};
function Icon({ d, size }) {
  return (
    <svg
      width={size || 22}
      height={size || 22}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden={true}
    >
      <path d={ICON_PATHS[d]} />
    </svg>
  );
}
const CAT_ICON = { rent: "home", gro: "cart", trans: "car", util: "bolt", ins: "shield", dine: "cup", vac: "plane", emg: "tuck", inv: "grow", bills: "bill", gen: "bag" };
const PART_ICON = { free: "tuck", basics: "cart", held: "bill", floor: "shield", _stash: "tuck", _un: "tag" };
const catIcon = (id) => CAT_ICON[id] || PART_ICON[id] || "tag";
// Category chip: line icon on a tint of its money color.
function IconChip({ kind, icon, size }) {
  return (
    <span className={"ic k-" + (kind || "spend")} aria-hidden="true">
      <Icon d={icon} size={size || 20} />
    </span>
  );
}
function CatChip({ cat }) {
  return <IconChip kind={I.kindOf(cat)} icon={cat ? catIcon(cat.id) : "tag"} />;
}
// The water line: how full a panel is, 0 to 1.
function Wave({ level }) {
  const path = (o) =>
    "M0 " + o + "C35 " + (o - 9) + " 65 " + (o - 9) + " 100 " + o + "S165 " + (o + 9) + " 200 " + o +
    "S265 " + (o - 9) + " 300 " + o + "S365 " + (o + 9) + " 400 " + o + "V200H0Z";
  return (
    <span className="wave" style={{ height: Math.max(0, Math.min(1, level)) * 74 + "%" }} aria-hidden="true">
      {[12, 10].map((o) => (
        <svg key={o} viewBox="0 0 400 200" preserveAspectRatio="none">
          <path d={path(o)} fill="currentColor" />
        </svg>
      ))}
    </span>
  );
}
// Whole dollars that count up. Floored: never show more than there is.
const whole = (c) => fmt0(Math.floor(Math.max(0, c || 0) / 100) * 100);
const wholeUp = (c) => fmt0(Math.ceil(Math.max(0, c || 0) / 100) * 100);
function BigMoney({ cents }) {
  const v = useCountUp(cents);
  const s = whole(v);
  return <span className={"big" + (whole(cents).length > 7 ? " long" : "")}>{s}</span>;
}
function Split({ parts, min }) {
  const total = parts.reduce((s, p) => s + p[1], 0);
  return (
    <div className="split">
      {parts.map(([label, cents, kind]) => (
        <div key={label} className={"k-" + kind} style={{ flexGrow: Math.max(cents, total * (min || 0.24)) }}>
          <span>{label}</span>
          <span className="n">{whole(cents)}</span>
        </div>
      ))}
    </div>
  );
}
const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
function monthLabel(m) {
  return MONTH_NAMES[+m.slice(5, 7) - 1];
}
function monthShort(m) {
  return MONTH_NAMES[+m.slice(5, 7) - 1].slice(0, 3);
}
class Boundary extends Component {
  constructor(p) {
    super(p);
    this.state = {
      err: null,
    };
  }
  static getDerivedStateFromError(err) {
    return {
      err,
    };
  }
  render() {
    if (this.state.err) {
      return (
        <div className="shell">
          <div
            className="card"
            style={{
              marginTop: 24,
            }}
          >
            <h3>Something went wrong</h3>
            <div className="sub">Your saved data was not touched.</div>
            <pre className="err">{String(this.state.err)}</pre>
            <button
              className="btn primary"
              onClick={() =>
                this.setState({
                  err: null,
                })
              }
            >
              Try again
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
