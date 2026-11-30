// The 9-step spiral, animated for the HelloCubic-Lite holocube (240x240, dark prism).
// Geometry is copied unchanged from spiral9d.ts: two radius-200 circles at (±250, 0), the 3-4-5
// crossing at the origin, and the two-centre spiral (C, B) ending at C. Only the styling and the
// animation are new: black background, neon strokes, a pen that draws the path from 1 to 9.
//
// Usage: node --experimental-strip-types spiral.ts <out-dir>   (MINI=1 for the 80x80 version)
// Writes <out-dir>/spiral.gif plus the SVG frames.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setOverlayColour, svgFramesToGif } from "./gif.ts";
import { iconLayers, LEVEL_RGB, SERVICE_NAMES, SPIRAL_COLOURS } from "./icons.ts";

type Pt = readonly [number, number];
type Arc = { readonly c: Pt; readonly r: number; readonly from: Pt; readonly to: Pt; readonly sweep: 0 | 1 };
type Seg = { readonly kind: "line"; readonly a: Pt; readonly b: Pt } | ({ readonly kind: "arc" } & Arc);
type Side = "blue" | "orange";
type Sample = { readonly p: Pt; readonly s: number; readonly side: Side };
type Station = { readonly n: number; readonly name: string; readonly at: Pt; readonly side: Side | "ink" };

// ---- geometry (spiral9d.ts) ----
const R = 200;
const CL: Pt = [-250, 0], CR: Pt = [250, 0], B: Pt = [290, 30];
const START: Pt = [-18, -24];
const TL_UP: Pt = [-90, -120], TL_DN: Pt = [-90, 120], TR_UP: Pt = [90, -120];
const ORIGIN: Pt = [0, 0];

const blueSegs: readonly Seg[] = [
  { kind: "line", a: START, b: TL_UP },
  { kind: "arc", c: CL, r: R, from: TL_UP, to: TL_DN, sweep: 0 },
  { kind: "line", a: TL_DN, b: ORIGIN },
];
const orangeSegs: readonly Seg[] = [
  { kind: "line", a: ORIGIN, b: TR_UP },
  { kind: "arc", c: CR, r: 200, from: TR_UP, to: [410, 120], sweep: 1 },
  { kind: "arc", c: B, r: 150, from: [410, 120], to: [170, -60], sweep: 1 },
  { kind: "arc", c: CR, r: 100, from: [170, -60], to: [330, 60], sweep: 1 },
  { kind: "arc", c: B, r: 50, from: [330, 60], to: CR, sweep: 1 },
];

const stations: readonly Station[] = [
  { n: 1, name: "Intent", at: START, side: "blue" },
  { n: 2, name: "Verbalize idea", at: [-250, -200], side: "blue" },
  { n: 3, name: "Explore medium", at: [-450, 0], side: "blue" },
  { n: 4, name: "Seed randomness", at: [-250, 200], side: "blue" },
  { n: 5, name: "Decide on direction", at: ORIGIN, side: "ink" },
  { n: 6, name: "Generate initial version", at: [250, -200], side: "orange" },
  { n: 7, name: "Use solution", at: [450, 0], side: "orange" },
  { n: 8, name: "Decide if useful", at: [290, 180], side: "orange" },
  { n: 9, name: "Release", at: CR, side: "orange" },
];

// ---- sampling the path into one polyline with arc length ----
const angle = (p: Pt, c: Pt): number => Math.atan2(p[1] - c[1], p[0] - c[0]);
const on = (c: Pt, r: number, t: number): Pt => [c[0] + r * Math.cos(t), c[1] + r * Math.sin(t)];
const dist = (a: Pt, b: Pt): number => Math.hypot(a[0] - b[0], a[1] - b[1]);

function sampleSeg(seg: Seg, step: number): Pt[] {
  if (seg.kind === "line") {
    const n = Math.max(1, Math.ceil(dist(seg.a, seg.b) / step));
    return Array.from({ length: n + 1 }, (_, i): Pt => [seg.a[0] + ((seg.b[0] - seg.a[0]) * i) / n, seg.a[1] + ((seg.b[1] - seg.a[1]) * i) / n]);
  }
  const a0 = angle(seg.from, seg.c);
  let a1 = angle(seg.to, seg.c);
  // SVG sweep 1 = increasing angle (clockwise on screen), sweep 0 = decreasing.
  if (seg.sweep === 1) while (a1 <= a0) a1 += 2 * Math.PI;
  else while (a1 >= a0) a1 -= 2 * Math.PI;
  const n = Math.max(2, Math.ceil((Math.abs(a1 - a0) * seg.r) / step));
  return Array.from({ length: n + 1 }, (_, i) => on(seg.c, seg.r, a0 + ((a1 - a0) * i) / n));
}

