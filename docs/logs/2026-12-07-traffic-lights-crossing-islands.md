# Natural muted traffic lights and compact offset crossing refuge islands

Date: 2026-12-07
Branch: `feat/traffic-lights-and-crossing-islands` (open)
Worktree: none (in place)

## Scope

1. Improve traffic light rendering so the lights look more natural and muted.
2. Shrink the crossing refuge island pavement plateau and position it beside the zebra crossing rather than covering the crossing stripes.

## Traffic light rendering

Updated `createTrafficLights` and `createPedestrianSignals` in `src/world/roads/trafficLights.ts`:

- **Muted signal glass palette:** Replaced saturated neon RGB primaries (`0xff2d1c`, `0xffab1f`, `0x2bff62`) with muted European signal glass tones: warm crimson (`0xc84333`), ochre amber (`0xcf9436`), and bluish-emerald green (`0x2f9468`). Darkened unlit lens tints (`0x1e0e0c`, `0x20180d`, `0x0d1d17`) so they read as smoked tinted glass without glowing at night.
- **Modest night boost and softer glows:** Reduced `LENS_NIGHT_BOOST` from `2.6` to `1.45` (previously `2.6` both blew lit lenses out past white and lifted unlit lenses on the shared material), added `SIGNAL_HALO_BOOST = 1.15`, shrunk `SIGNAL_HALO_RADIUS` from `0.8` m to `0.44` m (`PED_HALO_RADIUS` from `0.55` m to `0.32` m), lowered `SIGNAL_HALO_CLEARANCE` from `0.25` m to `0.12` m, and softened the halo fragment curve. Reduced the road light pool (`SIGNAL_POOL_RADIUS` `4.2` -> `3.2`, `SIGNAL_POOL_INTENSITY` `0.55` -> `0.22`).
- **Directional front-facing and near-camera halo fade:** Added view-space facing fade (`smoothstep(-0.05, 0.3, dot(forward, toCamera))`) and near fade (`2.0..6.0` m) to `SIGNAL_HALO_VERTEX_SHADER` so signal glow does not bleed through the solid back of the housing or fill the screen at close range.
- **Visored housings and flush lens domes:** Centered `LAMP_HEIGHTS` (`[3.51, 3.15, 2.79]` around `HOUSING_Y = 3.15`, fixing the previous off-center `[3.62, 3.24, 2.86]` where the red lens exceeded the housing top), flattened the lens spheres (`scale(1, 1, 0.42)`) flush onto the housing face, and merged upper half-cylinder visor hoods into the housing geometry via `mergeGeometries` so visors add zero extra draw calls and fall over with the head when knocked over. Split pole metal (`0x2d3236`) from matte charcoal housing metal (`0x1e2225`, `DoubleSide` so visor undersides read from street level).

## Crossing refuge island plateau

Updated `src/world/roads/crossingIslands.ts`:

- **Compact dimensions:** Reduced `ISLAND_LENGTH` from `6` m to `2.2` m, `ISLAND_WIDTH` from `1.0` m to `0.85` m, `ISLAND_NOSE` from `0.8` m to `0.5` m, and `ISLAND_NOSE_WIDTH` from `0.4` m to `0.35` m.
- **Positioned beside the crossing:** Added `ISLAND_CROSSING_CLEARANCE = 0.25` m and `ISLAND_OFFSET = 2.85` m (`CROSSING_HALF_WIDTH + ISLAND_CROSSING_CLEARANCE + ISLAND_LENGTH / 2`), offsetting `islandOutline` along `(dirX, dirZ)` so the plateau spans `[+1.75, +3.95]` m and leaves the `[-1.5, +1.5]` m zebra stripes completely unobstructed at road level. Centered the refuge lamp on the plateau (`ISLAND_LAMP_OFFSET = ISLAND_OFFSET`).

## Trade-offs and things left undone

- `CrossingIsland.x` and `z` remain the crossing's centreline point (matching `roadCrossings.ts` and `crossingIslandFor`), while `islandOutline` and `islandLamp` both apply `ISLAND_OFFSET` along `(dirX, dirZ)`.
- Two `@lean` Playwright specs (`e2e/street-follow.spec.ts` and `e2e/tunnels.spec.ts:56`) timed out waiting for street/track layer builds under software WebGL in this container; headless `pnpm perf:build` verified the full Nacka build and street layers complete cleanly with no errors.

## Verification

```
pnpm lint                                      # clean
pnpm typecheck                                 # clean
pnpm vitest run --pool=threads --shard=1/2     # 157 files, 1940 passed, 1 skipped
pnpm vitest run --pool=threads --shard=2/2     # 157 files, 1746 passed, 2 skipped (314 files, 3686 passed, 3 skipped total)
pnpm perf:build                                # 3 builds, 9 street layers, 3 streamed builds ok
pnpm exec playwright test --grep @lean         # 8/10 passed; street-follow and tunnels:56 timed out under software WebGL
```

## Follow-ups

- None.
