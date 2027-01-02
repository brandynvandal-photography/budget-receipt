/* ---- Flow: the money map drawn as a neuron. The cell body is all the money in
   the period, each nerve fiber is a part (thicker means more), each branch is a
   store or bill inside it and each dot at the end is one purchase. Everything
   drawn in a part's color is real data. Only the hairs, the cell's own short
   arms and the specks are texture, and they stay faint. ---- */
// The same part always grows the same way: random numbers seeded by its name.
function seeded(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507) ^ Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}
const px = (v) => Math.round(v * 10) / 10;
const curve = (c) => "M" + px(c[0]) + " " + px(c[1]) + "C" + c.slice(2).map(px).join(" ");
// A point on a curve and the direction across it.
function along(c, t) {
  const u = 1 - t,
    f = (i) => u * u * u * c[i] + 3 * u * u * t * c[i + 2] + 3 * u * t * t * c[i + 4] + t * t * t * c[i + 6],
    g = (i) => 3 * u * u * (c[i + 2] - c[i]) + 6 * u * t * (c[i + 4] - c[i + 2]) + 3 * t * t * (c[i + 6] - c[i + 4]),
    dx = g(0),
    dy = g(1),
    l = Math.hypot(dx, dy) || 1;
  return { x: f(0), y: f(1), nx: -dy / l, ny: dx / l };
}
// Short hairs growing out of a curve.
function hairs(c, n, len, rnd, from, to) {
  let d = "";
  for (let i = 0; i < n; i++) {
    const at = along(c, from + ((to - from) * (i + rnd() * 0.8)) / n),
      side = rnd() < 0.5 ? -1 : 1,
      l = len * (0.5 + rnd()) * side,
      lean = (rnd() - 0.3) * len * 0.8;
    d += "M" + px(at.x) + " " + px(at.y) + "q" + px(at.nx * l * 0.5) + " " + px(at.ny * l * 0.5) + " " + px(at.nx * l + at.ny * lean) + " " + px(at.ny * l - at.nx * lean);
  }
  return d;
}
// Cut a name to the room it has, measured in the font it is drawn in.
const ruler = {};
function fitText(text, room, font) {
  const c = (ruler.c = ruler.c || document.createElement("canvas").getContext("2d"));
  c.font = font;
  if (c.measureText(text).width <= room) return text;
  let s = text;
  while (s.length > 2 && c.measureText(s + "…").width > room) s = s.slice(0, -1);
  return s.trim() + "…";
}
const FLOW_SHORT = { free: "Free", held: "Bills due", basics: "Basics", floor: "Floor", _un: "Unsorted" };
const ROW = 21, HEAD = 25, BODY = 31, MAX_LEAVES = 5;
// One dot for each amount, biggest next to the name. Small ones bunch into two
// or three lanes only when one line is too long. Null when they don't all fit,
// unless `some` is set.
const LANES = [[0], [-4, 4], [0, -6.2, 6.2]];
function cluster(list, max, biggest, end, room, some) {
  const all = list.map((t) => ({ t, r: Math.max(1.7, Math.sqrt(t.cents / biggest) * max) }));
  for (const lanes of LANES) {
    const dots = [];
    let x = end,
      i = 0;
    while (i < all.length) {
      const big = all[i].r > 3.1,
        col = all.slice(i, i + (big ? 1 : lanes.length)),
        wide = col[0].r * 2;
      if (end - x + wide > room) break;
      // lanes are staggered so a bunch looks grown and not like a grid
      col.forEach((d, j) => dots.push({ ...d, x: x - wide / 2 - (j ? 1.9 : 0), dy: col.length > 1 ? lanes[j] : lanes.length > 1 || big ? 0 : ((i * 7) % 5) - 2 }));
      i += col.length;
      x -= wide + 1.5;
    }
    if (i >= all.length || (some && lanes === LANES[2])) return dots;
  }
  return null;
}
function neuron(src, n, m, usual, W) {
  const hubX = Math.round(W * 0.345),
    endX = Math.round(W * 0.53),
    textX = endX + 13,
    bodyX = 36,
    top = Math.max(1, ...m.parts.map((p) => p.cents)),
    thick = (c) => Math.max(1.8, (c / top) * 20),
    size = (c) => Math.max(3.5, Math.sqrt(Math.max(0, c) / top) * 14);
  let y = 10;
  const parts = m.parts.map((p) => {
    const rows = I.leaves(src, n, m, p, MAX_LEAVES),
      was = usual && p.usual != null ? p.usual : null,
      head = HEAD + (was != null ? 17 : 0),
      h = Math.max(46, head + rows.length * ROW),
      a = { p, rows, was, head, y0: y, h, hub: y + (rows.length ? head + (rows.length * ROW) / 2 - 4 : h / 2) };
    y += h + 16;
    return a;
  });
  const H = y,
    bodyY = Math.min(H / 2, 235),
    biggest = Math.max(1, ...parts.flatMap((a) => a.rows.flatMap((r) => r.list.map((t) => t.cents)))),
    bought = (r) => r.list.filter((t) => t.cents > 0).sort((x, z) => z.cents - x.cents),
    room = (a) => endX - hubX - size(a.p.cents) - 11;
  // the largest dots that still leave space for every purchase
  let max = 7;
  const fits = (v) => parts.every((a) => a.rows.every((r) => cluster(bought(r), v, biggest, endX, room(a))));
  while (max > 2.4 && !fits(max)) max -= 0.5;
  const all = fits(max);
  if (!all) max = 4.5;
  parts.forEach((a, i) => {
    const rnd = seeded(a.p.key),
      // fibers leave the cell in the order they end, so they never cross
      turn = ((parts.length < 2 ? 0 : i / (parts.length - 1) - 0.5) * 150 + (a.hub < bodyY ? 0 : 6)) * (Math.PI / 180),
      sx = bodyX + Math.cos(turn) * (BODY - 7),
      sy = bodyY + Math.sin(turn) * (BODY - 7),
      hx = hubX + (rnd() - 0.5) * 10,
      far = a.hub - sy;
    a.hx = hx;
    a.r = size(a.p.cents);
    a.w = thick(a.p.cents);
    a.axon = [sx, sy, sx + 26 + rnd() * 10, sy + far * 0.42, hx - 52 - rnd() * 8, a.hub, hx, a.hub];
    a.base = along(a.axon, 0.16);
    a.hair = hairs(a.axon, Math.round(9 + Math.hypot(hx - sx, far) / 16), 6 + a.w * 0.5, rnd, 0.12, 0.92);
    // fine strands that run beside the fiber
    a.strands = [-1, 1].map((s) => {
      const o = s * (a.w / 2 + 2 + rnd() * 3),
        c = a.axon;
      return curve([c[0], c[1], c[2] + o, c[3] - o * 2, c[4], c[5] + o * 1.6, c[6], c[7]]);
    });
    a.twigs = a.rows.map((r, j) => {
      const ly = a.y0 + a.head + ROW * j + ROW / 2,
        dots = cluster(bought(r), max, biggest, endX, room(a), true),
        // a short stalk ties each dot to its branch
        stalks = dots.map((q) => (Math.abs(q.dy) < 2 ? "" : "M" + px(q.x - 5) + " " + px(ly) + "Q" + px(q.x - 1) + " " + px(ly) + " " + px(q.x) + " " + px(ly + q.dy))).join("");
      const c = [hx, a.hub, hx + 16 + rnd() * 10, a.hub, endX - 34 - rnd() * 10, ly, endX - 3, ly];
      return { r, ly, dots, stalks, c, w: Math.max(0.9, (r.cents / top) * 9), hair: hairs(c, 5, 4.5, rnd, 0.25, 0.8) };
    });
  });
  // the cell body: an uneven outline, its short arms and its specks
  const rnd = seeded("cell"),
    rim = Array.from({ length: 14 }, (_, i) => {
      const t = (i / 14) * Math.PI * 2,
        r = BODY * (0.93 + rnd() * 0.16);
      return [bodyX + Math.cos(t) * r, bodyY + Math.sin(t) * r];
    }),
    half = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2],
    cell = rim.reduce((d, q, i) => {
      const e = half(q, rim[(i + 1) % 14]);
      return d + "Q" + px(q[0]) + " " + px(q[1]) + " " + px(e[0]) + " " + px(e[1]);
    }, "M" + half(rim[13], rim[0]).map(px).join(" ")) + "Z";
  let arms = "";
  const grow = (x, yy, t, l, left) => {
    const ex = x + Math.cos(t) * l,
      ey = yy + Math.sin(t) * l,
      b = (rnd() - 0.5) * l * 0.5;
    arms += "M" + px(x) + " " + px(yy) + "Q" + px((x + ex) / 2 - Math.sin(t) * b) + " " + px((yy + ey) / 2 + Math.cos(t) * b) + " " + px(ex) + " " + px(ey);
    if (left) [-1, 1].forEach((s) => grow(ex, ey, t + s * (0.35 + rnd() * 0.4), l * 0.68, left - 1));
  };
  [112, 142, 172, 200, 228, 256].forEach((t) => {
    const q = (t * Math.PI) / 180;
    grow(bodyX + Math.cos(q) * (BODY - 2), bodyY + Math.sin(q) * (BODY - 2), q, t > 150 && t < 215 ? 7 : 17, 3);
  });
  const specks = Array.from({ length: 26 }, () => {
    const t = rnd() * 6.28,
      r = BODY * (0.55 + rnd() * 0.36);
    return { x: bodyX + Math.cos(t) * r, y: bodyY + Math.sin(t) * r, r: 0.6 + rnd() * 0.9 };
  });
  return { H, parts, bodyX, bodyY, cell, arms, specks, textX, all };
}
function Flow({ src, n, m, usual, pick, setPick }) {
  const [box, W] = useWidth(350);
  const g = useMemo(() => neuron(src, n, m, usual, W), [src, n, m, usual, W]);
  const calm = prefersReduced();
  const title = (p, room) => {
    const name = partName(p);
    return fitText(name, room, "500 14.5px Figtree") === name || m.past || !FLOW_SHORT[p.key] ? fitText(name, room, "500 14.5px Figtree") : FLOW_SHORT[p.key];
  };
  const signals = g.parts.reduce((s, a) => s + Math.max(1, a.twigs.length), 0);
  let beat = 0;
  return (
    <div ref={box}>
      <svg className="flow swap" viewBox={"0 0 " + W + " " + g.H} width={W} height={g.H} role="group" aria-label={"Money flowing from " + whole(m.total) + " to each part"}>
        <defs>
          <radialGradient id="nv-cell" cx="38%" cy="32%">
            <stop offset="0" stopColor="rgb(var(--coin))" stopOpacity="0.95" />
            <stop offset="0.55" stopColor="rgb(var(--stash))" stopOpacity="0.9" />
            <stop offset="1" stopColor="rgb(var(--stash))" stopOpacity="0.55" />
          </radialGradient>
          <radialGradient id="nv-glow">
            <stop offset="0" stopColor="rgb(var(--coin))" stopOpacity="0.34" />
            <stop offset="1" stopColor="rgb(var(--coin))" stopOpacity="0" />
          </radialGradient>
        </defs>
        <circle cx={g.bodyX} cy={g.bodyY} r={74} fill="url(#nv-glow)" />
        <path className="nv-arms" d={g.arms} />
        {g.parts.map((a) => {
          const p = a.p,
            id = p.key,
            toggle = () => setPick(pick === id ? null : id),
            amount = whole(p.cents);
          return (
            <g
              key={id}
              className={"k-" + partKind(p) + (pick && pick !== id ? " off" : "")}
              role="button"
              tabIndex={0}
              aria-pressed={pick === id}
              aria-label={partName(p) + " " + amount + (a.rows.length ? ": " + a.rows.map((r) => r.name + " " + fmt0(r.cents)).join(", ") : "")}
              data-part={id}
              onClick={toggle}
              onKeyDown={(e) => {
                if (e.key !== "Enter" && e.key !== " ") return;
                e.preventDefault();
                toggle();
              }}
            >
              <rect x={a.hx - 18} y={a.y0 - 6} width={W - a.hx + 18} height={a.h + 10} fill="transparent" />
              <path className="nv-hair" d={a.hair} />
              {a.strands.map((d, i) => (
                <path key={i} className="nv-strand" d={d} />
              ))}
              <path className="nv-sheath" d={curve(a.axon)} strokeWidth={a.w} strokeDasharray={a.w > 3 ? "15 2.5" : null} />
              <path className="nv-core" d={curve(a.axon)} strokeWidth={Math.max(0.8, a.w * 0.16)} />
              {a.twigs.map((t, i) => (
                <g key={i}>
                  <path className="nv-hair" d={t.hair} />
                  <path className="nv-twig" d={curve(t.c)} strokeWidth={t.w} strokeDasharray={t.r.gap ? "2 3" : null} />
                  <path className="nv-stalk" d={t.stalks} />
                </g>
              ))}
              {!calm &&
                (a.twigs.length ? a.twigs : [null]).map((t, i) => {
                  const k = beat++;
                  if (signals > 24 && i > 1) return null;
                  return (
                    <path
                      key={i}
                      className="nv-signal"
                      d={curve(a.axon) + (t ? "C" + t.c.slice(2).map(px).join(" ") : "")}
                      pathLength={100}
                      strokeWidth={Math.min(3, 1.4 + a.w * 0.08)}
                      style={{ animationDuration: 3.4 + ((k * 7) % 5) * 0.5 + "s", animationDelay: "-" + ((k * 1.37) % 5) + "s" }}
                    />
                  );
                })}
              <circle className="nv-halo" cx={a.hx} cy={a.hub} r={a.r + 3.5} fill="rgb(var(--c))" fillOpacity={0.22} />
              <circle cx={a.hx} cy={a.hub} r={a.r} fill="rgb(var(--c))" />
              {a.was > 0 ? (
                <circle cx={a.hx} cy={a.hub} r={Math.max(2.5, Math.min(24, Math.sqrt(a.was / Math.max(1, p.cents)) * a.r))} className="nv-usual" />
              ) : (
                <circle cx={a.hx - a.r * 0.2} cy={a.hub - a.r * 0.2} r={a.r * 0.42} fill="var(--sheet)" fillOpacity={0.5} />
              )}
              {a.twigs.map((t, i) =>
                t.dots.map((q, j) => (
                  <circle key={i + "." + j} cx={px(q.x)} cy={px(t.ly + q.dy)} r={px(q.r)} className="nv-dot">
                    <title>{t.r.name + " " + fmt0(q.t.cents) + (q.t.date ? " on " + shortDay(q.t.date) : "")}</title>
                  </circle>
                )),
              )}
              <text x={g.textX} y={a.rows.length ? a.y0 + 14 : a.hub + 5}>
                {title(p, W - g.textX - amount.length * 9.4 - 8)}
              </text>
              <text className="a" x={W} y={a.rows.length ? a.y0 + 14 : a.hub + 5} textAnchor="end">
                {amount}
              </text>
              {a.was != null && (
                <text className="s" x={W} y={(a.rows.length ? a.y0 + 14 : a.hub + 5) + 17} textAnchor="end">
                  {"usually " + fmt0(a.was)}
                </text>
              )}
              {a.twigs.map((t, i) => {
                const v = t.r.cents < 0 ? fmt0(t.r.cents) : whole(t.r.cents);
                return (
                  <React.Fragment key={i}>
                    <text className="s" x={g.textX} y={t.ly + 4.5}>
                      {fitText(t.r.name, W - g.textX - v.length * 7.2 - 8, "500 12.5px Figtree")}
                    </text>
                    <text className="s n" x={W} y={t.ly + 4.5} textAnchor="end">
                      {v}
                    </text>
                  </React.Fragment>
                );
              })}
            </g>
          );
        })}
        <g aria-hidden="true">
          <path d={g.cell} className="nv-back" />
          <path d={g.cell} className="nv-cell" />
          {g.specks.map((s, i) => (
            <circle key={i} cx={px(s.x)} cy={px(s.y)} r={px(s.r)} fill="var(--ink)" fillOpacity={0.28} />
          ))}
          <ellipse cx={g.bodyX} cy={g.bodyY} rx={25} ry={14} fill="var(--sheet)" fillOpacity={0.86} />
          <text className="nv-total" x={g.bodyX} y={g.bodyY + 4.5} textAnchor="middle" style={{ fontSize: whole(m.total).length > 6 ? 11.5 : 14 }}>
            {whole(m.total)}
          </text>
        </g>
      </svg>
      <p className="hint">{g.all ? "Each dot is one purchase or bill." : "The dots are your biggest purchases."} Bigger dots cost more.</p>
    </div>
  );
}
