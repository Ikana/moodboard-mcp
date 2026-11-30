// SVG frames -> a GIF the HelloCubic-Lite can play.
//
// The cube's decoder is picky. It ignores per-frame (local) colour tables and draws transparent
// pixels in the transparent index's palette colour, so ffmpeg's own GIF output shows up green.
// So we do it all here: rsvg-convert rasterises each SVG to PNG, we decode the PNGs, pick one
// shared palette by median cut, and write one global colour table with black at index 0, full
// opaque frames, no local tables, no transparency. Only rsvg-convert is needed (no ffmpeg), so this
// also runs on the Pi-hole's Debian 11.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inflateSync } from "node:zlib";

export type GifOptions = {
  readonly size: number;
  /** Power of two, at most 256. Fewer colours, smaller file. */
  readonly colours: 2 | 4 | 8 | 16 | 32 | 64 | 128 | 256;
  /** Per-frame delay in centiseconds. */
  readonly delayCs: number;
  /**
   * Static white-on-black SVG layers stamped over every frame, each in two reserved palette slots
   * of its own (solid and anti-aliased edge) after the `colours` the frames use. Recolour them
   * later with setOverlayColour, without re-rendering. The frames should be black where they draw.
   */
  readonly overlays?: readonly string[];
};

/** Palette index of overlay `layer`'s solid (edge = false) or edge slot. */
export const overlaySlot = (colours: number, layer: number, edge: boolean): number => colours + layer * 2 + (edge ? 1 : 0);

/** Rewrite one overlay's two palette entries in place. The edge slot gets half the brightness. */
export function setOverlayColour(gif: Buffer, colours: number, layer: number, rgb: Rgb): void {
  const flags = gif[10] ?? 0;
  if (gif.toString("ascii", 0, 6) !== "GIF89a" || (flags & 0x80) === 0) throw new Error("not one of our GIFs");
  const tableSize = 2 << (flags & 7);
  for (const edge of [false, true]) {
    const idx = overlaySlot(colours, layer, edge);
    if (idx >= tableSize) throw new Error(`overlay ${layer} is outside the ${tableSize}-colour table`);
    const k = edge ? 0.5 : 1;
    rgb.forEach((v, c) => { gif[13 + idx * 3 + c] = Math.round(v * k); });
  }
}

export type Rgb = readonly [number, number, number];

export function svgFramesToGif(svgs: readonly string[], opts: GifOptions): Buffer {
  if (svgs.length === 0) throw new Error("no frames");
  const work = mkdtempSync(join(tmpdir(), "holocube-"));
  try {
    const raster = (svg: string, name: string): Uint8Array => {
      const base = join(work, name);
      writeFileSync(`${base}.svg`, svg);
      execFileSync("rsvg-convert", ["-w", String(opts.size), "-h", String(opts.size), "-b", "#000000", "-o", `${base}.png`, `${base}.svg`]);
      return decodePng(readFileSync(`${base}.png`), opts.size);
    };
    const frames = svgs.map((svg, i) => raster(svg, `f${String(i).padStart(3, "0")}`));
    const layers = (opts.overlays ?? []).map((svg, i) => raster(svg, `o${i}`));
    return encode(frames, opts, layers);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/** RGB pixels (3 bytes each) of an 8-bit RGB/RGBA, non-interlaced PNG, as rsvg-convert writes them. */
function decodePng(png: Buffer, size: number): Uint8Array {
  let o = 8, w = 0, h = 0, channels = 0;
  const idat: Buffer[] = [];
  while (o < png.length) {
    const len = png.readUInt32BE(o), type = png.toString("ascii", o + 4, o + 8), body = png.subarray(o + 8, o + 8 + len);
    if (type === "IHDR") {
      w = body.readUInt32BE(0); h = body.readUInt32BE(4);
      const depth = body[8], colourType = body[9], interlace = body[12];
      if (depth !== 8 || interlace !== 0 || (colourType !== 2 && colourType !== 6)) throw new Error("unsupported PNG");
      channels = colourType === 6 ? 4 : 3;
    } else if (type === "IDAT") idat.push(body);
    o += 12 + len;
  }
  if (w !== size || h !== size) throw new Error(`PNG is ${w}x${h}, expected ${size}`);
  const data = inflateSync(Buffer.concat(idat)), stride = w * channels;
  const cur = new Uint8Array(stride), prev = new Uint8Array(stride), out = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    const filter = data[y * (stride + 1)] ?? 0, row = data.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? (cur[x - channels] ?? 0) : 0, b = prev[x] ?? 0, c = x >= channels ? (prev[x - channels] ?? 0) : 0;
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      const pred = filter === 1 ? a : filter === 2 ? b : filter === 3 ? (a + b) >> 1 : filter === 4 ? (pa <= pb && pa <= pc ? a : pb <= pc ? b : c) : 0;
      cur[x] = ((row[x] ?? 0) + pred) & 255;
    }
    for (let x = 0; x < w; x++) for (let k = 0; k < 3; k++) out[(y * w + x) * 3 + k] = cur[x * channels + k] ?? 0;
    prev.set(cur);
  }
  return out;
}

