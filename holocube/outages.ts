// Outage watcher: polls the GitHub, Claude and OpenAI status pages and switches the cube between
// the spiral (all fine) and an alert screen (anything degraded). Run it every couple of minutes
// (see com.holocube.outages.plist). It only talks to the cube when the situation changes.
//
// Usage: node --experimental-strip-types outages.ts [--dry] [--force]
//   --dry    write alert.gif next to this file instead of touching the cube
//   --force  push even if nothing changed since the last run
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { cube, show, upload } from "./cube.ts";
import { svgFramesToGif } from "./gif.ts";

type Indicator = "none" | "minor" | "major" | "critical" | "unknown";
type Service = { readonly name: string; readonly url: string };
type Status = { readonly name: string; readonly indicator: Indicator; readonly incident: string | undefined };

const SERVICES: readonly Service[] = [
  { name: "GitHub", url: "https://www.githubstatus.com/api/v2/summary.json" },
  { name: "Claude", url: "https://status.claude.com/api/v2/summary.json" },
  { name: "OpenAI", url: "https://status.openai.com/api/v2/summary.json" },
];
const CALM_IMAGE = "spiral.gif", ALERT_IMAGE = "alert.gif";
const STATE_FILE = join(homedir(), ".holocube", "outages.json");

const RANK: Readonly<Record<Indicator, number>> = { unknown: 0, none: 0, minor: 1, major: 2, critical: 3 };
const WORD: Readonly<Record<Indicator, string>> = { unknown: "?", none: "ok", minor: "degraded", major: "outage", critical: "down" };
const COLOUR: Readonly<Record<Indicator, string>> = { unknown: "#555555", none: "#555555", minor: "#ffb020", major: "#ff3b30", critical: "#ff3b30" };

const isIndicator = (v: unknown): v is Indicator => v === "none" || v === "minor" || v === "major" || v === "critical";

/** Statuspage summary -> our Status. A page we cannot read counts as "unknown", never as an alert. */
async function fetchStatus(s: Service): Promise<Status> {
  try {
    const res = await fetch(s.url, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return { name: s.name, indicator: "unknown", incident: undefined };
    const j: unknown = await res.json();
    if (typeof j !== "object" || j === null) return { name: s.name, indicator: "unknown", incident: undefined };
    const status = "status" in j && typeof j.status === "object" && j.status !== null && "indicator" in j.status ? j.status.indicator : undefined;
    const incidents = "incidents" in j && Array.isArray(j.incidents) ? j.incidents : [];
    const first: unknown = incidents[0];
    const incident = typeof first === "object" && first !== null && "name" in first && typeof first.name === "string" ? first.name : undefined;
    return { name: s.name, indicator: isIndicator(status) ? status : "unknown", incident };
  } catch {
    return { name: s.name, indicator: "unknown", incident: undefined };
  }
}

const esc = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function wrap(text: string, max: number, maxLines: number): string[] {
  const lines: string[] = [];
  for (const word of text.split(/\s+/)) {
    const last = lines[lines.length - 1];
    if (last !== undefined && last.length + 1 + word.length <= max) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word.length > max ? `${word.slice(0, max - 1)}…` : word);
  }
  if (lines.length > maxLines) { lines.length = maxLines; lines[maxLines - 1] = `${(lines[maxLines - 1] ?? "").slice(0, max - 1)}…`; }
  return lines;
}

/** One alert frame; `blink` toggles the status dots so the screen visibly pulses. */
function alertSvg(statuses: readonly Status[], blink: boolean): string {
  const worst = statuses.reduce((a, b) => (RANK[b.indicator] > RANK[a.indicator] ? b : a));
  const head = COLOUR[worst.indicator];
  const parts: string[] = [];
  parts.push(`<text x="120" y="30" class="head" fill="${head}">${worst.indicator === "minor" ? "DEGRADED" : "OUTAGE"}</text>`);
  statuses.forEach((s, i) => {
    const y = 76 + i * 38, bad = RANK[s.indicator] > 0, col = COLOUR[s.indicator];
    if (bad) parts.push(`<circle cx="18" cy="${y - 9}" r="7" fill="${col}" opacity="${blink ? 1 : 0.25}"/>`);
    parts.push(`<text x="32" y="${y}" class="svc" fill="${bad ? "#ffffff" : "#5a5a5a"}">${esc(s.name)}</text>`);
    parts.push(`<text x="228" y="${y}" class="st" fill="${col}">${WORD[s.indicator]}</text>`);
  });
  const lines = worst.incident === undefined ? [] : wrap(worst.incident, 21, 3);
  lines.forEach((line, i) => parts.push(`<text x="120" y="${186 + i * 20}" class="inc">${esc(line)}</text>`));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240" viewBox="0 0 240 240">
<style>
  text { font-family: Menlo, monospace; font-weight: bold; }
  .head { font-size: 20px; letter-spacing: 5px; text-anchor: middle; }
  .svc { font-size: 25px; }
  .st { font-size: 17px; text-anchor: end; }
  .inc { font-size: 17px; font-weight: normal; fill: #d8d8d8; text-anchor: middle; }
</style>
<rect width="240" height="240" fill="#000000"/>
<line x1="12" x2="228" y1="44" y2="44" stroke="${head}" stroke-width="1.5" opacity=".6"/>
<line x1="12" x2="228" y1="160" y2="160" stroke="${head}" stroke-width="1.5" opacity=".6"/>
${parts.join("\n")}
</svg>`;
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
  const statuses = await Promise.all(SERVICES.map(fetchStatus));
  const alerting = statuses.some(s => RANK[s.indicator] > 0);
  const key = JSON.stringify(statuses.map(s => [s.name, RANK[s.indicator] > 0 ? s.indicator : "ok", RANK[s.indicator] > 0 ? s.incident : null]));
  const summary = statuses.map(s => `${s.name}=${s.indicator}`).join(" ");

  if (dry) {
    const gif = svgFramesToGif([alertSvg(statuses, true), alertSvg(statuses, false)], { size: 240, colours: 16, delayCs: 70 });
    writeFileSync(join(import.meta.dirname, ALERT_IMAGE), gif);
    console.log(`${summary} -> wrote ${ALERT_IMAGE} (${(gif.length / 1024).toFixed(0)} KB), cube untouched`);
    return;
  }
  if (!force && readState()?.key === key) { console.log(`${summary} -> unchanged`); return; }

  const c = cube();
  if (alerting) {
    const gif = svgFramesToGif([alertSvg(statuses, true), alertSvg(statuses, false)], { size: 240, colours: 16, delayCs: 70 });
    await upload(c, ALERT_IMAGE, gif);
    await show(c, ALERT_IMAGE);
  } else {
    await show(c, CALM_IMAGE);
  }
  mkdirSync(join(homedir(), ".holocube"), { recursive: true });
  writeFileSync(STATE_FILE, JSON.stringify({ key } satisfies State));
  console.log(`${new Date().toISOString()} ${summary} -> cube shows ${alerting ? ALERT_IMAGE : CALM_IMAGE}`);
}

await main();
