function MoneySplit({ cents, className }) {
  const str = money(cents);
  const dot = str.lastIndexOf(".");
  return (
    <span className={className}>
      {str.slice(0, dot)}
      <span className="cents">{str.slice(dot)}</span>
    </span>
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
// brief scale pulse when a value CHANGES (not on mount) — closes the loop
// after logging: the tile visibly registers the new number.
function usePulse(target) {
  const [pulse, setPulse] = useState(false);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (prefersReduced()) return;
    setPulse(true);
    const t = setTimeout(() => setPulse(false), 650);
    return () => clearTimeout(t);
  }, [target]);
  return pulse ? " val-pulse" : "";
}
function AnimatedFmt0({ cents, className, plus }) {
  const v = useCountUp(cents);
  const p = usePulse(cents);
  return (
    <div className={(className || "") + p}>
      {plus && v >= 0 ? "+" : ""}
      {fmt0(v)}
    </div>
  );
}
function AnimatedMoneySplit({ cents, className }) {
  const v = useCountUp(cents);
  const p = usePulse(cents);
  return <MoneySplit cents={v} className={(className || "") + p} />;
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
// FAB: tap = add (contextual default, unchanged). Long-press = speed-dial
// fan with Spend / Income / Stash shortcuts. Tap adds no friction to the
// most common action; the fan is a power shortcut.
function Fab({ openSheet }) {
  // Only manual entry left is cash income — everything else (card spending,
  // savings) syncs from the bank. So the + is a single-tap "add cash" button.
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
      +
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
        <h3>{rows.length ? "From your bank — " + rows.length + " new" : "New bank connection"}</h3>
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
          Unchecked rows won't be offered again. Savings-mapped accounts count by balance, not transactions;
          transfers never count as spending.
        </div>
      </DragSheetShell>
    </div>
  );
}
// Verdict theater — a bill tucking into the pocket (Stash it.) and a card
// swiping through a reader (Spend it.). Pure SVG + CSS keyframes; the bill
// is drawn before the pocket front so it visibly slides INSIDE.
function StashAnim() {
  return (
    <div className="stage-wrap stash" aria-hidden={true}>
      <div className="anim-bill">
        <svg width={60} height={52} viewBox="0 0 40 36">
          <rect x={13} y={8} width={14} height={9} rx={1.6} fill="var(--accent)" />
          <circle cx={20} cy={12.5} r={2} fill="none" stroke="#0a1614" strokeWidth={1.1} opacity={0.55} />
        </svg>
      </div>
      <svg className="stage-front" width={60} height={52} viewBox="0 0 40 36">
        <path
          d="M9 15.5 H31 L29.4 27.5 C29 32.5 25 35.5 20 35.5 C15 35.5 11 32.5 10.6 27.5 Z"
          fill="rgba(10,22,20,.55)"
          stroke="var(--ink2)"
          strokeWidth={1.6}
          strokeLinejoin="round"
        />
        <path
          d="M12.2 18.5 H27.8 L26.6 26.8 C26.3 30.4 23.8 32.6 20 32.6 C16.2 32.6 13.7 30.4 13.4 26.8 Z"
          fill="none"
          stroke="var(--accent)"
          strokeWidth={1.1}
          strokeDasharray="2.6 2"
          strokeLinecap="round"
        />
      </svg>
    </div>
  );
}
function SwipeAnim() {
  return (
    <div className="stage-wrap" aria-hidden={true}>
      <div className="anim-card">
        <svg width={84} height={46} viewBox="0 0 72 36">
          <rect x={25} y={4} width={22} height={14} rx={2.5} fill="var(--accent)" />
          <rect x={25} y={7.5} width={22} height={3} fill="#0a1614" opacity={0.5} />
        </svg>
      </div>
      <svg className="stage-front" width={84} height={46} viewBox="0 0 72 36">
        <rect
          x={6}
          y={20}
          width={60}
          height={10}
          rx={3.5}
          fill="rgba(10,22,20,.55)"
          stroke="var(--ink2)"
          strokeWidth={1.4}
        />
        <rect x={12} y={19} width={48} height={2.4} rx={1.2} fill="#0a1614" opacity={0.7} />
      </svg>
    </div>
  );
}
// Stash pocket brand mark: jeans pocket, mint stitching, a bill peeking out
// title word flips between Stash (green) and Spend (white), ? stays static
function FlipWord(props) {
  var verdict = props && props.verdict;
  var stashCls = "wm-stash" + (verdict === "RED" ? " wm-win" : verdict === "GREEN" ? " wm-dim" : "");
  var spendCls = "wm-spend" + (verdict === "GREEN" ? " wm-win" : verdict === "RED" ? " wm-dim" : "");
  return (
    <span
      className="wordmark"
      aria-label={tr("ask_stash") + " " + tr("ask_or") + " " + tr("ask_spend") + "?"}
    >
      <span className={stashCls}>{tr("ask_stash")}</span>
      <span className="wm-or">{tr("ask_or")}</span>
      <span className={spendCls}>{tr("ask_spend")}</span>
      <span className="wm-q">?</span>
    </span>
  );
}
// "your call" coin flip — AMBER verdict theater
function CoinAnim() {
  return (
    <div className="stage-wrap coin" aria-hidden={true}>
      <div className="anim-coin">
        <svg width={48} height={48} viewBox="0 0 40 40">
          <circle cx={20} cy={20} r={15.5} fill="var(--warn)" stroke="#7a5400" strokeWidth={2} />
          <text x={20} y={26} textAnchor="middle" fontSize={17} fontWeight={800} fill="#3a2f10">
            $
          </text>
        </svg>
      </div>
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
// Wordmark: "stash." resting above a jar-shaped cast shadow — a visual pun on
// squirreling money into a jar. The jar is a flat silhouette, skewed and
// theme-toned so it reads as a shadow the word throws, not a separate icon.
function LogoMark() {
  return (
    <div className="logo">
      <svg className="logo-jar" viewBox="0 0 40 54" aria-hidden={true}>
        <rect className="lj-lid" x={8.5} y={2} width={23} height={7.4} rx={2.7} />
        <path
          className="lj-body"
          d="M13 9.4 H27 V13.8 C31 14.8 34.6 17.4 34.6 22 V46.8 C34.6 50.6 32 52 28.4 52 H11.6 C8 52 5.4 50.6 5.4 46.8 V22 C5.4 17.4 9 14.8 13 13.8 Z"
        />
      </svg>
      <span className="logo-word">
        inmy<span className="logo-accent">stash</span>
      </span>
    </div>
  );
}
function PocketMark({ size }) {
  const w = size || 30;
  return (
    <svg width={w} height={w} viewBox="0 0 32 32" aria-hidden={true}>
      <g transform="rotate(-9 15 6)">
        <rect x={8.5} y={1} width={14} height={10} rx={1.6} fill="var(--accent)" />
        <circle cx={15.5} cy={6} r={2.1} fill="none" stroke="#0a1614" strokeWidth={1.1} opacity={0.55} />
      </g>
      <path
        d="M5 9.5 H27 L25.4 21.5 C25 26.5 21 29.5 16 29.5 C11 29.5 7 26.5 6.6 21.5 Z"
        fill="var(--page)"
        stroke="var(--ink2)"
        strokeWidth={1.6}
        strokeLinejoin="round"
      />
      <path
        d="M8.2 12.5 H23.8 L22.6 20.8 C22.3 24.4 19.8 26.6 16 26.6 C12.2 26.6 9.7 24.4 9.4 20.8 Z"
        fill="none"
        stroke="var(--accent)"
        strokeWidth={1.1}
        strokeDasharray="2.6 2"
        strokeLinecap="round"
      />
    </svg>
  );
}
// Savings jar: a mason jar whose liquid rises as you save and drains as you
// spend. level 0..1; the liquid animates between levels (reduced-motion snaps).
function Jar({ level, size, tint, tid }) {
  const w = size || 26;
  const lv = Math.max(0, Math.min(1, level || 0));
  const fill = tint || "var(--accent)";
  const clip = "jarclip-" + (tid || "j");
  return (
    <svg width={w} height={Math.round((w * 48) / 34)} viewBox="0 0 34 48" aria-hidden={true}>
      <defs>
        <clipPath id={clip}>
          <rect x={6.5} y={13.5} width={21} height={29} rx={4.5} />
        </clipPath>
      </defs>
      <g clipPath={"url(#" + clip + ")"}>
        <rect
          className="jar-liq"
          x={6.5}
          y={13.5}
          width={21}
          height={29}
          fill={fill}
          style={{
            transform: "translateY(" + ((1 - lv) * 29).toFixed(1) + "px)",
          }}
        />
      </g>
      <rect x={4.5} y={12} width={25} height={32} rx={6} fill="none" stroke="var(--ink2)" strokeWidth={1.8} />
      <rect x={8} y={3.5} width={18} height={6} rx={2.2} fill="none" stroke="var(--ink2)" strokeWidth={1.8} />
      <path d="M8.5 12 L8.5 9.5 M25.5 12 L25.5 9.5" stroke="var(--ink2)" strokeWidth={1.8} />
    </svg>
  );
}
const ICONS = {
  home: (on) => (
    <svg
      viewBox="0 0 24 24"
      width="22"
      height="22"
      fill="none"
      stroke="currentColor"
      strokeWidth={on ? 2.4 : 1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M3 11.5 12 4l9 7.5" />
      <path d="M5.5 10.5V20h4.8v-5.4h3.4V20h4.8v-9.5" />
    </svg>
  ),
  activity: (on) => (
    <svg
      viewBox="0 0 24 24"
      width="22"
      height="22"
      fill="none"
      stroke="currentColor"
      strokeWidth={on ? 2.4 : 1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M7 4v13" />
      <path d="M3.5 13.5 7 17l3.5-3.5" />
      <path d="M17 20V7" />
      <path d="M13.5 10.5 17 7l3.5 3.5" />
    </svg>
  ),
  trends: (on) => (
    <svg
      viewBox="0 0 24 24"
      width="22"
      height="22"
      fill="none"
      stroke="currentColor"
      strokeWidth={on ? 2.4 : 1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M3.5 17.5 9 11.5l3.5 3.5 7.5-8" />
      <path d="M15.5 7h4.5v4.5" />
    </svg>
  ),
  settings: (on) => (
    <svg
      viewBox="0 0 24 24"
      width="22"
      height="22"
      fill="none"
      stroke="currentColor"
      strokeWidth={on ? 2.4 : 1.8}
      strokeLinecap="round"
    >
      <path d="M4 7h16" />
      <circle cx="9" cy="7" r="2.2" fill="var(--surface)" />
      <path d="M4 17h16" />
      <circle cx="15" cy="17" r="2.2" fill="var(--surface)" />
    </svg>
  ),
};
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