function samplePath(): readonly Sample[] {
  const out: Sample[] = [];
  let s = 0;
  for (const [side, segs] of [["blue", blueSegs], ["orange", orangeSegs]] as const) {
    for (const seg of segs) {
      for (const p of sampleSeg(seg, 4)) {
        const prev = out[out.length - 1];
        if (prev !== undefined) {
          const d = dist(prev.p, p);
          if (d < 1e-9) continue; // shared endpoint between pieces
          s += d;
        }
        out.push({ p, s, side });
      }
    }
  }
  return out;
}

const path = samplePath();
const total = path[path.length - 1]?.s ?? 0;

/** Arc length at which the pen reaches each station (first sample within reach, in path order). */
const stationS: readonly number[] = (() => {
  let from = 0;
  return stations.map(st => {
    let best = from, bestD = Infinity;
    for (let i = from; i < path.length; i++) {
      const d = dist(path[i]?.p ?? [NaN, NaN], st.at);
      if (d < bestD) { bestD = d; best = i; }
      if (bestD < 3 && d > 20) break; // found it; stop before the path comes back near this point
    }
    if (bestD > 3) throw new Error(`station ${st.n} is not on the path (off by ${bestD.toFixed(1)})`);
    from = best;
    return path[best]?.s ?? 0;
  });
})();

// ---- styling ----
// MINI=1 makes the 80x80 GIF for the weather screen's corner slot: no text but the step number,
// thicker lines so they survive the smaller scale.
const MINI = process.env["MINI"] === "1";
const SIZE = MINI ? 80 : 240;
const K = MINI ? 1.5 : 1; // stroke and dot scale
// Big layout: the top half holds the status icons (icons.ts, a column at the left edge, stamped in
// by gif.ts) and the figure right of them; the bottom half is the step number and name.
// FIG_X..240 px is the figure's width, FIG_Y its vertical centre.
const FIG_X = 30, FIG_Y = 62;
const WIDTH = MINI ? 1000 : (980 * 240) / (240 - FIG_X);
const PX = WIDTH / SIZE; // view units per screen pixel
const LEFT = MINI ? -500 : -490 - FIG_X * PX;
const TOP = MINI ? -300 : -FIG_Y * PX;
const VIEW = `${LEFT} ${TOP} ${WIDTH} ${WIDTH}`;
const BG = "#000000";
const COLOUR: Readonly<Record<Side | "ink", string>> = { blue: "#3fa9ff", orange: "#ff7a36", ink: "#ffffff" };
const f = (n: number): string => n.toFixed(1);
const poly = (pts: readonly Pt[]): string => pts.map((p, i) => `${i ? "L" : "M"}${f(p[0])} ${f(p[1])}`).join("");

/** Points of one side's path up to arc length `upTo`, ending exactly at the pen. */
function drawn(side: Side, upTo: number): Pt[] {
  const pts: Pt[] = [];
  for (let i = 0; i < path.length; i++) {
    const cur = path[i];
    if (cur === undefined || cur.side !== side) continue;
    if (cur.s <= upTo) { pts.push(cur.p); continue; }
    const prev = path[i - 1];
    if (prev !== undefined && prev.s < upTo && prev.side === side) {
      const t = (upTo - prev.s) / (cur.s - prev.s);
      pts.push([prev.p[0] + (cur.p[0] - prev.p[0]) * t, prev.p[1] + (cur.p[1] - prev.p[1]) * t]);
    }
    break;
  }
  return pts;
}

function penAt(upTo: number): Pt {
  const i = path.findIndex(x => x.s >= upTo);
  const cur = path[i < 0 ? path.length - 1 : i];
  const prev = path[Math.max(0, i - 1)];
  if (cur === undefined || prev === undefined || cur.s === prev.s) return cur?.p ?? ORIGIN;
  const t = (upTo - prev.s) / (cur.s - prev.s);
  return [prev.p[0] + (cur.p[0] - prev.p[0]) * t, prev.p[1] + (cur.p[1] - prev.p[1]) * t];
}

