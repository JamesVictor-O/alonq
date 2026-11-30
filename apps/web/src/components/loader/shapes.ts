/**
 * The loader's eight shapes and its timeline, as plain geometry: no React, so it's testable and computed once.
 *
 * Every shape is two filled pieces in a shared 0–100 viewBox, each traced as SAMPLES points around its own centre
 * at the same angles (starting straight up, clockwise on screen). Single shapes keep their second piece as a point
 * at the centre, hidden inside the first; the two-piece shapes (stacked ellipses, split dome) use both. Because
 * every shape has the same pieces and the same angles, a morph is just interpolating centres and distances:
 * the outline really changes, edges go a little blobby partway, and nothing crossfades.
 */

/** Points per piece. Divisible by 8 so the sparkle's and the star's tips land exactly on a sample; 64 is smooth at the
 * sizes the loader is drawn and keeps the inline animation data small. */
export const SAMPLES = 64;

/** One filled piece: its centre and its distance from that centre at each sample angle. */
export type Piece = { cx: number; cy: number; r: number[] };
export type Shape = { name: string; pieces: [Piece, Piece] };

type Inside = (x: number, y: number) => boolean;

const angle = (i: number) => -Math.PI / 2 + (2 * Math.PI * i) / SAMPLES;

/** Trace a shape that's star-shaped about (cx, cy): the farthest inside point along each ray. */
function trace(inside: Inside, cx: number, cy: number): Piece {
  const r = new Array<number>(SAMPLES);
  for (let i = 0; i < SAMPLES; i++) {
    const a = angle(i);
    const [dx, dy] = [Math.cos(a), Math.sin(a)];
    let lo = 0;
    let hi = 60;
    for (let k = 0; k < 28; k++) {
      const mid = (lo + hi) / 2;
      if (inside(cx + dx * mid, cy + dy * mid)) lo = mid;
      else hi = mid;
    }
    r[i] = lo;
  }
  return { cx, cy, r };
}

const point = (cx = 50, cy = 50): Piece => ({ cx, cy, r: new Array<number>(SAMPLES).fill(0) });
const dist = (x: number, y: number, cx: number, cy: number) => Math.hypot(x - cx, y - cy);
const single = (name: string, inside: Inside): Shape => ({ name, pieces: [trace(inside, 50, 50), point()] });

/** Arch / door: round top, flat bottom with slightly rounded corners. 64 wide, 72 tall, centred. */
const arch: Inside = (x, y) => {
  const [l, r, top, bottom, corner] = [18, 82, 46, 86, 7];
  if (y <= top) return dist(x, y, 50, top) <= 32;
  if (y > bottom || x < l || x > r) return false;
  if (y > bottom - corner && x < l + corner) return dist(x, y, l + corner, bottom - corner) <= corner;
  if (y > bottom - corner && x > r - corner) return dist(x, y, r - corner, bottom - corner) <= corner;
  return true;
};

/** 4-point sparkle: thin points, concave sides (a superellipse with exponent under 1). */
const sparkle: Inside = (x, y) => {
  const p = 0.6;
  return Math.abs(x - 50) ** p + Math.abs(y - 50) ** p <= 42 ** p;
};

/** 8-point starburst: radius swings between an inner and outer value, sharpened so the points are spiky. */
const star: Inside = (x, y) => {
  const a = Math.atan2(y - 50, x - 50) + Math.PI / 2; // 0 = straight up, where a tip points
  const t = ((1 + Math.cos(8 * a)) / 2) ** 3;
  return dist(x, y, 50, 50) <= 23 + (44 - 23) * t;
};

const circle: Inside = (x, y) => dist(x, y, 50, 50) <= 38;

/** Clover: four circles in a 2×2 grid, overlapping just enough to close the centre. */
const clover: Inside = (x, y) =>
  [
    [35, 35],
    [65, 35],
    [35, 65],
    [65, 65],
  ].some(([cx, cy]) => dist(x, y, cx, cy) <= 22.5);

/** Rounded square: a squircle (superellipse, exponent 4). */
const squircle: Inside = (x, y) => (Math.abs(x - 50) / 37) ** 4 + (Math.abs(y - 50) / 37) ** 4 <= 1;

const ellipse = (cx: number, cy: number, rx: number, ry: number): Inside => (x, y) =>
  ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;

/** Two stacked ellipses with a small gap: 13–47 and 53–87. */
const ellipses: Shape = {
  name: "stacked ellipses",
  pieces: [trace(ellipse(50, 30, 38, 17), 50, 30), trace(ellipse(50, 70, 38, 17), 50, 70)],
};

/** Split dome: a circle cut by a thin horizontal gap (top half 10–48, bottom half 52–90). */
const half = (cy: number, up: boolean): Inside => (x, y) => dist(x, y, 50, cy) <= 38 && (up ? y <= cy : y >= cy);
const dome: Shape = {
  name: "split dome",
  // Each half is traced from its centroid (4r/3π from the flat edge), from which it's convex.
  pieces: [trace(half(48, true), 50, 48 - 16), trace(half(52, false), 50, 52 + 16)],
};

