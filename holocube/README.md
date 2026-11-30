# holocube

The creative-process spiral and an outage alert for a GeekMagic HelloCubic-Lite (240x240, stock firmware V7.x), on the home network.

Needs Node 22 (`--experimental-strip-types`) and `rsvg-convert` (`librsvg2-bin` on Debian, `librsvg` on Homebrew). No other packages.

**Where it runs:** on the Pi-hole (Raspberry Pi, 192.168.50.17) from `~/holocube`, with Node in `~/.local/node` and this crontab line:

```
*/2 * * * * cd $HOME/holocube && $HOME/.local/node/bin/node --experimental-strip-types --no-warnings outages.ts >> $HOME/.holocube/outages.log 2>&1
```

To update it, copy the `.ts` files to `~/holocube` on the Pi.

- `spiral.ts`: renders the animated 9-step spiral to `spiral.gif` (`MINI=1` for the 80x80 weather-screen version).
- `outages.ts`: polls the GitHub, Claude and OpenAI status pages. The cube shows `spiral.gif` while everything is fine and an alert screen while any of them reports an incident. It only talks to the cube when the situation changes. `--dry` writes `alert.gif` locally; `--force` pushes even if unchanged.
- `com.holocube.outages.plist`: launchd agent to run the watcher on a Mac instead (install steps inside). Not installed.
- `gif.ts`: SVG frames to a GIF the cube can decode: decodes rsvg's PNGs, picks one palette by median cut, writes one global colour table with black first and full opaque frames. ffmpeg's own GIFs show as green on the cube.
- `cube.ts`: the cube's HTTP API (upload, show, free space). Set `CUBE_HOST` if its IP changes.
