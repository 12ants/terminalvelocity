
# Onana

A game in development, built with AI assistance: a Three.js open-world driving, riding and
walking game in a Stockholm generated from OpenStreetMap data. Split from the `nacka`
repository on 2026-10-28 to focus on world generation and the game itself.

One Three.js scene renders everything: ground, water, parks, roads, buildings with
procedural facades, street furniture, vegetation, lighting, signalised junctions, vehicles
and the camera. React is a thin DOM overlay for the HUD and renders no 3D.

The game **opens mid-journey** on a bus heading west from Nacka toward Ryssbergen, on a
route planned at startup from live road data. A start screen over that film asks how to
play: **Wake up** (or **X**) rides the bus, and **B** later brakes it and lets you off at the
kerb; **Walk**, **Drive** and **Fly** step off at once, on foot, in a sedan or in a
helicopter.

![The route from above](docs/screenshot-city.png)

## Run

```bash
scripts/bootstrap.sh   # installs pnpm, deps and Playwright's browser; ends with pnpm doctor
pnpm dev               # http://127.0.0.1:7777/
```

Needs Node 22.12+ (or 20.19+). Re-running the bootstrap is cheap.

## Controls

You play as the boxman, with a chase camera behind whatever you are. Drag the view (mouse
or touch look pad) to look around; it swings back behind you a moment after you let go.

| Key | Does |
| --- | --- |
| `X` | Wake up on the bus, from the start screen |
| `W` `A` `S` `D` / arrows | Walk, drive, fly, or move the freecam |
| `Shift` | Run / boost / airplane throttle / helicopter dash |
| `Space` | Jump; helicopter up; sedan and airplane brake; freecam rise |
| `Q` | Freecam drop |
| `E` | Get in or out of a vehicle, talk, listen |
| `N` | Spawn a vehicle: car, sedan, helicopter or airplane |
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
`NACKA_E2E_CHROMIUM` (and optionally `NACKA_E2E_CHROMIUM_ARGS`); `pnpm doctor` suggests it
when the pinned browser is missing. Full command list: [`AGENTS.md`](AGENTS.md#quick-reference).

## Deploy

A static build on Cloudflare at <https://onana.12ants.workers.dev>, deployed on every push
to `main` by Workers Builds. By hand: `pnpm release:preview` (preview version) or
`pnpm release` (everyone), after `pnpm exec wrangler login` or with a
`CLOUDFLARE_API_TOKEN`. See [`AGENTS.md`](AGENTS.md#deploying).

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
work here, [`docs/PROGRESS.md`](docs/PROGRESS.md) for what is built and
[`docs/todo/`](docs/todo/README.md) for what is not.

Map data © OpenStreetMap contributors, served under OpenFreeMap's terms. Ground elevation
© [Mapterhorn](https://mapterhorn.com/attribution) and the open terrain models it is built
from (in Sweden, Lantmäteriet's). All rendered geometry is generated locally from them.
