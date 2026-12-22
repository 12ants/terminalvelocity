# The six named places ship their graded ground

Date: 2026-12-22
Branch: `claude/project-thread-n3k84w` (open)
Worktree: none (in place)

## Scope

Move the decoding and grading of ground heights for the six `TELEPORT_LOCATIONS` from the
browser to the Vercel build, for each ground grid, falling back to the live path when the
baked ground is missing or stale. Nacka first, the others only if it pays.

## What is baked

`prefetch-world --emit world` runs the game's own loader and grading in Node and writes the
heights as raw float32s, one file per place and grid, listed under `grounds` in
`areas/manifest.json`. Node has no WebP decoder: `scripts/lib/webpDecode.mjs` stands in for
`createImageBitmap` and `OffscreenCanvas` with sharp (a devDependency, prebuilt, no install
script), so `elevationSource.ts` runs unmodified.

- Low, Coarse and Fine. Not Ultra: its inner grid reads z14 tiles, which are not committed.
  An offline build would make it from their z13 parents, which is different ground.
- A place short of a committed tile is skipped with a warning, not baked over the hole.
- Whole float32s rather than quantized: Fine is 320 kB, still less than the tiles it replaces.

## When it is used

`startPlaceElevation` takes baked ground only when both match, and otherwise loads live:

- The key is the origin and the exact lattices. `worldCacheKey` rounds a centre to 0.002
  degrees, a couple of hundred metres, which is several cells.
- The file carries a fingerprint of the streets it was graded under, compared with the
  snapshot's own. The service worker keeps `nacka.json` cache-first under an unhashed name, so
  a returning player can hold older roads than the build graded for. Coordinates are taken to
  the millimetre, since engines differ in the last bit of a cosine.

The files have a content hash in their names, because the service worker is cache-first there.

## Measurements

Chromium, fresh context per run, medians, map data and ground loading together as in play.
"After data" is how long the ground held the snapshot back once its map data was in.

| Place (Low grid), 20 Mbit/s, 40 ms | Ground download | Requests | After data | Data and ground |
| --- | --- | --- | --- | --- |
| Nacka | 512 to 18 kB | 7 to 1 | 139 to 5 ms | 2948 to 2835 ms |
| Ryssbergen South | 445 to 18 kB | 7 to 1 | 104 to 6 ms | 1724 to 1416 ms |
| Sickla | 752 to 18 kB | 10 to 1 | 116 to 21 ms | 2215 to 1802 ms |
| Gamla Stan | 719 to 18 kB | 10 to 1 | 142 to 10 ms | 3142 to 2799 ms |
| Sergels Torg | 317 to 18 kB | 5 to 1 | 147 to 8 ms | 3099 to 2682 ms |
| Djurgarden | 689 to 18 kB | 10 to 1 | 98 to 6 ms | 1773 to 1422 ms |

Nacka is 5 runs, the others 3. Unthrottled, Nacka went from 381 to 260 ms on Low and from
504 to 268 ms on Fine. The throttle was a proxy in front of the dev server, sharing one
bandwidth budget between the map data and the ground.

Heights against the live path in Chromium, all six places on all three grids: the same
lattices everywhere; Nacka identical to the bit; elsewhere at most 1.4 mm (Gamla Stan, Low),
0.4 mm (Sergels Torg, Low), and under 0.004 mm for the rest.

## Trade-offs and things left undone

- The deploy grows by 2.5 MB in 18 files. A player downloads one of them per place.
- The tiles are not saved for good: driving off streams the next snapshot, which needs them.
- The build takes some 6 s longer.
- If the fingerprint misses, the live load starts only once the map data is in, later than
  it used to. The manifest is also awaited before a live load starts, once a session.

## Verification

```
pnpm lint            # 0 errors, 232 warnings (as on main)
pnpm typecheck       # clean
pnpm test            # 345 files, 4078 passed, 3 skipped
pnpm build:release   # ok, 1 area and 18 grounds
playwright --grep @lean   # 11 of 11
```

`e2e/load-path.spec.ts` accepts either the baked ground or the terrain tiles, since a dev
checkout that has not run the release build has only the tiles.
