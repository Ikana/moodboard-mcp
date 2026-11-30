// Outage watcher: polls the GitHub, Claude and OpenAI status pages and shows each as a small icon
// under the spiral: dim grey while fine, amber for a minor incident, red for an outage. Run it every
// couple of minutes (cron or launchd). It only talks to the cube when an icon's colour changes.
//
// No rendering happens here. spiral.gif next to this file is the base (built by spiral.ts, all
// icons grey); each icon owns two palette slots, so a status change rewrites a few bytes of the
// colour table and re-uploads. Needs only Node 22 and curl.
//
// Usage: node --experimental-strip-types outages.ts [--dry] [--force]
//   --dry    write spiral-status.gif next to this file instead of touching the cube
//   --force  push even if nothing changed since the last run
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { cube, remove, show, upload } from "./cube.ts";
import { setOverlayColour } from "./gif.ts";
import { LEVEL_RGB, SERVICE_NAMES, SPIRAL_COLOURS, type Level, type ServiceName } from "./icons.ts";

type Indicator = "none" | "minor" | "major" | "critical";
type Status = { readonly name: ServiceName; readonly indicator: Indicator | "unknown" };

const URLS: Readonly<Record<ServiceName, string>> = {
  GitHub: "https://www.githubstatus.com/api/v2/summary.json",
  Claude: "https://status.claude.com/api/v2/summary.json",
  OpenAI: "https://status.openai.com/api/v2/summary.json",
};
const IMAGE = "spiral.gif";
const LEGACY_ALERT = "alert.gif"; // the old full-screen alert; deleted from the cube to free space
const STATE_FILE = join(homedir(), ".holocube", "outages.json");

const LEVEL: Readonly<Record<Status["indicator"], Level>> = { unknown: "ok", none: "ok", minor: "minor", major: "major", critical: "major" };

const isIndicator = (v: unknown): v is Indicator => v === "none" || v === "minor" || v === "major" || v === "critical";

/** Statuspage summary -> indicator. A page we cannot read is "unknown", which shows as fine. */
async function fetchStatus(name: ServiceName): Promise<Status> {
  try {
    const res = await fetch(URLS[name], { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return { name, indicator: "unknown" };
    const j: unknown = await res.json();
    const status = typeof j === "object" && j !== null && "status" in j && typeof j.status === "object" && j.status !== null && "indicator" in j.status ? j.status.indicator : undefined;
    return { name, indicator: isIndicator(status) ? status : "unknown" };
  } catch {
    return { name, indicator: "unknown" };
  }
}

/** The base spiral with each icon coloured by its service's level. */
function paint(levels: readonly Level[]): Buffer {
  const gif = readFileSync(join(import.meta.dirname, IMAGE));
  levels.forEach((level, i) => setOverlayColour(gif, SPIRAL_COLOURS, i, LEVEL_RGB[level]));
  return gif;
}

type State = { readonly key: string };
function readState(): State | undefined {
  try {
    const j: unknown = JSON.parse(readFileSync(STATE_FILE, "utf8"));
    return typeof j === "object" && j !== null && "key" in j && typeof j.key === "string" ? { key: j.key } : undefined;
  } catch {
    return undefined;
  }
}

async function main(): Promise<void> {
  const dry = process.argv.includes("--dry"), force = process.argv.includes("--force");
  const statuses = await Promise.all(SERVICE_NAMES.map(fetchStatus));
  const levels = statuses.map(s => LEVEL[s.indicator]);
  const key = `icons:${levels.join(",")}`;
  const summary = statuses.map(s => `${s.name}=${s.indicator}`).join(" ");

  if (dry) {
    const out = join(import.meta.dirname, "spiral-status.gif");
    writeFileSync(out, paint(levels));
    console.log(`${summary} -> wrote ${out}, cube untouched`);
    return;
  }
  if (!force && readState()?.key === key) { console.log(`${summary} -> unchanged`); return; }

  const c = cube();
  await remove(c, LEGACY_ALERT);
  await upload(c, IMAGE, paint(levels));
  await show(c, IMAGE);
  mkdirSync(join(homedir(), ".holocube"), { recursive: true });
  writeFileSync(STATE_FILE, JSON.stringify({ key } satisfies State));
  console.log(`${new Date().toISOString()} ${summary} -> icons ${levels.join(",")}`);
}

await main();
