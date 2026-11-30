// SVG frames -> a GIF the HelloCubic-Lite can play.
//
// The cube's decoder is picky. It ignores per-frame (local) colour tables and draws transparent
// pixels in the transparent index's palette colour, so ffmpeg's own GIF output shows up green.
// We let ffmpeg choose one shared palette (pal8), then write the GIF ourselves: one global colour
// table with black at index 0, full opaque frames, no local tables, no transparency.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export type GifOptions = {
  readonly size: number;
  /** Power of two, at most 256. Fewer colours, smaller file. */
  readonly colours: 2 | 4 | 8 | 16 | 32 | 64 | 128 | 256;
  /** Per-frame delay in centiseconds. */
  readonly delayCs: number;
};

type Rgb = readonly [number, number, number];

export function svgFramesToGif(svgs: readonly string[], opts: GifOptions): Buffer {
  if (svgs.length === 0) throw new Error("no frames");
  const work = mkdtempSync(join(tmpdir(), "holocube-"));
  try {
    svgs.forEach((svg, i) => {
      const base = join(work, `f${String(i).padStart(3, "0")}`);
      writeFileSync(`${base}.svg`, svg);
      execFileSync("rsvg-convert", ["-w", String(opts.size), "-h", String(opts.size), "-o", `${base}.png`, `${base}.svg`]);
    });
    const raw = execFileSync("ffmpeg", ["-loglevel", "error", "-i", join(work, "f%03d.png"),
      "-filter_complex", `[0]split[a][b];[a]palettegen=max_colors=${opts.colours}:stats_mode=full:reserve_transparent=0[p];[b][p]paletteuse=dither=none`,
      "-f", "rawvideo", "-pix_fmt", "pal8", "-"], { maxBuffer: 1 << 28 });
    return encode(raw, svgs.length, opts);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/** `raw` is ffmpeg pal8 rawvideo: per frame, size² indices then 256 native-endian 0xAARRGGBB entries. */
function encode(raw: Buffer, frameCount: number, opts: GifOptions): Buffer {
  const pixels = opts.size * opts.size, frameBytes = pixels + 1024;
  if (raw.length !== frameBytes * frameCount) throw new Error(`unexpected pal8 size ${raw.length}`);

  const fullPal: Rgb[] = Array.from({ length: 256 }, (_, i) => {
    const v = raw.readUInt32LE(pixels + i * 4);
    return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
  });
  const used = new Set<number>();
  for (let f = 0; f < frameCount; f++) for (let i = 0; i < pixels; i++) used.add(raw[f * frameBytes + i] ?? 0);
  if (used.size > opts.colours) throw new Error(`${used.size} colours used, expected at most ${opts.colours}`);

  // Darkest colour first, and force it to pure black: the background lands on index 0,
  // as in the GIFs that ship with the cube.
  const lum = (c: Rgb): number => c[0] + c[1] + c[2];
  const order = [...used].sort((a, b) => lum(fullPal[a] ?? [0, 0, 0]) - lum(fullPal[b] ?? [0, 0, 0]));
  const remap = new Uint8Array(256);
  order.forEach((old, i) => { remap[old] = i; });
  const pal: Rgb[] = Array.from({ length: opts.colours }, (_, i) => fullPal[order[i] ?? -1] ?? [0, 0, 0]);
  pal[0] = [0, 0, 0];

  const out: number[] = [];
  const u16 = (n: number): void => { out.push(n & 255, (n >> 8) & 255); };
  const tableBits = Math.log2(opts.colours) - 1;
  out.push(...Buffer.from("GIF89a", "ascii"));
  u16(opts.size); u16(opts.size);
  out.push(0x80 | (tableBits << 4) | tableBits, 0, 0); // global table, background index 0
  for (const c of pal) out.push(c[0], c[1], c[2]);
  out.push(0x21, 0xff, 11, ...Buffer.from("NETSCAPE2.0", "ascii"), 3, 1, 0, 0, 0); // loop forever
  const minCode = Math.max(2, Math.log2(opts.colours));
  for (let f = 0; f < frameCount; f++) {
    out.push(0x21, 0xf9, 4, 0x04, opts.delayCs & 255, (opts.delayCs >> 8) & 255, 0, 0); // leave in place, opaque
    out.push(0x2c); u16(0); u16(0); u16(opts.size); u16(opts.size); out.push(0); // full frame, no local table
    const idx = new Uint8Array(pixels);
    for (let i = 0; i < pixels; i++) idx[i] = remap[raw[f * frameBytes + i] ?? 0] ?? 0;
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