/**
 * The six thin strands round the left loop, as in spiral9d.ts. At 240 px the original spacing
 * (8 units, two pixels) and hairline width vanish under the glow, so the hologram spreads them
 * wider, draws them thicker and brighter, and puts them on top of the loop's halo.
 */
const STRAND_SPREAD = MINI ? 1 : 1.5;
const strands: readonly string[] = [-24, -16, -8, 8, 16, 24].map(base => {
  const off = base * STRAND_SPREAD;
  const a0 = angle(TL_UP, CL), a1 = angle(TL_DN, CL) - 2 * Math.PI;
  const pts = Array.from({ length: 121 }, (_, i) => { const s = i / 120; return on(CL, R + off * Math.sin(Math.PI * s), a0 + (a1 - a0) * s); });
  return `<path d="${poly(pts)}" stroke="${COLOUR.blue}" stroke-width="${f(MINI ? 2.5 * K : 5)}" opacity="${f(MINI ? 0.5 - Math.abs(base) / 80 : 0.95 - Math.abs(base) / 80)}" stroke-linecap="round" fill="none"/>`;
});

/** Greedy word wrap to lines of at most `max` characters. */
function wrap(text: string, max: number): string[] {
  const lines: string[] = [];
  for (const word of text.split(" ")) {
    const last = lines[lines.length - 1];
    if (last !== undefined && last.length + 1 + word.length <= max) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  return lines;
}

type Frame = { readonly upTo: number; readonly reveal: number; readonly pulse: number };

function frameSvg(fr: Frame): string {
  const parts: string[] = [];
  // Ghost of the whole figure so the shape is always on the cube.
  parts.push(`<g opacity=".16">`);
  for (const side of ["blue", "orange"] as const) parts.push(`<path d="${poly(drawn(side, total))}" stroke="${COLOUR[side]}" stroke-width="${f(6 * K)}" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`);
  parts.push(`</g>`);
  // Drawn path: blurred halo, then the core line, then a white-hot centre.
  for (const side of ["blue", "orange"] as const) {
    const pts = drawn(side, fr.upTo);
    if (pts.length < 2) continue;
    const d = poly(pts);
    parts.push(`<g opacity="${f(fr.reveal)}">`);
    parts.push(`<path d="${d}" stroke="${COLOUR[side]}" stroke-width="${f(22 * K)}" fill="none" stroke-linecap="round" stroke-linejoin="round" filter="url(#glow)" opacity=".75"/>`);
    parts.push(`<path d="${d}" stroke="${COLOUR[side]}" stroke-width="${f(9 * K)}" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`);
    parts.push(`<path d="${d}" stroke="#ffffff" stroke-width="${f(2.5 * K)}" fill="none" stroke-linecap="round" stroke-linejoin="round" opacity=".7"/>`);
    parts.push(`</g>`);
  }
  // Strands fade in once the pen has been round the left loop.
  const strandOn = Math.min(1, Math.max(0, (fr.upTo - (stationS[3] ?? 0)) / 120)) * fr.reveal;
  if (strandOn > 0) parts.push(`<g opacity="${f(strandOn)}">${strands.join("")}</g>`);
  // Stations light up as the pen passes them.
  let current = 0;
  stations.forEach((st, i) => {
    const reached = (stationS[i] ?? Infinity) <= fr.upTo + 0.5;
    if (reached) current = i;
    const col = COLOUR[st.side];
    const big = st.n === 5 || st.n === 9;
    const r = (big ? 17 : 13) * K;
    if (!reached) {
      parts.push(`<circle cx="${f(st.at[0])}" cy="${f(st.at[1])}" r="${r}" fill="${BG}" stroke="${col}" stroke-width="${f(4 * K)}" opacity=".3"/>`);
      return;
    }
    const glowR = r * (1.9 + (st.n === 9 ? fr.pulse * 1.2 : 0));
    parts.push(`<circle cx="${f(st.at[0])}" cy="${f(st.at[1])}" r="${f(glowR)}" fill="${col}" opacity=".55" filter="url(#glow)"/>`);
    parts.push(`<circle cx="${f(st.at[0])}" cy="${f(st.at[1])}" r="${r}" fill="${st.n === 9 ? col : BG}" stroke="${col}" stroke-width="${f(6 * K)}"/>`);
    if (st.n !== 9) parts.push(`<circle cx="${f(st.at[0])}" cy="${f(st.at[1])}" r="${f(r * 0.35)}" fill="#ffffff"/>`);
  });
  // The pen.
  if (fr.upTo < total) {
    const [x, y] = penAt(fr.upTo);
    parts.push(`<circle cx="${f(x)}" cy="${f(y)}" r="${f(34 * K)}" fill="#ffffff" opacity=".6" filter="url(#glow)"/>`);
    parts.push(`<circle cx="${f(x)}" cy="${f(y)}" r="${f(11 * K)}" fill="#ffffff"/>`);
  }
  // Caption: phase and the step the pen is on.
  const st = stations[current] ?? stations[0];
  if (st === undefined) throw new Error("no stations");
  const col = COLOUR[st.side];
  if (MINI) {
    parts.push(`<text x="0" y="560" class="mini" fill="${col}">${String(st.n).padStart(2, "0")}</text>`);
  } else {
    // Laid out in screen pixels: number, then the name in up to two big lines, centred in the bottom half.
    const lines = wrap(st.name, 15);
    const block = 20 + lines.length * 32, y0 = 120 + (120 - block) / 2;
    parts.push(`<g transform="translate(${f(LEFT)} ${f(TOP)}) scale(${PX.toFixed(4)})">`);
    parts.push(`<text x="120" y="${f(y0 + 17)}" class="num" fill="${col}">${String(st.n).padStart(2, "0")}</text>`);
    lines.forEach((line, i) => parts.push(`<text x="120" y="${f(y0 + 20 + 27 + i * 32)}" class="lab">${line}</text>`));
    parts.push(`</g>`);
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="${VIEW}">
<defs><filter id="glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="10"/></filter></defs>
<style>
  text { font-family: Menlo, monospace; text-anchor: middle; }
  .num { font-size: 20px; font-weight: bold; }
  .lab { font-size: 26px; font-weight: bold; fill: #e8e8e8; }
  .mini { font-size: 230px; font-weight: bold; }
</style>
<rect x="${LEFT}" y="${TOP}" width="${WIDTH}" height="${WIDTH}" fill="${BG}"/>
${parts.join("\n")}
</svg>`;
}

// ---- timeline ----
// The cube decodes full, opaque frames only, so every frame costs its whole size: keep the count low.
const DRAW = 32, HOLD = 6, FADE = 2; // frames; DELAY_CS below sets the speed
const ease = (t: number): number => 0.5 - 0.5 * Math.cos(Math.PI * t);
const frames: Frame[] = [];
for (let i = 0; i < DRAW; i++) frames.push({ upTo: total * ease(i / (DRAW - 1)), reveal: 1, pulse: 0 });
for (let i = 0; i < HOLD; i++) frames.push({ upTo: total, reveal: 1, pulse: Math.sin((Math.PI * i) / (HOLD - 1)) });
for (let i = 0; i < FADE; i++) frames.push({ upTo: total, reveal: 1 - (i + 1) / FADE, pulse: 0 });

const outDir = process.argv[2] ?? "out";
const frameDir = join(outDir, "frames");
mkdirSync(frameDir, { recursive: true });
frames.forEach((fr, i) => writeFileSync(join(frameDir, `f${String(i).padStart(3, "0")}.svg`), frameSvg(fr)));
writeFileSync(join(outDir, "still.svg"), frameSvg({ upTo: total, reveal: 1, pulse: 0.5 }));
console.log(`${frames.length} frames, path length ${total.toFixed(0)}, stations at ${stationS.map(s => s.toFixed(0)).join(", ")}`);

const gif = svgFramesToGif(frames.map(frameSvg), {
  size: SIZE, colours: SPIRAL_COLOURS, delayCs: Number(process.env["DELAY_CS"] ?? "25"),
  overlays: MINI ? [] : iconLayers(SIZE),
});
// The base GIF shows every service as fine; outages.ts recolours the icons from here.
if (!MINI) SERVICE_NAMES.forEach((_, i) => setOverlayColour(gif, SPIRAL_COLOURS, i, LEVEL_RGB.ok));
const out = join(outDir, MINI ? "spiral-mini.gif" : "spiral.gif");
writeFileSync(out, gif);
console.log(`${out}: ${(gif.length / 1024).toFixed(0)} KB`);
const limitKb = Number(process.env["GIF_MAX_KB"] ?? "280");
if (gif.length > limitKb * 1024) throw new Error(`GIF is ${(gif.length / 1024).toFixed(0)} KB, over the ${limitKb} KB that fits on the cube`);
