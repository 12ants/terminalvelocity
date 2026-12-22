# The start area is preloaded with the page

Date: 2026-12-22
Branch: `claude/project-thread-6nty1i` (open)
Worktree: none (in place)

## Scope

Start the start area's download with the page, if that measurably shortens the first load,
without downloading it twice. Remove two duplicate lines a merge left in
`scripts/lib/prefetchTransform.*`.

## The preload

`prefetch-world` names the start area's file in the areas manifest (`start`), and a build
plugin in `vite.config.ts` puts a small inline script in `index.html` that preloads the
manifest and that file (`startPreloadScript` in `build-meta.ts`).

- A script, not two `<link>` tags: after loading a save or a far jump the page may boot from
  another origin, where the area would be 1.1-1.25 MB for nothing. A saved resume skips it.
- `crossorigin="anonymous"` makes the preload match the game's `fetch`. Every measured load
  had one area request and one transfer.
- Low priority. Over a local server, which ignores priorities, it timed the same as the
  default (8 runs each); on a server that heeds them the scripts go first.
- The surfaces file and the ground are not preloaded. The game asks for the surfaces at low
  priority on purpose, and which ground it needs depends on the player's settings.

## Measured

Local HTTP/2 server with Brotli, Chromium with software WebGL, cold cache, runs alternating
between the two builds. Medians in ms from navigation, 9 runs each, default priority:

| | 50 Mbit/s, 30 ms: before | after | 10 Mbit/s, 80 ms: before | after |
| --- | --- | --- | --- | --- |
| first paint (loading screen) | 328 | 380 | 992 | 1216 |
| start area requested | 853 | 112 | 1518 | 296 |
| map data ready | 1618 | 1220 | 4001 | 3544 |
| ground ready | 2207 | 2076 | 4520 | 4179 |
| world built | 6765 | 6433 | 9597 | 9286 |

The build itself varies by about a second between runs, so the last row is the soft one:
the preloaded build was faster in 7 of 9 pairs on each connection, by 0.28-0.29 s on average.

## Trade-offs and things left undone

- The loading screen appears later, because the area shares the connection with the scripts.
- Not measured on a real phone or a hardware GPU.

## Verification

```
pnpm run check          # 0 lint errors, types clean, 350 files, 4116 passed, 3 skipped
pnpm run build:release  # ok
```