/** In order: arch, sparkle, star, stacked ellipses, circle, clover, squircle, split dome, then back to the arch. */
export const SHAPES: Shape[] = [
  single("arch", arch),
  single("4-point sparkle", sparkle),
  single("8-point star", star),
  ellipses,
  single("circle", circle),
  single("clover", clover),
  single("squircle", squircle),
  dome,
];

/** A morph, then a hold, per shape: 120 + 220 = 340ms, so a full loop of eight is 2.72s. */
export const MORPH_MS = 120;
export const HOLD_MS = 220;
export const STEP_MS = MORPH_MS + HOLD_MS;
export const LOOP_MS = STEP_MS * SHAPES.length;
/** Reduced motion: no tween, the next shape every 800ms. */
export const REDUCED_STEP_MS = 800;

/** Ease in and out (cubic): quick through the middle, so the morph reads as snappy rather than a fade. */
export const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

/** Where the loop is at `ms`: morphing from shape `from` into `to` (progress 0–1, eased), or holding `to` (1). */
export function frameAt(ms: number): { from: number; to: number; progress: number } {
  const t = ((ms % LOOP_MS) + LOOP_MS) % LOOP_MS;
  const to = Math.floor(t / STEP_MS);
  const local = t - to * STEP_MS;
  const from = (to + SHAPES.length - 1) % SHAPES.length;
  return { from, to, progress: local >= MORPH_MS ? 1 : ease(local / MORPH_MS) };
}

const lerp = (a: number, b: number, p: number) => a + (b - a) * p;
const fmt = (n: number) => (Math.round(n * 10) / 10).toString();

const hidden = (p: Piece) => p.r.every((v) => v === 0);

/** One piece's outline. `keepHidden`: a hidden piece is still written (all its points at its centre), so every
 * frame has the same commands, which SVG animation needs to interpolate between frames. */
function piecePath(a: Piece, b: Piece, p: number, keepHidden = false): string {
  if (!keepHidden && hidden(a) && hidden(b)) return "";
  const cx = lerp(a.cx, b.cx, p);
  const cy = lerp(a.cy, b.cy, p);
  let d = "";
  for (let i = 0; i < SAMPLES; i++) {
    const r = lerp(a.r[i], b.r[i], p);
    const ang = angle(i);
    d += `${i === 0 ? "M" : "L"}${fmt(cx + r * Math.cos(ang))} ${fmt(cy + r * Math.sin(ang))}`;
  }
  return `${d}Z`;
}

/** The SVG path between shapes `from` and `to` at progress `p` (0 = `from`, 1 = `to`). */
export function morphPath(from: number, to: number, p: number, keepHidden = false): string {
  const a = SHAPES[from].pieces;
  const b = SHAPES[to].pieces;
  return piecePath(a[0], b[0], p, keepHidden) + piecePath(a[1], b[1], p, keepHidden);
}

/**
 * The loop as one SVG <animate> of the path's `d`: it runs without JavaScript, so it also plays in server-rendered
 * fallbacks that React hasn't hydrated. Per shape, three keyframes: the previous shape, the true halfway outline
 * (interpolated per angle, so it's a little blobby) and the new shape, eased in then out; then the hold.
 */
export function loopAnimation(slowdown = 1): { values: string; keyTimes: string; keySplines: string; dur: string } {
  const values: string[] = [];
  const times: number[] = [];
  const splines: string[] = [];
  for (let to = 0; to < SHAPES.length; to++) {
    const from = (to + SHAPES.length - 1) % SHAPES.length;
    const t = to * STEP_MS;
    values.push(morphPath(from, from, 1, true), morphPath(from, to, 0.5, true), morphPath(to, to, 1, true));
    times.push(t, t + MORPH_MS / 2, t + MORPH_MS);
    splines.push("0.5 0 1 1", "0 0 0.5 1", "0 0 1 1"); // ease in to halfway, ease out to the shape, hold
  }
  values.push(morphPath(SHAPES.length - 1, SHAPES.length - 1, 1, true)); // the loop's end is its start
  times.push(LOOP_MS);
  return {
    values: values.join(";"),
    keyTimes: times.map((t) => (t / LOOP_MS).toFixed(4)).join(";"),
    keySplines: splines.join(";"),
    dur: `${(LOOP_MS * slowdown) / 1000}s`,
  };
}

/** Reduced motion: each shape in turn, every 800ms, no tween. */
export function steppedAnimation(): { values: string; keyTimes: string; dur: string } {
  return {
    values: STILL_PATHS.join(";"),
    keyTimes: SHAPES.map((_, i) => (i / SHAPES.length).toFixed(4)).join(";"),
    dur: `${(REDUCED_STEP_MS * SHAPES.length) / 1000}s`,
  };
}

/** Each shape on its own, for a still frame and for reduced motion. */
export const STILL_PATHS = SHAPES.map((_, i) => morphPath(i, i, 1));
