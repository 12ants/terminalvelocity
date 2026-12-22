# Map data precomputed for every map preset, not only the start

Date: 2026-12-22
Branch: `claude/project-thread-3i2cb0` (open)
Worktree: none (in place)

## Scope

Extend the deploy-time precompute (`prefetch-world --emit world`, run by
`pnpm build:release`) from Nacka to the other five `TELEPORT_LOCATIONS`: first confirm that a
teleport can match a precomputed area at all, then emit them and measure.

## The five presets are reachable

`buildPrecomputedAreaSlugs` skipped them because a teleport's key was not fixed. That stopped
being true on 2026-12-09, when teleports got a load of their own (`loadWorldUnder`): it is
centred on the place itself, not on a point 420 m ahead of the player. Checked for each preset:

- its origin is `START_LOCATION` (all are within 7 km; `ORIGIN_REACH_METERS` is 50 km), which is
  what the manifest records;
- its `worldCacheKey` is the same after the runtime's trip through local metres, and no preset
  sits near the edge of a 0.002 degree cell (the nearest is 0.07 of a cell away);
- any two presets are more than `RESTREAM_COVERAGE_SAFE` (700 m) apart, so a hop between them
  always loads.

`tests/game/worldCacheKey.test.ts` holds the presets to all three: moving one onto a cell edge
would otherwise turn its area into dead payload without a sound.

Nothing changed at runtime. An area is fetched only when its own key is asked for, so the first
load still downloads the manifest and `nacka.json` alone. The opening-ride corridor is still
skipped: the bus's legs are centred on a moving point.

## Rounded coordinates without a floating point tail

`roundPoint` multiplied by 0.01, and 971 * 0.01 is 9.71000000000000x. It divides by 100 now.
The six areas went from 69.8 MB to 65.8 MB raw; no coordinate moved by more than 2e-12 m.

## What it costs and what it buys

`dist/` goes from 27.1 MB to 86.7 MB raw. As brotli 5, what a player downloads on arrival (KB,
map data and ground tiles together; the tiles are sent uncompressed today):

| Place | Area raw | Download before | after |
| --- | --- | --- | --- |
| Ryssbergen South | 8.1 MB | 1600 | 1533 |
| Sickla | 10.7 MB | 2542 | 2164 |
| Gamla Stan | 16.5 MB | 4049 | 2827 |
| Sergels Torg | 16.7 MB | 3824 | 2626 |
| Djurgården | 8.0 MB | 1877 | 1737 |

Time from asking for the place to its map data and ground being ready, in ms, median of 3
(range), starting at Nacka with nothing of the place cached:

| Place | 20 Mbit/s, 40 ms: before | after | 100 Mbit/s, 20 ms: before | after |
| --- | --- | --- | --- | --- |
| Ryssbergen South | 1501 (1328-1567) | 1005 (947-1120) | 955 (868-1017) | 472 (447-723) |
| Sickla | 2207 (2133-2263) | 1307 (1280-1741) | 1191 (1174-1464) | 694 (673-1110) |
| Gamla Stan | 3267 (3085-3398) | 1979 (1741-2056) | 2150 (1942-2207) | 922 (900-1467) |
| Sergels Torg | 2937 (2867-2980) | 1817 (1651-2115) | 1926 (1914-2264) | 992 (882-1110) |
| Djurgården | 1545 (1455-1762) | 1074 (1031-1388) | 1130 (1067-1206) | 568 (507-857) |

Measured with `resolveWorldData` and its real workers, from a production build, on a page that
renders nothing, over a local HTTP/2 server with the link simulated. One teleport in the whole
game (Gamla Stan, 20 Mbit/s, SwiftShader) agrees: 3516 to 2525 ms.

## Trade-offs and things left undone

- This is the data stage only. The surfaces are built after it and take longer than it does, so
  a teleport is not twice as fast overall.
- Without a service worker copy, moving on from a preset reads the vector tiles the area
  replaced, so a player who explores the place downloads both.
- If the vector tiles are ever sent compressed (about a third smaller), the gap narrows on a
  slow link. The decode and normalize time saved stays.
- One 11 by 4 m building part near Gamla Stan and Sergels Torg (`2298370:171`) is in the live
  data and not in the precomputed. The normalizer's overlap test is a tie there: moving the
  origin by 1e-12 degrees flips it, and Node and Chromium land on different sides. Every other
  count matches at all five places, and so do the building ids.
- Area files keep a fixed name here. The service worker serves them cache-first, so a returning
  player keeps the first copy they loaded; `claude/project-thread-6nty1i` fixes that with
  hashed names and should go in first. The two merge without conflict.

## Verification

```
pnpm lint            # clean
pnpm typecheck       # clean
pnpm test            # 343 files, 4073 passed, 3 skipped
@lean Playwright     # 11 passed, in two shards
pnpm build:release   # ok, 6 areas
```

## Follow-ups

- Real ground for the same places is being precomputed on `claude/project-thread-n3k84w`.
