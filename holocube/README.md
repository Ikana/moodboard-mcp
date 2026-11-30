# holocube

The creative-process spiral, with GitHub/Claude/OpenAI status icons, for a GeekMagic HelloCubic-Lite (240x240, stock firmware V7.x), on the home network.

Needs Node 22 (`--experimental-strip-types`) and `rsvg-convert` (`librsvg2-bin` on Debian, `librsvg` on Homebrew). No other packages.

**Where it runs:** on the Pi-hole (Raspberry Pi, 192.168.50.17) from `~/holocube`, with Node in `~/.local/node` and this crontab line:

```
*/2 * * * * cd $HOME/holocube && $HOME/.local/node/bin/node --experimental-strip-types --no-warnings outages.ts >> $HOME/.holocube/outages.log 2>&1
```

To update it, copy the `.ts` files to `~/holocube` on the Pi.

- `spiral.ts`: renders the animated 9-step spiral, full width, with the three status icons in a column at its left and the step number and name filling the bottom half (`MINI=1` for the 80x80 weather-screen version, no icons). Run `node --experimental-strip-types spiral.ts <dir>` and copy `<dir>/spiral.gif` here: the committed `spiral.gif` is the watcher's base image.
- `icons.ts`: the icon artwork, its placement and the colour per status level.
- `outages.ts`: polls the GitHub, Claude and OpenAI status pages and colours each icon (dim grey fine, amber minor, red outage) by rewriting the palette slots of the base `spiral.gif`, then uploads it. No rendering, so it needs only Node and curl. It only talks to the cube when a colour changes. `--dry` writes `spiral-status.gif` locally; `--force` pushes even if unchanged.
- `com.holocube.outages.plist`: launchd agent to run the watcher on a Mac instead (install steps inside). Not installed.
- `gif.ts`: SVG frames to a GIF the cube can decode: decodes rsvg's PNGs, picks one palette by median cut, writes one global colour table with black first and full opaque frames. ffmpeg's own GIFs show as green on the cube.
- `cube.ts`: the cube's HTTP API (upload, show, free space). Set `CUBE_HOST` if its IP changes.
