// The HelloCubic-Lite's HTTP API (stock firmware V7.x), as used by its own web pages.
// Album images live in /image/; the cube shows one at a time in theme 2 ("Photo Album").

import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export type Cube = { readonly host: string };

export const cube = (host: string = process.env["CUBE_HOST"] ?? "192.168.50.13"): Cube => ({ host });

async function get(c: Cube, path: string): Promise<string> {
  const res = await fetch(`http://${c.host}${path}`, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return res.text();
}

const imagePath = (name: string): string => `/image//${name}`; // the cube's own pages use the double slash

/** Delete /image/<name>. Harmless when it is not there. */
export async function remove(c: Cube, name: string): Promise<void> {
  await get(c, `/delete?file=${encodeURIComponent(imagePath(name))}`);
}

/** Replace /image/<name> with `gif` (the cube refuses to overwrite, so delete first). */
export async function upload(c: Cube, name: string, gif: Buffer): Promise<void> {
  await remove(c, name);
  // The cube answers uploads with two Content-Length headers, which Node's fetch rejects; curl copes.
  const dir = mkdtempSync(join(tmpdir(), "holocube-up-"));
  try {
    const file = join(dir, name);
    writeFileSync(file, gif);
    const code = execFileSync("curl", ["-s", "-m", "60", "-o", "/dev/null", "-w", "%{http_code}",
      "-F", `image=@${file};filename=${name};type=image/gif`, `http://${c.host}/doUpload?dir=/image/`], { encoding: "utf8" });
    if (code !== "200") throw new Error(`upload ${name}: HTTP ${code}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Show /image/<name> full screen. */
export async function show(c: Cube, name: string): Promise<void> {
  await get(c, "/set?theme=2");
  const ok = await get(c, `/set?img=${encodeURIComponent(imagePath(name))}`);
  if (ok.trim() !== "OK") throw new Error(`show ${name}: cube said ${ok.trim()}`);
}

export async function freeBytes(c: Cube): Promise<number> {
  const j: unknown = JSON.parse(await get(c, "/space.json"));
  if (typeof j !== "object" || j === null || !("free" in j) || typeof j.free !== "number") throw new Error("bad space.json");
  return j.free;
}
