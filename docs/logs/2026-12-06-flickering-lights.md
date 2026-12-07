# Multi-level flickering lights for ad signs, road lights, shelters and neon

Date: 2026-12-06
Branch: `feat/flickering-lights` (open)
Worktree: none (in place)

## Scope

Make the world feel more dynamic by implementing flickering lights so that roadside ad
signs, road lights, bus shelters and neon signs appear semi-broken with various levels
of brokenness.

## Shared CPU/GPU flicker model (`src/world/render/lightFlicker.ts`)

Added a pure, deterministic flicker module shared between TypeScript (`LampLightRig`)
and GLSL (`noSigns`, `streetLightMeshes`, `lampHalos`, `instanceMeshes`, `neonSigns`):

- Five brokenness tiers (`0..4`):
  - `0`: steady (`1.0`).
  - `1`: aging ballast (subtle high-frequency hum with occasional brief shallow dips).
  - `2`: intermittent / loose wire (mostly lit with periodic 1.2s cutouts and sputters).
  - `3`: failing ballast (erratic rapid fluorescent/sodium stutter and dark lulls).
  - `4`: nearly dead (mostly dark with periodic desperate ignition bursts).
- Street lights keep a steady majority (~62%) so boulevards stay readable while showing
  several semi-broken posts per stretch; ad boards, bus shelter tubes and neon signs
  lean more visibly weathered (~45% steady, ~55% distributed across tiers 1..4).
- Fixtures without an explicit `seed` (`LampPlacement`, `BusStopPlacement`) derive one
  from world `(x, z)` rounded to decimeters (`spatialFlickerSeed`), so street-detail
  rebuilds never change which posts or shelters are broken.
- Every curve is a pure function of the monotonic clock (`ThreeWorld.setAnimationTime`),
  wrapping hash inputs modulo 4096 so float32 GPU drivers and float64 JS stay in lockstep
  even hours into a session.

## Wired light batches and dynamic lights

- **Roadside ad signs (`src/world/props/noSigns.ts`)**: attached matching per-board
  `aFlicker` (`vec2`: `[seed, tier]`) to both faces and the additive surround glow,
  modulated `night` on the face (so printed posters remain visible under ambient light
  during backlight cutouts) and the glow quad, and added `NoSignBatch.setTime`.
- **Street lights (`src/world/props/streetLightMeshes.ts`, `src/world/props/lampHalos.ts`)**:
  attached matching `aFlicker` attributes to lenses and halos, injected `uTime` and
  `GLSL_LIGHT_FLICKER` into the lens `onBeforeCompile` shader and halo fragment shader,
  and added `StreetLightBatch.setTime` / `setLampHaloTime`.
- **Real SpotLights (`src/world/props/lampLightRig.ts`, `src/game/terminalVelocityRuntime.tsx`)**:
  added optional `timeSeconds` to `LampLightRig.update` so the 4 nearest shadow-casting
  SpotLights (on street lamps and ad boards) modulate intensity in exact lockstep with
  their lens/face/halo meshes.
- **Bus shelter tubes (`src/world/build/geometry/instanceMeshes.ts`)**: patched the
  instanced fluorescent tube `MeshBasicMaterial` with `onBeforeCompile` and per-shelter
  `aFlicker` attributes, plus `BusStopBatch.setTime`.
- **Neon signs (`src/world/buildings/neonSigns.ts`)**: replaced the single-tier
  `buzz * sag` flicker with the shared 5-tier `GLSL_LIGHT_FLICKER` model.
- **Clock wiring (`src/world/threeWorld.ts`)**: `refreshAnimation` now drives
  `streetLights?.setTime`, `busStops?.setTime`, and `noSigns?.setTime`.

## Trade-offs and things left undone

- **Baked lamp light map (`lampLightMap.ts`) stays static.** The top-down ground pool
  texture is baked once per street build to avoid per-frame texture uploads and to keep
  the road readability floor (`tests/world/render/nightBalance.test.ts`). Dynamic light
  modulation on the road and moving bodies is carried by `LampLightRig`'s 4 nearest real
  SpotLights, which flicker in exact lockstep with the lamp lens, halo, and ad board.
- **Facade door lamps** were left steady because `buildingFacade.ts` does not carry a
  per-frame `uTime` uniform and runs over every building pixel in the scene.

## Verification

```
pnpm lint                # clean
pnpm typecheck           # clean
pnpm test (world)        # 151 files, 1973 passed
pnpm test (remaining)    # 163 files, 1710 passed, 3 skipped (total: 314 files, 3683 passed)
pnpm build               # ok (2.67s)
playwright @lean         # 8/10 passed; 2 timed out waiting on SwiftShader world assembly (street-follow street swap, tunnels track sleepers), 0 console/shader errors
```

## Follow-ups

- Consider subtle spatial audio buzz/crackle near tier 3/4 ad boards and bus shelters
  when walking close on foot.