/** Median cut over the colour histogram of all frames: `n` colours, each the weighted mean of its box. */
function medianCut(frames: readonly Uint8Array[], n: number): Rgb[] {
  const counts = new Map<number, number>();
  for (const f of frames) for (let i = 0; i < f.length; i += 3) {
    const key = ((f[i] ?? 0) << 16) | ((f[i + 1] ?? 0) << 8) | (f[i + 2] ?? 0);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  type Entry = { readonly c: Rgb; readonly w: number };
  let boxes: Entry[][] = [[...counts].map(([k, w]): Entry => ({ c: [(k >> 16) & 255, (k >> 8) & 255, k & 255], w }))];
  const spread = (box: readonly Entry[], ch: 0 | 1 | 2): number => {
    let lo = 255, hi = 0;
    for (const e of box) { lo = Math.min(lo, e.c[ch]); hi = Math.max(hi, e.c[ch]); }
    return hi - lo;
  };
  while (boxes.length < n) {
    // Split the box with the widest weighted spread at its weighted median.
    let best = -1, bestScore = 0, bestCh: 0 | 1 | 2 = 0;
    boxes.forEach((box, i) => {
      if (box.length < 2) return;
      const weight = box.reduce((s, e) => s + e.w, 0);
      for (const ch of [0, 1, 2] as const) { const score = spread(box, ch) * Math.sqrt(weight); if (score > bestScore) { bestScore = score; best = i; bestCh = ch; } }
    });
    const box = boxes[best];
    if (box === undefined) break;
    const sorted = [...box].sort((a, b) => a.c[bestCh] - b.c[bestCh]);
    const half = sorted.reduce((s, e) => s + e.w, 0) / 2;
    let acc = 0, cut = 1;
    for (let i = 0; i < sorted.length - 1; i++) { acc += sorted[i]?.w ?? 0; if (acc >= half) { cut = i + 1; break; } }
    boxes = [...boxes.slice(0, best), sorted.slice(0, cut), sorted.slice(cut), ...boxes.slice(best + 1)];
  }
  return boxes.map(box => {
    const weight = box.reduce((s, e) => s + e.w, 0) || 1;
    const mean = (ch: 0 | 1 | 2): number => Math.round(box.reduce((s, e) => s + e.c[ch] * e.w, 0) / weight);
    return [mean(0), mean(1), mean(2)];
  });
}

function encode(frames: readonly Uint8Array[], opts: GifOptions, layers: readonly Uint8Array[]): Buffer {
  const pixels = opts.size * opts.size;
  // Darkest colour first, forced to pure black: the background lands on index 0, as in the GIFs
  // that ship with the cube.
  const lum = (c: Rgb): number => c[0] + c[1] + c[2];
  const pal = medianCut(frames, opts.colours).sort((a, b) => lum(a) - lum(b));
  while (pal.length < opts.colours) pal.push([0, 0, 0]);
  pal[0] = [0, 0, 0];
  const frameColours = pal.length;
  // Overlay slots follow the frame colours; the table grows to the next power of two.
  let tableSize = opts.colours;
  while (tableSize < opts.colours + layers.length * 2) tableSize *= 2;
  if (tableSize > 256) throw new Error("too many overlays for a 256-colour table");
  while (pal.length < tableSize) pal.push([0, 0, 0]);
  layers.forEach((_, l) => { pal[overlaySlot(opts.colours, l, false)] = [255, 255, 255]; pal[overlaySlot(opts.colours, l, true)] = [128, 128, 128]; });
  // Per pixel: the overlay slot that claims it, if any (strong coverage solid, faint coverage edge).
  const stamp = new Int16Array(pixels).fill(-1);
  layers.forEach((rgb, l) => {
    for (let i = 0; i < pixels; i++) {
      const v = rgb[i * 3] ?? 0;
      if (v >= 150) stamp[i] = overlaySlot(opts.colours, l, false);
      else if (v >= 50 && stamp[i] === -1) stamp[i] = overlaySlot(opts.colours, l, true);
    }
  });
  const cache = new Map<number, number>();
  const nearest = (r: number, g: number, b: number): number => {
    const key = (r << 16) | (g << 8) | b, hit = cache.get(key);
    if (hit !== undefined) return hit;
    let best = 0, bestD = Infinity;
    pal.slice(0, frameColours).forEach((c, i) => { const d = (c[0] - r) ** 2 + (c[1] - g) ** 2 + (c[2] - b) ** 2; if (d < bestD) { bestD = d; best = i; } });
    cache.set(key, best);
    return best;
  };

  const out: number[] = [];
  const u16 = (n: number): void => { out.push(n & 255, (n >> 8) & 255); };
  const tableBits = Math.log2(tableSize) - 1;
  out.push(...Buffer.from("GIF89a", "ascii"));
  u16(opts.size); u16(opts.size);
  out.push(0x80 | (tableBits << 4) | tableBits, 0, 0); // global table, background index 0
  for (const c of pal) out.push(c[0], c[1], c[2]);
  out.push(0x21, 0xff, 11, ...Buffer.from("NETSCAPE2.0", "ascii"), 3, 1, 0, 0, 0); // loop forever
  const minCode = Math.max(2, Math.log2(tableSize));
  for (const frame of frames) {
    out.push(0x21, 0xf9, 4, 0x04, opts.delayCs & 255, (opts.delayCs >> 8) & 255, 0, 0); // leave in place, opaque
    out.push(0x2c); u16(0); u16(0); u16(opts.size); u16(opts.size); out.push(0); // full frame, no local table
    const idx = new Uint8Array(pixels);
    for (let i = 0; i < pixels; i++) {
      const slot = stamp[i] ?? -1;
      idx[i] = slot >= 0 ? slot : nearest(frame[i * 3] ?? 0, frame[i * 3 + 1] ?? 0, frame[i * 3 + 2] ?? 0);
    }
    const data = lzw(idx, minCode);
    out.push(minCode);
    for (let o = 0; o < data.length; o += 255) { const chunk = data.slice(o, o + 255); out.push(chunk.length, ...chunk); }
    out.push(0);
  }
  out.push(0x3b);
  return Buffer.from(out);
}

/** GIF LZW: variable-width codes packed LSB-first. */
function lzw(indices: Uint8Array, minCode: number): number[] {
  const clear = 1 << minCode, eoi = clear + 1;
  const out: number[] = [];
  let acc = 0, nbits = 0, width = minCode + 1, next = eoi + 1;
  const emit = (code: number): void => {
    acc |= code << nbits; nbits += width;
    while (nbits >= 8) { out.push(acc & 255); acc >>>= 8; nbits -= 8; }
  };
  let dict = new Map<number, number>();
  emit(clear);
  let prefix = indices[0] ?? 0;
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i] ?? 0, key = prefix * 256 + k;
    const hit = dict.get(key);
    if (hit !== undefined) { prefix = hit; continue; }
    emit(prefix);
    if (next < 4096) {
      dict.set(key, next++);
      if (next > 1 << width && width < 12) width++;
    } else {
      emit(clear);
      dict = new Map(); next = eoi + 1; width = minCode + 1;
    }
    prefix = k;
  }
  emit(prefix); emit(eoi);
  if (nbits > 0) out.push(acc & 255);
  return out;
}
