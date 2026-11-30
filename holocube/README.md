# holocube

The creative-process spiral and an outage alert for a GeekMagic HelloCubic-Lite (240x240, stock firmware V7.x), on the home network.

Needs Node 22 (`--experimental-strip-types`), `rsvg-convert` and `ffmpeg` (Homebrew).

- `spiral.ts`: renders the animated 9-step spiral to `spiral.gif` (`MINI=1` for the 80x80 weather-screen version).
- `outages.ts`: polls the GitHub, Claude and OpenAI status pages. The cube shows `spiral.gif` while everything is fine and an alert screen while any of them reports an incident. It only talks to the cube when the situation changes. `--dry` writes `alert.gif` locally; `--force` pushes even if unchanged.
- `com.holocube.outages.plist`: launchd agent that runs the watcher every 2 minutes (install steps inside).
- `gif.ts`: GIF writer the cube can decode (one global palette with black first, full opaque frames). ffmpeg's own GIFs show as green on the cube.
- `cube.ts`: the cube's HTTP API (upload, show, free space). Set `CUBE_HOST` if its IP changes.
