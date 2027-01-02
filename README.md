# Terminal Velocity

A game in development, built with AI assistance: a Three.js open-world driving and walking
game in a Stockholm generated from OpenStreetMap data.

One Three.js scene renders everything: ground, water, parks, roads, buildings with
procedural facades, street furniture, vegetation, lighting, signalised junctions, vehicles
and the camera. React is a thin DOM overlay for the HUD and renders no 3D.

## Run

```bash
scripts/bootstrap.sh   # installs pnpm, deps and Playwright's browser; ends with pnpm doctor
```

Needs Node 22.12+ (or 20.19+). Re-running the bootstrap is cheap.

## Controls

You play as one of four characters, with a chase camera behind whatever you are. Drag the view (mouse
or touch look pad) to look around; it swings back behind you a moment after you let go.

| Key | Does |
| --- | --- |
| `X` | Wake up on the bus, from the start screen |
| `W` `A` `S` `D` / arrows | Walk, drive, fly, or move the freecam |
| `Shift` | Run / boost / airplane throttle / helicopter dash |
| `Space` | Jump; helicopter up; car and airplane brake; freecam rise |
| `Q` | Freecam drop |
| `E` | Get in or out of a vehicle, talk, listen |
| `N` | Spawn a vehicle: a car, helicopter, airplane, boat or horse |
| `B` | Get off the bus, or open the bus route planner |
| `C` | Cycle camera: chase, cinematic, freecam |
| `O` / `P` | World inspector / performance overlay |
| `Z` | Show or hide the HUD; the `–` button opens its menu |

Vehicles play an entry animation with swinging doors, and leaving a moving one carries its
momentum. On touch devices a stick sits bottom left, the right half of the screen is a look
pad, and context-labelled buttons sit bottom right. The **World** panel sets camera, time of
day (which drives shadows, fog, street lights and headlights), render quality and layers.

## Where the world comes from

Public OpenFreeMap vector tiles, decoded in the browser with no API token, in a Web Worker.
Tiles for the shipped areas are committed under `vendor/worldcache/` and read before the
network (`pnpm prefetch:world` refreshes them). Everything normalizes into one `WorldData`
model (`src/world/types.ts`) before rendering. MapLibre is used only as a tile source,
except in the teleport and bus-planner overlays, which load it on demand.

Assembly is sliced across frames behind a loading curtain whose progress bar tracks real
geometry work. Failed tiles are skipped; only a total outage shows the retry screen.

## Verify

```bash
pnpm check      # lint + typecheck + Vitest, the fast gate
pnpm test:all   # check + Playwright end-to-end, the full gate
```

`pnpm test:e2e` starts its own dev server. To use a different Chromium, set
`TERMINALVELOCITY_E2E_CHROMIUM` (and optionally `TERMINALVELOCITY_E2E_CHROMIUM_ARGS`); `pnpm doctor` suggests it
when the pinned browser is missing. Full command list: [`AGENTS.md`](AGENTS.md#quick-reference).

## Deploy

Vercel builds and hosts the game from this repository: pushes to `main` go to production,
other branches and pull requests get preview deployments. The configuration is
[`vercel.json`](vercel.json) (build command `pnpm run build:release`, output `dist/`, cache
headers, no SPA rewrite); see "Deploying" in [`AGENTS.md`](AGENTS.md#deploying).

## Working with AI agents

Prefix commands with [`rtk`](https://github.com/rtk-ai/rtk), a CLI proxy that trims
verbose `pnpm`, `vitest`, `playwright`, `git` and `eslint` output and passes anything else
through unchanged. Project filters live in [`.rtk/filters.toml`](.rtk/filters.toml).

```bash
curl -fsSL https://raw.githubusercontent.com/rtk-ai/rtk/master/install.sh | sh
rtk pnpm test:all
```

## Project layout

`src/world/` builds the world from data, `src/game/` plays in it, `src/ui/` is the React
HUD. See [`docs/README.md`](docs/README.md) for the map, [`AGENTS.md`](AGENTS.md) for how to
work here, [`docs/progress/`](docs/progress/README.md) for what is built and
[`docs/todo/`](docs/todo/README.md) for what is not.

Map data © OpenStreetMap contributors, served under OpenFreeMap's terms. Ground elevation
© [Mapterhorn](https://mapterhorn.com/attribution) and the open terrain models it is built
from (in Sweden, Lantmäteriet's). All rendered geometry is generated locally from them.

## Screenshots

| | |
| --- | --- |
| ![Gamla Stan on foot, chase camera, noon](docs/sc1.jpg) | ![Sergels Torg in a 90s car, chase camera, dusk](docs/sc2.jpg) |
| ![Djurgården in a helicopter, cinematic camera, morning](docs/sc3.jpg) | ![Sickla in a Winnebago, freecam, night](docs/sc4.jpg) |

Regenerate them with [`scripts/screenshots.sh`](scripts/screenshots.sh) (800×600, software WebGL, a few minutes per shot).
