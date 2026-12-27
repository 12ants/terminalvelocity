# Deep Dive and Optimization Guide (2026-12-27)

> **Status, 2026-12-27:** the P0 items (section 5) were built the same day
> ([log](../logs/2026-12-27-the-guides-first-five.md)). The guide below is unedited, so its
> measurements and line numbers are from before that. What was done otherwise than it says:
>
> | Item | State | Otherwise than the guide |
> | --- | --- | --- |
> | P0.1 early-Z | Done | The pull stays in the fragment shader, made conservative (`EXT_conservative_depth`), since a pull in the vertex shader flickers on large triangles. Walls are drawn first (`WALLS_RENDER_ORDER`). |
> | P0.2 inspection records | Done | `FaceRecords` in `src/world/inspection.ts`. |
> | P0.3 model sizes, Draco | Done | No `vercel.json` rule: `.glb` and `.ground-*.bin` are already served with Brotli. `horse.glb` is left, meshopt makes it larger. |
> | P0.4 aberration | Done | Film grain stays on Performance; it is no pass of its own. The aberration is not folded into the last pass, which was measured slower on 2026-12-26. |
> | P0.5 railings | Done, but for the shadow clamp | A clamp by distance would drop shadows at a low sun. |
> | P1.5 prop cells | Half done | `perf:build --shipped` waits for the lamp and tree cells ([log](../logs/2026-12-27-less-at-once-and-less-in-memory.md)). |
> | P2.2 disposal | Done, but for the grass | `disposeModel` ([log](../logs/2026-12-27-less-at-once-and-less-in-memory.md)). |
> | P2.5 cars after loading | Done, but for the diagnostics | They already came 900 ms apart, not all at once; now one at a time and after the landmarks. |
> | P1.4 simpler sidewalks | Done | Since 2026-12-26; bridge sidewalks and cuttings too since 2026-12-27 ([log](../logs/2026-12-27-slabs-along-the-street.md)). |
> | The rest of P1 to P3 | Not started | Posters and eight vehicles have KTX2 textures since. |

This document records a full empirical audit of how Terminal Velocity boots, streams, builds, culls, and renders on `main` (`3fff88a`, 2026-12-27), together with a prioritized optimization roadmap and a practical guide to applying [`performance_threejs.md`](performance_threejs.md) safely against the installed engine (`three@0.185.1`, `@react-three/fiber@9.7.0`, WebGL 2).

All measurements marked **Measured (2026-12-27)** were captured on a 4-core Intel Xeon Platinum 8581C @ 2.10 GHz with 15 GiB RAM under Ubuntu 24.04, Node `v22.23.5`, `pnpm` `12.31.0`, Vite `8.4.0`, and Headless Chromium `159.0.8154.6` (ANGLE SwiftShader Vulkan 1.3.0 for headless browser captures; pure Node V8 for deterministic build, drive, CPU profile, and Three.js scene-graph measurements). Constants, thresholds, and line references marked **Source** were read directly from the codebase.

---

## 1. Executive Summary and Engine Architecture

### 1.1 Headline Findings

1. **Visibility culling is already lean in steady state, but hardware Early-Z is defeated on all street and ground surfaces.** On the default `Balanced` preset (`retro: true`, 448 vertical lines, 380 m sight line, 64 m ground grid), `ThreeWorld` builds `172,281` triangles at Djurgarden, `526,084` at Nacka, and `697,281` at Sergels Torg, yet [`viewRuns.ts`](../../src/world/render/viewRuns.ts) and [`fogCull.ts`](../../src/world/render/fogCull.ts) trim the settled in-view world down to **`49` draw calls / `26,099` triangles** at Djurgarden, **`115` calls / `125,212` triangles** at Nacka, and **`116` calls / `112,884` triangles** at Sergels Torg. However, [`pulledFragmentDepth`](../../src/world/render/depthBias.ts) writes `gl_FragDepth` in the fragment shader even when WebGL 2 `reversedDepthBuffer` is active, disabling hardware Early-Z and Tile-Based Deferred Rendering (TBDR) Hidden Surface Removal across roads, markings, sidewalks, ground shades, and landuse polygons while [`drawOrder.ts`](../../src/world/render/drawOrder.ts) sorts by shader program ID rather than drawing opaque building occluders ahead of ground.
2. **Garbage collection is the single largest CPU hotspot during world builds (`14.65%` self CPU time at Sergels Torg), amplified by per-triangle JS inspection arrays.** A single Sergels Torg build allocates `105,395` JS array slots on `Balanced` and **`614,145` array slots on `High`** inside `mesh.userData.terminalVelocityInspection` (one object reference pushed per triangle across merged landuse, water, road, and building meshes).
3. **Dense-city streaming still stalls individual frames up to `85-165 ms`.** In `pnpm perf:drive` at `60 m/s`, Nacka stays within reach in `100%` of frames (`mean 17.6 ms, worst 51.2 ms`), whereas Sergels Torg takes `10.0 s` from request to swap, outruns the `375 m` street reach in `22%` of frames, and hits a **`165.2 ms` worst frame** (`85.3-151.4 ms` worst build slices in `perf:build`). Meanwhile, the `2026-12-06` `--no-retro` `1.4-1.7 s` stream stall at Nacka is now resolved (`worst 29.9-31.7 ms` measured today).
4. **Two single asset/layer outliers dominate triangle and draw-call budgets:**
   - **Bridge and highway railings** (`railings:beams` + `railings:posts` + `railings:blocks`) account for **`52,080` of `125,212` in-view triangles (`41.6%`)** and **`57,360` of `68,335` shadow-pass triangles (`83.9%`)** at Nacka `Balanced`, with no distance LOD and `castShadow = true` well outside the `±105 m` retro sun-shadow frustum.
   - **Draped `pavements` on `High` (`8 m` elevation grid)** jump **9.1x** from `25,323` to **`230,603` in-view triangles** (`73%` of the entire `315,756`-triangle Sergels Torg `High` frame) because `pavements` lack the [`coarseRuns.ts`](../../src/world/render/coarseRuns.ts) `MeshoptSimplifier` path that roads and landuse use.
   - **The opening SL bus (`bus_sl_red.glb`)** has `35` separate primitives across `18` materials (`9,446` triangles), costing up to `35` main-pass draw calls for a single vehicle.
5. **Initial download and mobile fill-rate carry avoidable overhead:**
   - `dist/assets/index-*.js` has grown back to **`1,328.3 KB` raw (`477.8 KB` gzip / `429.3 KB` Brotli)** because [`src/App.tsx`](../../src/App.tsx) eagerly imports almost every overlay, dev panel, synth radio station, and story JSON.
   - [`vercel.json`](../../vercel.json) overrides `Content-Type: application/octet-stream` for `.pbf` tiles so Vercel compresses them, **but does not do so for `.glb` models or `.ground-*.bin` files**, leaving Meshopt-compressed GLBs like `maja.glb` (`303.9 KB` raw vs `82.3 KB` Brotli) uncompressed on the wire if the edge skips `model/gltf-binary`.
   - `winnebago.glb` is the **only** asset out of all 51 `.glb` files using `KHR_draco_mesh_compression`, yet [`gltfLoaders.ts`](../../src/game/gltfLoaders.ts) eagerly instantiates `DRACOLoader` for every loader call and `dist/assets/` ships duplicate Draco WASM bundles (`1,283.9 KB` raw across 5 files).
   - `postEffects.chromaticAberration` is `true` by default, stays `true` even on the `Performance` quality preset and at `renderBudgetScale = 0.35`, and forces an extra full-resolution framebuffer pass (`sceneTarget -> lensTarget`) every frame.

---

### 1.2 End-to-End Runtime Architecture

Terminal Velocity uses React (`src/App.tsx`) strictly as a 2D HUD and menu overlay. A single Three.js `WebGLRenderer` inside [`src/game/terminalVelocityRuntime.tsx`](../../src/game/terminalVelocityRuntime.tsx) drives the entire 3D loop:

```
index.html (<head> inline preload for /worldcache/areas/manifest.json + start area JSON)
  -> src/main.tsx
       ├── registerServiceWorker() (/sw.js caches immutable /assets/* and /worldcache/areas/*)
       ├── startFirstArea(bootPlace()) -> fetches packed start area + unpacks in decode worker
       └── React mount -> App.tsx -> createTerminalVelocityRuntime()
             ├── Worker Pool 1: vectorTileDecodeClient (2 workers: PBF decode + area unpack)
             ├── Worker Pool 2: groundWorkerClient (1 worker: Mapterhorn WebP decode + street grade)
             ├── Worker Pool 3: surfacePlanClient (1..4 workers: Clipper WASM road/sidewalk boolean ops)
             └── Three.js Frame Loop (R3F <Canvas frameloop="never"> manual tick + framePacer.ts)
                   ├── Fixed 60 Hz simulation step (src/physics/, vehicles, player, combat, wildlife)
                   ├── Render interpolation (renderInterpolation.ts) + camera rig update
                   ├── ThreeWorld.pump(budgetMs) -> BuildScheduler advances generator slices
                   ├── scene.onBeforeRender -> fogCull + nearTrees + farTrees + grass + viewRuns.before
                   ├── layeredShadowPasses (8-slice ahead static city depth cache + dynamic casters)
                   ├── postPipeline render (reversed float depth -> bloom -> chromatic aberration -> retro/FXAA/grade)
                   ├── scene.onAfterRender -> viewRuns.after (restores full geometry for raycasts)
                   └── programGate.afterFrame -> compiles at most 1 withheld new shader program
```

Key architectural invariants (**Source**):
- **Coordinate frame**: [`WORLD_ORIGIN`](../../src/game/worldOrigin.ts) is fixed at Nacka (`18.176857, 59.309383`) anywhere within 50 km of greater Stockholm. Every new game without a saved resume starts at [`START_PLACE`](../../src/game/config.ts) on Djurgarden (`18.141016, 59.322766`), where the title screen and the 1.6 km `OPENING_RIDE` SL bus trip share one sparse precomputed area.
- **Default render preset** ([`renderOptions.ts`](../../src/world/render/renderOptions.ts), `RENDER_OPTIONS_REVISION = 13`):
  - `quality: 'balanced'`, `retro: true` (448 vertical lines upscaled with nearest/retro pass and 16-bit Bayer dither), `steadyFrames: true`, `autoQuality: false`.
  - Under `retro: true`, sight reach clamps to `RETRO_BUILDING_DISTANCE = 375 m` and `RETRO_SKYLINE_DISTANCE = 380 m`. Because `facadeDistance: 'medium'` reaches `380 m`, **100% of buildings in sight under `Balanced` + `retro: true` render as full instanced facades and roofs (`coversSkyline = true`)**, rebuilt every `64 m` of player movement (`NEAR_REBUILD_METERS = 64`) with `0` separate skyline cells needed.
  - `propDistance = 120 m` (trees, parked cars), `postDistance = 90 m` (street lamps, traffic signals, bus shelters, no-signs), `furnitureDistance = 60 m` (benches, bins, mailboxes, bollards).
  - `groundDetail: 'low'` (single `64 m` Mapterhorn elevation grid, `terrain.elevation = 1`, `terrain.enabled = false` so landuse polygons lie flush on real hills without artificial park-border cliffs).
  - `shadowTier = 'performance'` under `retro: true` (`2048x2048` directional sun shadow map covering `±105 m`), `bakedNight: true` (`4` [`fewLights.ts`](../../src/world/render/fewLights.ts) spotlights shared day and night so zero shader programs recompile at dusk), `matteShading: true`, `antialias: 'fxaa'`, `postEffects: { grade: 'neutral', bloom: true, filmGrain: true, chromaticAberration: true }`.
- **Frame pacing and dynamic budget**:
  - [`framePacer.ts`](../../src/game/framePacer.ts) (`steadyFrames: true`) quantizes presentation to `1x`, `2x`, or `3x` display refresh intervals (e.g., `60 -> 30 -> 20 fps` on 60 Hz) so a 20 ms frame does not judder between 16.7 ms and 33.3 ms intervals. On skipped refreshes, the runtime spends `4 ms` pumping `ThreeWorld` (`PUMP_ON_SKIP_MS = 4`).
  - [`renderBudget.ts`](../../src/world/render/renderBudget.ts) runs in `'floor'` mode when `autoQuality` is `false`: it holds `scale = 1.0` down to ~22 fps (`45 ms` EMA), steps down through `[1.0, 0.7, 0.5, 0.35]` only under severe overload, and waits `15 s -> 30 s -> 60 s` (exponential patience) above ~28 fps (`35 ms` EMA) before stepping back up so rebuilds do not oscillate.
  - [`worldBuildBudget.ts`](../../src/game/worldBuildBudget.ts) allocates `12 ms/slice` behind the loading curtain (`CURTAIN_BUILD_BUDGET_MS`), `4 ms/frame` while walking/cruising (`<= 15 m/s`), and ramps linearly up to `16 ms/frame` at `90 m/s` so high-speed driving trades frame rate for keeping road geometry ahead of the car.

---

## 2. What Loads, When, Why, and What It Costs

### 2.1 Chronological Load Waterfall (Fresh Visit, No Resume Save)

| Stage | Trigger & Timing | What Loads / Executes | Why It Happens | Measured Cost (2026-12-27) |
| --- | --- | --- | --- | --- |
| **0. HTML & Early Preload** | Navigation (`t = 0 ms`) | `index.html` + inline `<head>` script injected by [`build-meta.ts`](../../build-meta.ts) | When `localStorage['terminalvelocity.resume.v1']` is absent, appends `<link rel="preload" as="fetch" crossorigin="anonymous" fetchpriority="low">` for `/worldcache/areas/manifest.json` and `/worldcache/areas/djurg-rden.ab5a470727.json` so data transfer overlaps JS download. | `manifest.json`: `4.6 KB` raw (`0.9 KB` br); Djurgarden area JSON: `4,774.6 KB` raw (`967.3 KB` br) |
| **1. Entry JS & CSS** | HTML module script & stylesheet | `index-*.js`, `vendor-three-*.js`, `vendor-react-*.js`, `vendor-r3f-*.js`, `vendor-geo-*.js`, shared chunks (`maplibreNormalize`, `useDialogFocus`, `surfacePlanProtocol`, `autoDrive`, `remoteAvatars`), `index-*.css` | Main application shell, Three.js r185, React 19, R3F, Clipper/ngraph/pbf, physics, and UI panels. | Initial JS+CSS critical path: ~`3,826 KB` raw (`~1,179 KB` Brotli) |
| **2. First-Area Boot & SW** | Top of [`src/main.tsx`](../../src/main.tsx) before React renders | `registerServiceWorker()` (`/sw.js`) + `startFirstArea(bootPlace())` -> spawns 2 `vectorTileDecode.worker` instances (`12.1 KB` raw) | Unpacks columnar delta-cm `djurg-rden.*.json` into `WorldData` off the main thread while React and `<Canvas>` mount. | `terminalvelocity:load:start` at `1,468 ms` -> `load:data` at `2,568 ms` (`+1,100 ms` including `.ground-low.bin`) |
| **3. Baked Ground & Surface Plan** | Inside initial snapshot load | `/worldcache/areas/djurg-rden.ground-low.*.bin` (`17.8 KB` raw) + `/worldcache/areas/surfaces.*.json` (`189.2 KB` raw) | Supplies pre-graded 64 m Mapterhorn elevation heights (`precomputedGround.ts`) and pre-clipped Clipper road/sidewalk/landuse shapes (`surfaceBakeSource.ts`), bypassing WebP tile decode and Clipper WASM on first boot. | Cuts Djurgarden `ThreeWorld` build from `1,586 ms` (`3,035` slices) to **`787 ms` (`1,825` slices)** in Node (`-50.4%`) |
| **4. Ground-First Mesh & Curtain Pump** | `markLoadStage('ground')` -> `CURTAIN_BUILD_BUDGET_MS` (`12 ms` timer) | `ThreeWorld.replace()` places `world:ground-elevated` first, then pumps road surfaces, markings, water, buildings, street props, and tree/lamp cells off a timer while rendering under the curtain is paused | Gives physics real terrain early and avoids wasting GPU frames behind an opaque loading curtain. | `load:ground` at `3,199 ms` (`+631 ms` after `data`); `load:built` at `7,500 ms` (`6,033 ms` total `start -> built` under SwiftShader) |
| **5. Startup 3D Models** | Concurrent with curtain build | `maja.glb` (`303.9 KB` raw), `bus_sl_red.glb` (`234.5 KB` raw), `horse.glb` (`29.5 KB` raw) | Default rigged player character, the `OPENING_RIDE` SL bus, and the Rosendal meadow horse herd. | `567.9 KB` raw (`231.3 KB` if Brotli-compressed; currently served as `model/gltf-binary`) |
| **6. Sliced Shader Warm-Up** | `markLoadStage('warmup-start')` (`1,487 ms`) -> 1 slice/frame | [`shaderWarmup.ts`](../../src/world/render/shaderWarmup.ts) builds a tiny offscreen sample world containing every surface/material variant and compiles programs slice by slice | Prevents multi-hundred-millisecond synchronous `gl.linkProgram` stalls when turning the camera or entering night/rain. | Compiles **`77` WebGL programs** (`warmup-done` at `11,326 ms` under software WebGL) |
| **7. Opening Bus Stream Prefetch** | `< 2.5 s` after curtain lifts | `/worldcache/tiles/manifest.json` + `8` vector tiles (`/worldcache/tiles/14/9015..9018/4817..4819.pbf`) + Mapterhorn WebP ground in `ground.worker` (`21.5 KB` raw) | On the title screen, the `OPENING_RIDE` bus is already moving (`> 2 m/s`), so `predictStreamCenter` preloads the next `0.002 deg` quantized cell ahead, which misses the static area manifest and falls back to live PBF decode + ground resampling. | `8` worker tile decodes + background ground resample immediately after first settle |
| **8. Post-Settle Ambient Burst** | `1.5 s` after world settles (`TRAFFIC_SETTLE_DELAY_MS = 1500`) | Up to `12` ambient 90s street car GLBs (`car_90s_*`, `car_lada_*`, `car_saab_*`, ~`130-144 KB` raw each) + optional `/api/landmarks` Mapbox 3D landmark GLBs | Populates roadside parked cars (`trafficVehicles.ts`) and 3D landmarks (`landmarkLayer.ts`), gated one program per frame by [`programGate.ts`](../../src/world/render/programGate.ts). | `130.5-144.4 KB` raw per distinct car model (`1.67 MB` raw if all 12 street archetypes load) |
| **9. On-Demand Lazy Chunks** | User action / camera distance | `OverMap` / `BusOverMap` -> `maplibre-gl-*.js` (`1,004.6 KB` raw) + `.css` (`68.2 KB`); `coarseRuns.ts` (>176 m view) -> `meshopt_simplifier` WASM; `winnebago` / `blob` -> `draco_decoder` WASM | Deferred until the 2D map modal opens, coarse far-surface simplification runs, or a Draco model loads. | `maplibre-gl`: `248.6 KB` br; `draco_decoder`: `125.2 KB` JS br + `74.6 KB` WASM br |

---

### 2.2 Production Bundle and Asset Size Audit (`dist/` and `vendor/worldcache/`)

**Measured (2026-12-27)** via `pnpm run build:release`:

#### JavaScript, CSS, and WebAssembly Bundles (`dist/assets/`)

| Asset | Role & Load Phase | Raw (KB) | Gzip (KB) | Brotli (KB) | Notes |
| --- | --- | ---: | ---: | ---: | --- |
| `index-BpWVDtsu.js` | Main app, runtime, physics, all non-map UI panels, radio, story JSON (**eager**) | 1,328.3 | 477.8 | 429.3 | Largest startup script; `terminalVelocityRuntime.tsx` alone exceeds 500 KB |
| `vendor-three-CsAepU-O.js` | `three@0.185.1` + examples loaders (**eager**) | 827.9 | 214.9 | 195.3 | Includes `GLTFLoader`, `DRACOLoader`, `MeshoptDecoder` |
| `maplibreNormalize-BG50LobV.js` | Vector-tile normalization shared between main & worker (**eager**) | 343.3 | 124.4 | 115.7 | Pulled in by main provider and `vectorTileDecode.worker` |
| `useDialogFocus-CDoHa3bs.js` | Shared UI/world chunk (**eager**) | 232.6 | 83.9 | 79.6 | Shared across overlays |
| `vendor-react-TX1Jp1No.js` | `react` + `react-dom` 19.2.8 (**eager**) | 213.1 | 65.7 | 61.8 | Core UI runtime |
| `vendor-geo-BlFKXVhD.js` | `js-angusj-clipper`, `ngraph.*`, `pbf`, `@mapbox/vector-tile` (**eager**) | 202.6 | 79.4 | 72.8 | Geometry & routing libraries |
| `surfacePlanProtocol-OsesNuSd.js` | Clipper surface planning shared with `surfacePlan.worker` (**eager**) | 196.8 | 77.3 | 71.5 | Used by main thread fallback and worker pool |
| `vendor-r3f-5Pl1pnbF.js` | `@react-three/fiber@9.7.0` reconciler (**eager**) | 170.8 | 53.5 | 50.9 | Mounts `<Canvas>` |
| `autoDrive-NJmyswan.js` | Road graph pathfinding & bus/car auto-drive (**eager**) | 166.3 | 62.2 | 59.3 | Used by SL bus and player auto-drive |
| `index-CvF2FQcF.css` | App & HUD styles (**eager**) | 77.5 | 14.8 | 14.1 | Render-blocking stylesheet |
| `remoteAvatars-iRXth5rr.js` | Multiplayer peer avatars (**lazy/dynamic, partially defeated**) | 66.8 | 24.8 | 23.9 | Split chunk |
| `ground.worker-CfMso1qe.js` | Elevation fetch/decode/grade worker (**worker**) | 21.5 | 8.6 | 8.3 | Spawned on first non-baked ground request |
| `vectorTileDecode.worker-D-p473mB.js` | PBF decode & packed area unpack worker (**worker x2**) | 12.1 | 4.2 | 4.1 | Spawned in `main.tsx` via `startFirstArea` |
| `surfacePlan.worker-XBnd0Blb.js` | Clipper WASM worker entry (**worker x1..4**) | 0.5 | 0.3 | 0.3 | Imports `surfacePlanProtocol` |
| `maplibre-gl-B1aOCCTS.js` + `.css` | 2D map modal (**lazy**) | 1,072.8 | 273.9 | 248.6 | Loaded only when opening `OverMap` / `BusOverMap` |
| `draco_decoder-*.js` + `2x .wasm` + `2x wrapper.js` | Draco mesh decoder (**duplicate artifacts in `dist/assets/`**) | 1,283.9 | 315.1 | 275.2 | **5 files emitted**; needed only by `winnebago.glb` (and Draco blob if any) |

#### Precomputed Worldcache Areas (`vendor/worldcache/areas/`)

| Area / File | Raw (KB) | Gzip (KB) | Brotli (KB) | Contents |
| --- | ---: | ---: | ---: | --- |
| `manifest.json` | 4.6 | 1.0 | 0.9 | Hash index for 6 preset areas, ground `.bin` files, and start surface bake |
| `djurg-rden.ab5a470727.json` | 4,774.6 | 1,143.4 | 967.3 | **Default start area**: 399 buildings, 3,816 roads, 2,326 parks, 117 water, 5,452 objects |
| `djurg-rden.ground-low.*.bin` / `coarse` / `fine` | 17.8 / 72.5 / 311.6 | 13.7 / 52.0 / 205.8 | 13.7 / 52.2 / 204.7 | Pre-graded elevation grids (`low` = 64 m default) |
| `surfaces.d71256d798.json` | 189.2 | 67.1 | 66.9 | Pre-planned Clipper road tiles, door paving, and landuse levels for Djurgarden (`scales [1, 0.85, 0.7]`) |
| `nacka.60c82a5a2d.json` + `.ground-low.bin` | 3,106.8 + 17.5 | 774.5 + 14.5 | 719.3 + 14.4 | `WORLD_ORIGIN` preset area |
| `sickla.d0b5624ff9.json` + `.ground-low.bin` | 6,707.6 + 18.1 | 1,579.7 + 15.5 | 1,232.0 + 15.4 | Sickla preset area |
| `ryssbergen-south.bdb3f604f2.json` + `.ground-low.bin` | 4,787.2 + 18.1 | 1,159.5 + 14.6 | 978.9 + 14.5 | Ryssbergen preset area |
| `gamla-stan.fe38d8ea4e.json` + `.ground-low.bin` | 11,365.5 + 18.1 | 2,544.6 + 15.6 | 1,743.0 + 15.5 | Dense medieval core |
| `sergels-torg.09788f3bd5.json` + `.ground-low.bin` | 11,500.6 + 17.8 | 2,565.3 + 15.3 | 1,761.0 + 15.2 | Dense modern city core (2,871 buildings, 21,877 raw roads, 19,103 objects) |

Committed static tile cache totals: `vendor/worldcache/tiles` holds `91` PBF files (`6.31 MB`), `vendor/worldcache/elevation` holds `18` WebP files (`1.34 MB`), and `vendor/worldcache/areas` (generated at release build) totals `26` files (`43.79 MB`).

#### 3D `.glb` Asset Geometry, Animation, and Extension Audit

| Model(s) | Load Timing | Raw (KB) | Brotli (KB) | Prims | Vertices | Triangles | Anims / Joints | Mats / Tex | glTF Extensions |Optimization Finding |
| --- | --- | ---: | ---: | ---: | ---: | ---: | --- | --- | --- | --- |
| `player/rigged/maja.glb` | **Startup** | 303.9 | 82.3 | 1 | 1,495 | 2,424 | 34 / 14 | 1 / 1 | `meshopt`, `webp` | **3.7x Brotli ratio** (animation tracks); `BoxmanClip` uses only **27 of 34** clips |
| `vehicles/bus_sl_red.glb` | **Startup** | 234.5 | 137.1 | **35** | 10,374 | 9,446 | 0 / 0 | **18** / 2 | `meshopt`, `webp` | **35 primitives / 18 materials = up to 35 draw calls per bus** |
| `animals/horse.glb` | **Startup** | 29.5 | 11.9 | 1 | 796 | 984 | 0 / 29 | 1 / 0 | *none* | Unquantized, no Meshopt |
| 11 other `player/rigged/*.glb` + `gta/boxman.glb` | Character select / NPCs | 275.2 - 936.3 each (`4,382 KB` sum) | 52.2 - 205.2 each | 1-2 | 256 - 2,644 | 186 - 2,672 | **34 / 14** each | 1 / 1-2 | `meshopt`, `webp` (5 quantized) | All 12 files duplicate the same 34-clip animation bank; `ps1-character.glb` is `936.3 KB` raw for `1,000` tris |
| 12 ambient 90s street cars (`car_90s_*`, `car_lada_*`, `car_saab_900/9000`) | **1.5 s post-settle** | 130.5 - 144.4 each (`1,667 KB` sum) | 109.8 - 121.6 each | **7-8** | 2,841 - 3,336 | 2,442 - 2,806 | 0 / 0 | 3 / 2 | `meshopt`, `webp` | Not quantized; 7-8 draw calls per active car (`84-160` calls for 12-20 cars) |
| Low-poly quantized traffic (`car_1984_toyota_carina`, `car_1991_mitsubishi_space_wagon`) | Garage / traffic library | 22.6 - 23.0 | 11.3 - 11.4 | 6 | 495 - 508 | 440 - 450 | 0 / 0 | 1-2 / 1 | `quantization`, `meshopt`, `webp` | **6x smaller and 6x fewer triangles** than `car_90s_*`: ideal template for distant/ambient traffic |
| `gta/car.glb`, `heli.glb`, `airplane.glb` | Spawn menu | 113.5 / 78.1 / 100.8 | 72.3 / 55.6 / 59.2 | 22 / 17 / 22 | 8,720 / 5,185 / 5,433 | 12,762 / 7,344 / 6,739 | 0 / 0 | 1-2 / 1-2 | `meshopt`, `webp` | 17-22 primitives per vehicle (Sketchbook wheel/control/collider nodes) |
| `vehicles/winnebago.glb` | Spawn menu | 182.3 | 140.4 | 27 | 12,617 | 9,214 | 1 / 0 | 6 / 9 | `KHR_draco_mesh_compression`, `webp` | **Sole Draco model in repo**; re-encoding to Meshopt eliminates `DRACOLoader` |
| `vehicles/car_toyota_ae86.glb` | Garage / library | 425.8 | 330.5 | 5 | 2,334 | 3,568 | 0 / 0 | 1 / 1 | `KHR_materials_unlit` | **Uncompressed** (no Meshopt, no WebP, no quantization) |
| `vehicles/car_dmc_delorean_1981.glb` | Garage / library | 290.3 | 231.8 | 17 | 1,339 | 1,089 | 0 / 0 | 3 / 1 | `KHR_materials_specular` | **Uncompressed** (`290 KB` for `1,089` tris) |
| `vehicles/car_peugeot_504.glb` | Garage / library | 64.3 | 50.2 | 2 | 9,088 | 3,980 | 0 / 0 | 2 / 1 | `transmission`, `volume`, `meshopt`, `webp` | `fixTrafficMaterial` zeros `transmission = 0`, but keeps heavy `MeshPhysicalMaterial` shader; `spawnedModel.ts` does **not** strip `transmission` |
| `npc/bearman.glb`, `props/kermit_dance.glb` | NPC / prop library | 496.8 / 288.5 | 100.1 / 158.8 | 3 / 4 | 1,152 / 3,582 | 1,566 / 4,917 | 7 (117 joints) / 1 (136 joints) | 3 / 2 | `meshopt`, `webp`, `quantization` | Heavy bone counts (`117-136` joints) if multiple instances animate on screen |

Other notable static media in `dist/assets/`: `armborst-COMBFegT.mp4` (`734.4 KB`, television/quest video), 8 in-world poster `.jpg` textures (`63.2-79.5 KB` each, `580.3 KB` total, could be WebP/KTX2), and 13 character portrait `.webp` thumbnails (`6.4-10.8 KB` each, already compact).

---

## 3. Scene Geometry, Triangle Budget, Draw Calls, and Memory Breakdown

### 3.1 Cross-Location and Quality-Tier Summary (`ThreeWorld` on Real Elevation)

**Measured (2026-12-27)** by building each location on real Mapterhorn elevation, draining skyline and prop cells, and running `scene.onBeforeRender` for 300 frames with a street-level `PerspectiveCamera` (`fov = 75 deg`, `16:9`, `448` vertical lines when `retro: true`, `900` lines when `retro: false`) until [`viewRuns.ts`](../../src/world/render/viewRuns.ts) and [`coarseRuns.ts`](../../src/world/render/coarseRuns.ts) fully converged:

| Location & Preset | Ground Grid | Built Meshes / Mats | Built Vertices | Built Triangles | GPU Buffers (MB) | Inspection Array Slots | Settled In-View Calls | Settled In-View Triangles | Shadow-Pass Calls / Tris |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **Djurgarden (Start) - Balanced (Default)** | 64 m | 213 / 82 | 292,816 | 172,281 | 13.10 | 36,821 | **49** | **26,099** | 25 / 2,980 |
| **Nacka (Origin) - Performance** | 64 m | 309 / 82 | 1,023,573 | 505,129 | 41.19 | 66,028 | ~82* | ~108,000* | 25 / 59,600 |
| **Nacka (Origin) - Balanced (Default)** | 64 m | 362 / 116 | 1,057,172 | 526,084 | 37.41 | 64,077 | **115** | **125,212** | 63 / 68,335 |
| **Nacka (Origin) - High** | 8/16 m | 453 / 116 | 2,626,847 | 1,862,440 | 119.82 | 414,681 | ~130* | ~295,000* | 63 / 61,235 |
| **Nacka (Origin) - Balanced (`retro: false`)** | 64 m | 631 / 137 | 1,390,537 | 682,957 | 73.03 | 103,939 | ~135* | ~195,000* | 79 / 72,171 |
| **Sergels Torg - Performance** | 64 m | 321 / 82 | 1,362,754 | 655,083 | 46.61 | 106,786 | ~88* | ~85,000* | 29 / 13,956 |
| **Sergels Torg - Balanced (Default)** | 64 m | 362 / 105 | 1,442,771 | 697,281 | 40.41 | 105,395 | **116** | **112,884** | 74 / 35,987 |
| **Sergels Torg - High** | 8/16 m | 454 / 106 | 2,923,527 | 2,136,557 | **129.66** | **614,145** | ~135* | **~355,000*** | 68 / 34,015 |

*\*Note: Exact 300-frame converged in-view layer breakdowns were run on `Djurgarden Balanced`, `Nacka Balanced`, and `Sergels Torg Balanced` (Section 3.2); the 40-frame pre-settlement pass recorded `45 / 71,510` (Nacka Perf), `86 / 250,386` (Nacka High), `95 / 153,076` (Nacka No-Retro), `54 / 58,838` (Sergels Perf), and `89 / 315,756` (Sergels High) before road/landuse `viewRuns` measurement finished, adding ~25-40k settled road/landuse triangles.*

**Live Browser Verification (`pnpm perf:baseline` on Djurgarden, Headless Chromium SwiftShader, 2026-12-27):**
- `initial-default` (`Balanced`, stepped down to `renderBudgetScale = 0.35` under software rasterization): **`WebGLRenderer.info.render.calls = 77`**, **`triangles = 73,268`**, `geometries = 102`, `textures = 37`, `programs = 77`. The difference between `ThreeWorld` alone (`49` calls / `26,099` tris) and full-app `renderer.info` (`77` calls / `73,268` tris) comes from the runtime entities and passes: the SL bus (`9,446` tris across up to `35` sub-meshes), `maja.glb` (`2,424` tris), the Rosendal horse herd (`984` tris/horse), sky dome + cloud layer + sun/moon, wildlife, dynamic shadow pass, and post-processing full-screen quads.
- `initial-performance` (`Performance`, shadows off, `renderBudgetScale = 0.35`): **`calls = 58`**, **`triangles = 50,318`**, `geometries = 91`, `textures = 27`, `programs = 80`.

---

### 3.2 Detailed Per-Layer Breakdown (`Balanced` Default Preset)

#### A. Djurgarden (Start Place) - `49` World Draw Calls, `26,099` In-View Triangles (`172,281` Built)

| Layer | In-View Calls | In-View Tris | Built Tris | Culling Reduction | GPU Buffer (KB) | Shadow Calls / Tris | Inspection Slots |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `landuse:plain` (parks/meadows/woods floor) | 2 | 5,488 | ~18,400 | -70% | ~1,450 | 0 / 0 | ~18,400 |
| `near-trees` (`low-high`, `low-cone`, `low-round`) | 3 | 5,020 | 5,020 (20,725 in source cells) | -76% vs cells | 81 (+167 cells) | 0 / 0* | 0 |
| `water-basin` + `water-surface` + `fallback` + `shallows` + `shoreline` + `waterways` | 7 | 7,922 | 31,631 | -75% | 1,686 | 0 / 0 | 6,106 |
| `ground-elevated` (64 m terrain tiles) | 3 | 1,296 | 14,142 | **-90.8%** | 1,657 | 0 / 0 | 0 |
| `road-surface:carriageway` + `paths` | 4 | 2,027 | ~18,900 | **-89.3%** | ~1,650 | 0 / 0 | 0 |
| `street-lights` (`poles`, `bulbs`, `arms`, `heads`, `bases`) | **10** | 864 | 4,360 | -80.2% | 48 | 8 / 608 | 100 |
| `roads` (elevated bridge decks) | 2 | 736 | 3,644 | -79.8% | 360 | 1 / 1,878 | 3,644 |
| `road-paint` + `road-paint:raised` | 3 | 656 | 24,466 | **-97.3%** | 2,534 | 0 / 0 | 0 |
| `pitch-markings:lines` | 1 | 480 | 1,156 | -58.5% | 68 | 0 / 0 | 0 |
| `pavements` (sidewalks + kerbs) | 1 | 384 | 2,469 | -84.4% | 230 | 0 / 0 | 0 |
| `road-edges` + `road-edges:raised` (gravel/dirt verges) | 2 | 352 | ~9,500 | **-96.3%** | ~1,250 | 0 / 0 | 0 |
| `buildings-layer` (instanced facades) + `plinths` | 4 | 458 | 752 | -39.1% | 50 | 0 / 0 | 164 |
| `roof:*` + `rooftop:*` | 4 | 320 | 380 | -15.8% | 28 | 0 / 0 | 308 |
| `foot-shade` + `objects:cycle_barrier` | 3 | 96 | 240 | -60.0% | 8 | 2 / 24 | 14 |
| `grass:near` + `grass:far` *(built disabled when `grass: false`)* | 0 | 0 | 13,008 | -100% | **914** | 0 / 0 | 0 |

*\*Note on `grass:near` / `grass:far`: Even with `grass: false` (the default on `Performance` and `Balanced`), `createGrassLayer` pre-allocates `13,008` triangles (`914 KB` of buffers) in the scene across every location!*

#### B. Nacka (`WORLD_ORIGIN`, Highway Interchange + Suburb) - `115` World Draw Calls, `125,212` In-View Triangles (`526,084` Built)

| Layer | In-View Calls | In-View Tris | % of Frame Tris | Built Tris | GPU Buffer (KB) | Shadow Calls / Tris |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| **`railings:beams` + `railings:posts`** | **8** | **52,080** | **41.6%** | **98,028** | 265 | **13 / 57,360 (83.9%)** |
| `road-surface:carriageway` | 6 | 15,026 | 12.0% | 43,784 | 3,711 | 0 / 0 |
| `landuse:plain` + `parks` | 9 | 13,370 | 10.7% | 31,602+ | 2,923+ | 0 / 0 |
| `pavements` + `pavements:decks` | 3 | 14,676 | 11.7% | 40,167 | 3,686 | 0 / 0 |
| `road-paint` + `road-paint:raised` | 3 | 6,404 | 5.1% | **123,770** | **13,708** | 0 / 0 |
| `roads` (elevated highway/bridge decks) | 7 | 5,129 | 4.1% | 10,112 | 822 | 2 / 8,994 |
| **`buildings-layer` (instanced facades) + `plinths`** | **17** | 3,628 | 2.9% | 7,632 | 434 | 0 / 0 (`buildingShadows`: 31 / 6,763) |
| **`street-lights` (`poles`, `bulbs`, `arms`, `heads`, `bases`)** | **16** | 2,244 | 1.8% | 22,236 | 87 | 13 / 1,668 |
| **`roof:*` (9 meshes) + `rooftop:*` (3 meshes)** | **12** | 1,985 | 1.6% | 4,329 | 301 | 0 / 0 |
| `road-edges` + `road-edges:raised` | 6 | 1,919 | 1.5% | 32,079+ | 4,049+ | 0 / 0 |
| `traffic-lights:masts` | 1 | 1,912 | 1.5% | 2,868 | 168 | 1 / 1,912 |
| `ground-elevated` | 3 | 1,600 | 1.3% | 15,633 | 1,832 | 0 / 0 |
| `tunnel-cutting-walls` + `floors` + `parapets` | 2 | 1,550 | 1.2% | 17,378+ | 900+ | 7 / 17,378 |
| `bridge-piers:columns` + `caps` | 4 | 848 | 0.7% | 848 | 7 | 2 / 460 |
| `water-*` (`fallback`, `shallows`, `shoreline`, `basin`, `surface`, `waterways`) | 7 | 923 | 0.7% | 11,171 | 903 | 0 / 0 |
| `pitch-markings`, `parked-cars`, `near-trees`, `foot-shade`, `no-signs`, `rail-bed` | 11 | 1,918 | 1.5% | ~9,500 | ~290 | 0 / 0 |

#### C. Sergels Torg (Dense Central Stockholm) - `116` World Draw Calls, `112,884` In-View Triangles (`697,281` Built)

| Layer | In-View Calls | In-View Tris | % of Frame Tris | Built Tris | GPU Buffer (KB) | Shadow Calls / Tris |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `pavements` + `pavements:decks` | 4 | 21,895 | 19.4% | 60,405 | 5,247 | 0 / 0 |
| `railings:blocks` + `beams` + `posts` | 8 | 17,736 | 15.7% | **194,040** | 542 | 13 / 19,668 |
| `landuse:plain` | 7 | 14,250 | 12.6% | ~45,000 | ~3,500 | 0 / 0 |
| `tunnel-parapets` + `cutting-walls` + `cutting-floors` + `lights` | 7 | 10,856 | 9.6% | 16,676+ | ~1,000 | 7 / 13,990 |
| **`buildings-layer` (`20` calls) + `plinths` (`1`) + `fallback` (`1`)** | **22** | 10,709 | 9.5% | 13,735 | 1,040 | 1 / 288 (`buildingShadows`: 40 / 11,419) |
| **`roof:*` (`10` calls) + `rooftop:*` (`4` calls)** | **14** | 7,590 | 6.7% | 9,834 | 429 | 0 / 0 |
| `road-surface:carriageway` | 2 | 7,185 | 6.4% | 39,420 | 3,381 | 0 / 0 |
| `roads` (multi-level Sveavagen / Hamngatan decks) | 8 | 6,854 | 6.1% | 56,613 | 4,082 | 7 / 53,517 |
| `road-paint` + `road-paint:raised` | 3 | 3,456 | 3.1% | **99,490** | **10,501** | 0 / 0 |
| `rail-bed` + `rail-embedded` (+ `rail-decks` built) | 3 | 2,528 | 2.2% | 23,782 | 1,812 | 3 / 6,336 |
| **`street-lights` (`poles`, `bulbs`, `arms`, `heads`, `bases`)** | **10** | 2,436 | 2.2% | 21,364 | 95 | 8 / 1,732 |
| `road-edges` + `road-edges:raised` | 4 | 2,101 | 1.9% | 48,095 | 5,506 | 0 / 0 |
| `ground-elevated` | 3 | 1,600 | 1.4% | 13,636 | 1,598 | 0 / 0 |
| `water-*` (`basin`, `surface`, `shallows`, `shoreline`, `fallback`, `waterways`) | 7 | 1,352 | 1.2% | 9,898 | 504 | 0 / 0 |
| `traffic-lights`, `artworks`, `waste_basket`, `bicycle_parking`, `foot-shade`, `bridge-piers`, `no-signs`, `pitch-markings` | 14 | 2,336 | 2.1% | ~16,500 | ~600 | 11 / 5,462 |

---

## 4. Where Frame Time and Stutters Come From

### 4.1 Measured Build & Streaming Timings (`perf:build` and `perf:drive`)

**Measured (2026-12-27)** in Node against `vendor/worldcache`:

| Benchmark Case | Tile/Data Load | Initial Build (Warm Run 2) | Slices | Worst Slice | Streamed World Swap | Streamed Worst Slice |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| **Djurgarden (`--shipped`, live surfaces)** | precomputed | 1,586 ms (Run 1) | 3,035 | 58.2 ms | n/a | n/a |
| **Djurgarden (`--shipped`, deploy surface bake)** | precomputed | **787 ms** (Run 1) | **1,825** | **43.3 ms** | n/a | n/a |
| **Nacka - `performance` (`retro: true`)** | 612 ms | 2,231 ms (+47 ms skyline) | 6,000 | 26.8 ms | 1,474 ms (street 1,524 ms) | 20.3 ms |
| **Nacka - `balanced` (`retro: true`, default)** | 623 ms | 2,424 ms (0 ms skyline) | 6,300 | 29.6 ms | 1,456 ms (street 1,557 ms) | 59.2 ms |
| **Nacka - `high` (`retro: true`, flat Node tiles)** | 672 ms | 2,288 ms (0 ms skyline) | 6,330 | 29.4 ms | 1,551 ms (street 1,663 ms) | 41.9 ms |
| **Nacka - `balanced` (`--no-retro`, 1,000 m reach)** | 669 ms | 2,547 ms (+230 ms / 186 skyline pumps) | 7,058 | **24.2 ms** | 1,577 ms (street 1,752 ms) | **31.7 ms** *(was 1,400-1,700 ms on Dec 6)* |
| **Sergels Torg - `balanced` (`retro: true`)** | 1,532 ms | **6,719 ms** (Run 1: 8,560 ms) | **11,611** | **151.4 ms** (Run 1: 86.7 ms) | **4,803 ms** (street 5,025 ms) | **111.0 ms** (Run 1: 61.7 ms) |

**Simulated Driving (`pnpm perf:drive`, 30 s simulated drive, 8 ms base draw cost):**

| Location & Speed | Frame Build Budget | Snapshots Asked / Swapped | Request-to-Swap Latency | Max Player-to-Street Gap | Frames Past 375 m Reach | Mean / Worst Frame |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| **Nacka @ 30 m/s** (108 km/h) | 6.0 ms/frame | 1 / 1 | 3.4 s | 115 m | **0%** | 16.8 ms / **39.2 ms** |
| **Nacka @ 60 m/s** (216 km/h) | 10.0 ms/frame | 3 / 2 | 3.0 s | 160 m | **0%** | 17.6 ms / **51.2 ms** |
| **Nacka @ 120 m/s** (432 km/h) | 12.7 ms/frame | 5 / 5 | 2.3 s (worst 2.9 s) | 266 m | **0%** | 19.2 ms / **55.9 ms** |
| **Sergels Torg @ 60 m/s** (216 km/h) | 10.0 ms/frame | 3 / 2 | **10.0 s** | **601 m** | **22%** | 19.7 ms / **165.2 ms** |

---

### 4.2 V8 CPU Profile of a Dense Build (`Sergels Torg`, `20,142.6 ms` Sampled CPU)

**Measured (2026-12-27)** via `node --cpu-prof scripts/bench-world-build.mjs --location "Sergels" --runs 1`:

| Rank | Function / Subsystem | Location | Self Time (ms) | % of Total CPU | Root Cause |
| ---: | --- | --- | ---: | ---: | --- |
| 1 | **`(garbage collector)`** | V8 native | **2,950.6** | **14.65%** | Short-lived polygon/point objects, `Float32Array` merge reallocations, and 105k-614k per-triangle inspection array entries |
| 2 | **`roadElevationProfile.ts`** (`buildRoadElevationProfilesJob`, grade/crossing solvers) | `src/world/roads/roadElevationProfile.ts` | **1,604.6** | **7.97%** | Solving grade-separated heights, ramps, and clearances across `21,877` input roads (`3,360` built) |
| 3 | **`threeWorld.ts`** (`buildSurfacesInto` `:3425` = `449.0 ms` alone) | `src/world/threeWorld.ts` | **1,105.8** | **5.49%** | Surface orchestration, per-face inspection array filling, geometry splitting, material patching |
| 4 | **Clipper2 WASM** (`wasm-function[169]` = `537.9 ms` + JS handles `104.3 ms`) | `js-angusj-clipper` | **1,120.3** | **5.56%** | Boolean union/difference/offset of carriageways, sidewalks, and ground cuts (offloaded to `surfacePlan.worker` in browser streams, main-thread when flushed/uncached) |
| 5 | **`bridgeDecks.ts`** (`near` `:559` = `212.2 ms`, `planDeckSheetsJob` `:1079` = `177.0 ms`) | `src/world/roads/bridgeDecks.ts` | **866.7** | **4.30%** | Multi-level bridge deck sheet planning and proximity queries in central Stockholm |
| 6 | **`bridgeRailings.ts`** (`withinSag` `:264` = `417.2 ms`, `smoothRunJob` `:201` = `107.9 ms`) | `src/world/roads/bridgeRailings.ts` | **794.1** | **3.94%** | Railing edge sampling and sag checks across `194,040` built railing triangles |
| 7 | **`three.core.js`** (`BufferGeometry`, matrix/attribute ops) | `three@0.185.1` | **743.0** | **3.69%** | Geometry construction, attribute allocation, bounding box/sphere computation |
| 8 | **`spatialGrid.ts`** (`forEachNear` `:128` = `277.7 ms`, `createSpatialGridJob` `:45` = `175.4 ms`) | `src/world/spatialGrid.ts` | **588.3** | **2.92%** | Spatial hash lookups called millions of times by elevation, deck, and walkable queries |
| 9 | **`tunnelGeometry.ts`** (`:339` = `177.9 ms`, `quad` `:108` = `111.4 ms`) + `tunnelPlan.ts` | `src/world/roads/tunnel*.ts` | **684.9** | **3.40%** | Central Stockholm tunnel tubes, cutting walls, floors, and parapets |
| 10 | **`polygonOps.ts` + `roadMarkings.ts` + `walkableIndex.ts` + `roadSurfaceMesh.ts`** | `src/world/roads/*` | **1,281.8** | **6.36%** | `segmentGrid` (`100.8 ms`), `planRoadMarkingsJob` (`140.0 ms`), `rayCapsule` (`119.8 ms`) |

---

### 4.3 The Seven Stutter and Frame-Time Mechanisms in Play

1. **GPU Early-Z / TBDR Hidden Surface Removal Defeat on Street and Landuse Surfaces (`src/world/render/depthBias.ts:130-143`, `src/world/render/drawOrder.ts:24-30`)**
   - `applyGroundSurfacePull` injects `pulledFragmentDepth` into roads, markings, pavements, tracks, ground shades, and landuse materials. Even under `USE_REVERSED_DEPTH_BUFFER` (WebGL 2 `EXT_clip_control` + `FloatType` depth buffer), it writes `gl_FragDepth = clamp(gl_FragCoord.z + pull * ..., 0.0, 1.0)` inside the fragment shader.
   - According to GPU hardware rules (and Tip 46 of `performance_threejs.md`), **any shader that writes `gl_FragDepth` disables Early-Z depth rejection before fragment execution**, and on mobile tile-based GPUs (ARM Mali-G57, Apple GPUs, Qualcomm Adreno) breaks Hidden Surface Removal / Forward Pixel Kill. Every road, marking, sidewalk, and landuse pixel behind an opaque building wall still runs its full fragment shader (baked noise texture sample, wetness, cloud shadows, lamp light-map lookup, 4 spotlights, and PCF sun shadow lookup) before its depth is tested.
   - Compounding this, `compareOpaque` (`drawOrder.ts:24-30`) sorts all `renderOrder = 0` opaque meshes by `a.program.id - b.program.id` before depth `z`, so `ground-elevated` (which does *not* write `gl_FragDepth`) frequently draws *before* the opaque building walls (`facadeRenderer.ts`, which biases `gl_Position.z` in the **vertex** shader and therefore preserves Early-Z!) that cover 50-75% of the screen in central Stockholm.

2. **Unsliced Main-Thread Build Spikes (`85-151 ms` at Sergels Torg)**
   - `buildScheduler.ts` can only stop at `yield` boundaries. At Sergels Torg, `98.8%` of the `11,611` slices finish under `10 ms`, `49` take `10-20 ms`, `22` take `20-40 ms`, `3` take `40-80 ms`, `1` takes `80-160 ms` (`151.4 ms`), and `perf:drive` hits a `165.2 ms` frame (10 dropped refreshes at 60 Hz). The remaining long slices sit in `buildSurfacesInto` merge/split finalizers, `planDeckSheetsJob`, `withinSag`, `openGroundJob`, and `placeBridgePiers`.

3. **V8 Garbage-Collection Pauses (`14.65%` of Build CPU)**
   - During streaming, `ThreeWorld` constructs and retires tens of thousands of temporary `LocalPoint` arrays, Clipper path wrappers, unpooled typed arrays, and `105,395` to `614,145` per-triangle inspection array references (`threeWorld.ts:4868, 4904`). Major V8 mark-sweep-compact cycles land inside `requestAnimationFrame` ticks as 15-45 ms pauses.

4. **Extra Full-Screen Post-Processing Render Target Switch Kept Under Load (`src/world/render/postEffects.ts:450-451`, `src/world/render/renderOptions.ts:530-542`)**
   - When `reversedDepthBuffer` is active (`EXT_clip_control`), `postPipeline` is required every frame so the scene renders into a `FloatType` depth attachment. However, `postEffects.chromaticAberration` is `true` by default on **all** quality presets (including `Performance`!) and is never turned off by `budgetedPostPass` even when `renderBudgetScale` drops to `0.35`. Having `chromaticAberration` on forces an extra full-screen blit/shader pass (`sceneTarget -> lensTarget -> default framebuffer`), flushing tile memory to DRAM an extra time per frame on mobile GPUs.

5. **Synchronous Shader Link Fallback in `programGate.ts` (`src/world/render/programGate.ts`)**
   - `programGate.ts` intercepts uncompiled meshes in `renderBufferDirect` so newly spawned ambient traffic cars or landmarks do not link shaders mid-draw, then calls `renderer.compile(stub, camera, targetScene)` for one gated mesh in `afterFrame()`.
   - However, on drivers without `KHR_parallel_shader_compile` (or when `renderer.render()` uses the compiled program on the very next frame before background driver threads finish linking), `gl.getProgramParameter(program, LINK_STATUS)` blocks the main thread for `15-80 ms` per unique GLTF material variant.

6. **Dynamic `InstancedMesh` Matrix Re-Uploads & Unculled Shadow Casters on Camera Turns (`src/world/render/viewRuns.ts:437-470`)**
   - When the camera rotates, `viewRuns` partitions instanced rows (`railings`, `piers`, `lamps`, `signals`, `furniture`) into `[inView | unseenInsideLodEdge | outsideLodEdge]` and marks `matrices.addUpdateRange(0, casting * 16)`. For meshes **without** a `lodEdge` (such as `railings:beams` with `156,528` built triangles at Sergels Torg or `84,024` at Nacka, and `bridge-piers` out to `375 m`), `casting` equals **100% of instances**, uploading the entire matrix buffer on view changes and submitting all distant instances into the sun shadow pass even though the `retro: true` sun shadow box is only `±105 m`.

7. **Two Post-Curtain Main-Thread / Worker Activity Bursts (`t = +1.5 s` to `+3.0 s` After Settle)**
   - Exactly `1.5 s` after the first world settles, `trafficVehicles.ts` begins fetching, parsing, cloning, normalizing, and gating up to 12 `car_90s_*.glb` templates.
   - Simultaneously (`< 2.5 s` after settle on Djurgarden), the moving `OPENING_RIDE` bus crosses `PRELOAD_MIN_SPEED = 2 m/s`, causing `predictStreamCenter` to fetch and decode `8` `.pbf` vector tiles and resample Mapterhorn WebP terrain in the background while `shaderWarmup` may still be finishing its `77` programs on slower devices.

---

### 4.4 Resolution of Two Open Determinism and Benchmark Mysteries

1. **Why street-layer lamp placement and occupancy can vary across runs (`src/world/threeWorld.ts:5688-5716`)**
   - Open question from [`docs/logs/2026-12-27-bridge-edges-in-slices.md`](../logs/2026-12-27-bridge-edges-in-slices.md): *"Find why the number of street lamps a street layer builds varies from run to run."*
   - **Verified Root Cause**: Inside `buildStreetInto` (`threeWorld.ts:5688-5716`), doorway pavement reservation checks `const cached = cachedFacades.get(building.id)`. When `cached` exists, it reserves `stoopDepthMeters = wall.doorstep?.depth ?? 0` plus `wall.doorstep?.dogLeg`. When `cached` is absent, it falls back to `resolvedDoorsFor(...)` with `stoopDepthMeters = 0` and no `dogLeg`. Because `pumpSkyline` populates `cachedFacades` opportunistically in whatever wall-clock milliseconds remain at the end of `world.pump(budgetMs)`, minor CPU timing differences change which buildings sit in `cachedFacades` when a street rebuild runs, mutating `PavementOccupancy` and shifting or suppressing nearby street lamps.

2. **Why `pnpm perf:build -- --shipped` failed its fingerprint check (`2dbbc189` vs `9e82f1ca`) and `street` legs reported jittering `street-light` prop counts (`61` vs `79`)**
   - **Verified Root Cause**: [`scripts/bench-world-build.mjs`](../../scripts/bench-world-build.mjs) pumps `while (world.pump(PUMP_BUDGET_MS)) {}` and `while (world.skylinePending()) world.pump(0);`, then immediately hashes the whole `scene` (including `world:prop-cells`) and `world.getProps()`. On the final slice where `scheduler.step()` finishes, `ThreeWorld.pump` spends the leftover fraction of the 12 ms budget inside `pumpPropCells(deadline, false)` (`threeWorld.ts:7017`), building however many `lampCells`, `treeCells`, or `farTreeCells` fit before `performance.now() >= deadline`. On Run 1, `baked = false` (cold JIT) and `baked = true` (warm JIT) had different leftover milliseconds in their final slice, leaving different partial prop cells in `world:prop-cells`. Draining pending prop cells (`for (let i = 0; i < 80; i++) world.pump(12)`) proved both builds converge to the **exact same fingerprint (`99aadd4f`) and exact same prop count (`1,913`)**.

---

## 5. Prioritized Optimization Roadmap

Items are ranked by player-visible smoothness and load-time return on engineering effort: **P0** (highest impact, minimal visual risk), **P1** (major draw-call, slice-stall, and startup bundle reductions), **P2** (memory, streaming, and asset pipeline polish), and **P3** (long-term renderer migration).

---

### P0: Immediate High-Impact Smoothness and Load Wins

#### P0.1 Restore Hardware Early-Z / TBDR HSR and Draw Opaque Building Occluders Before Ground

- **Evidence**: `pulledFragmentDepth` ([`src/world/render/depthBias.ts:130-143`](../../src/world/render/depthBias.ts)) writes `gl_FragDepth` in the fragment shader on roads, markings, sidewalks, ground shades, and landuse polygons even when `USE_REVERSED_DEPTH_BUFFER` is active, disabling GPU Early-Z. Meanwhile [`compareOpaque`](../../src/world/render/drawOrder.ts) leaves buildings and ground in the same `renderOrder = 0` bucket sorted by `program.id` first.
- **Files & Symbols**:
  - `src/world/render/depthBias.ts`: `pulledFragmentDepth`, `applyGroundSurfacePull`, `withLanduseDepthOrder`
  - `src/world/render/drawOrder.ts`: `compareOpaque`, `installStableOpaqueOrder`
  - `src/world/threeWorld.ts` / `src/world/buildings/facadeRenderer.ts`: `renderOrder` on `world:buildings`, `world:building-plinths`, `world:skyline`, `world:skyline-blocks`
- **Implementation Steps**:
  1. Set `renderOrder = -2` on opaque, non-alpha-tested building walls (`facadeRenderer` opaque wall batches without dither fade active, `building-plinths`, non-fading `skyline-blocks`) and `renderOrder = -1` on opaque elevated bridge decks (`world:roads`), keeping `ground-elevated`, `landuse`, `road-surface`, `pavements`, and `road-paint` at `renderOrder = 0`. Because `facadeRenderer` already biases depth in the **vertex** shader (`gl_Position.z`) without `gl_FragDepth`, the GPU hardware depth buffer fills first and immediately Early-Z-rejects every occluded `ground-elevated` pixel behind buildings.
  2. Under `USE_REVERSED_DEPTH_BUFFER` (where depth is 32-bit float `[1..0]` and all draped meshes are already cut along the exact triangles of the elevation lattice by `drapeOnLatticeJob`), move `applyGroundSurfacePull` and `withLanduseDepthOrder` from fragment `gl_FragDepth` to **vertex clip-space `gl_Position.z` pull** (matching `facadeRenderer.ts:134-156`, which already proved vertex clip-space pull is coplanar-safe on shared planes under reversed float depth), keeping `gl_FragDepth` only as the `USE_LOGDEPTHBUF` fallback.
- **Guide Cross-Reference**: [`performance_threejs.md`](performance_threejs.md) Tips 46 (preserve Early-Z; avoid fragment depth writes/discards on opaque passes), 48 (`reversedDepthBuffer`), and 45 (minimize expensive fragment shading on overdrawn pixels).
- **Expected Gain**: Eliminates 50-75% of expensive ground, landuse, pavement, and road fragment shader executions in built-up city views; directly improves mobile TBDR GPU frame rate (Mali-G57 / iPhone / Intel integrated GPUs).
- **Verification**: Run `e2e/app-smoke.spec.ts` + visual check at Nacka/Sergels Torg for zero road/marking/landuse z-fighting under both `reversedDepthBuffer` and forced `logarithmicDepthBuffer`, then compare `SpeedTest` `drawProbe` (`without roads and pavements`, `without ground`) on hardware GPU.

#### P0.2 Replace Per-Triangle JS Inspection Arrays with Compact Run-Length Tables

- **Evidence**: V8 GC is `#1` in CPU self-time (`2,950.6 ms` = `14.65%` at Sergels Torg). `threeWorld.ts:4868, 4904` (and landuse/building merged geometry builders) allocate `105,395` JS array elements at Sergels Torg `Balanced` and **`614,145` elements on `High`**, pushing one `WorldInspectionRecord` pointer per triangle and slicing it per tile (`Array.from(faces, (face) => records[face])`).
- **Files & Symbols**:
  - `src/world/inspection.ts`: add `InspectionFaceTable` (`{ ends: Uint32Array; records: readonly WorldInspectionRecord[] }`) and `lookupInspectionFace(table, faceIndex)` (binary search in `O(log K)` for `K` features, typically `< 200` per tile).
  - `src/world/threeWorld.ts`: merged landuse, water, road, footpath, roof, and skyline builders + `splitGeometryJob` face-remap path.
  - `src/game/inspectionDetails.ts` / raycast consumer in `terminalVelocityRuntime.tsx`: support `InspectionFaceTable` alongside legacy array/single-record `userData[INSPECTION_USER_DATA_KEY]`.
- **Implementation Steps**:
  1. When merging `N` feature geometries into one mesh, record one entry per feature (`ends[i] = cumulativeTriangleCount`, `records[i] = record`) instead of `push(record)` inside a `for (let face = 0; face < faceCount; face++)` loop.
  2. When `splitGeometryJob` splits a merged mesh into spatial tiles, emit a compact run-length builder (`appendFaceRecord(builder, record)`) that increments the current run's `end` whenever `record === lastRecord`.
- **Guide Cross-Reference**: [`performance_threejs.md`](performance_threejs.md) Tips 39 (avoid large transient JS allocations/GC churn) and 66 (typed arrays over boxed JS arrays).
- **Expected Gain**: Cuts `100,000-600,000` JS array references per snapshot to `< 2,000` run entries, removing several megabytes of pointer arrays from V8 mark-sweep traversal on every restream while leaving `perf:build` geometry fingerprints bit-identical.
- **Verification**: `pnpm check`, `tests/world/inspection.test.ts`, `tests/game/inspectionDetails.test.ts`, and `pnpm perf:build -- --location "Sergels"` (`--cpu-prof` GC share and slice histogram).

#### P0.3 Enable Wire Compression on `.glb` and `.ground-*.bin` + Eliminate Startup `DRACOLoader` Overhead

- **Evidence**:
  - `maja.glb` is `303.9 KB` raw vs `82.3 KB` Brotli (`-72.9%`), `ps1-character.glb` is `936.3 KB` raw vs `205.2 KB` Brotli (`-78.1%`), `bus_sl_red.glb` is `234.5 KB` raw vs `137.1 KB` Brotli (`-41.5%`), and `.ground-fine.bin` is `311 KB` raw vs `205 KB` Brotli. [`vercel.json`](../../vercel.json) sets `Content-Type: application/octet-stream` on `/worldcache/tiles/14/(.*)` specifically because Vercel compresses `application/octet-stream` and skips non-standard binary MIME types, yet `.glb` (`model/gltf-binary`) has no compressible header rule.
  - Out of 51 `.glb` files in `src/assets/models/`, **only `vehicles/winnebago.glb` uses Draco (`KHR_draco_mesh_compression`)**, while [`src/game/gltfLoaders.ts`](../../src/game/gltfLoaders.ts) statically imports and attaches `DRACOLoader` on every `gltfLoader()` call and `dist/assets/` ships `1,283.9 KB` raw of duplicate Draco JS/WASM files.
- **Files & Symbols**:
  - `vercel.json`: `headers` array
  - `src/assets/models/vehicles/winnebago.glb` (re-compress via `scripts/compress-models.mjs` / `gltf-transform meshopt`)
  - `src/game/gltfLoaders.ts`: `gltfLoader()`
- **Implementation Steps**:
  1. Re-encode `winnebago.glb` from Draco to `EXT_meshopt_compression` + `KHR_mesh_quantization` (matching the other 44 compressed models), and also run Meshopt + WebP + quantization on the three uncompressed outliers (`car_toyota_ae86.glb` `425.8 KB`, `car_dmc_delorean_1981.glb` `290.3 KB`, `horse.glb` `29.5 KB`).
  2. Remove eager `DRACOLoader` attachment from `gltfLoaders.ts` (or lazy-import `DRACOLoader` only inside `spawnedModel.ts` if an external Draco model is ever loaded) and clean up duplicate Draco decoder copies so Vite does not emit two `.wasm` and two wrapper chunks.
  3. Verify Vercel's `Content-Encoding: br` response header on `/assets/*.glb` in production; if `model/gltf-binary` is sent uncompressed (as `.pbf` was on 2026-12-22), add a `Content-Type: application/octet-stream` header rule for `/assets/(.*)\\.glb` in `vercel.json` (`GLTFLoader.load` parses `ArrayBuffer` regardless of `Content-Type`).
- **Guide Cross-Reference**: [`performance_threejs.md`](performance_threejs.md) Tips 24 (prefer Meshopt for fast decode), 29 & 89 (**always serve Meshopt GLBs with Brotli/Gzip wire compression**, as Meshopt optimizes byte locality specifically for LZ/Brotli), and **Modern Web Guidance** (`performance`: compress static binary/text transfers and eliminate unused WASM payloads).
- **Expected Gain**: Saves `~336 KB` on initial startup model downloads (`maja` + `bus` + `horse`), `~700 KB` on `ae86`/`delorean`/other vehicles, and drops `1.28 MB` raw of Draco decoder artifacts from `dist/assets/`.
- **Verification**: `pnpm run build:release`, inspect `dist/assets/` chunk list, and run `pnpm check` + `e2e/load-path.spec.ts`.

#### P0.4 Gate `chromaticAberration` Off on `Performance` Preset and Under `renderBudget` Pressure

- **Evidence**: `local--initial-performance.json` confirmed `applyQualityPreset(..., 'performance')` leaves `postEffects: { bloom: true, filmGrain: true, chromaticAberration: true }`. In [`postEffects.ts:450-451`](../../src/world/render/postEffects.ts), `chromaticAberration: true` allocates `lensTarget` and executes a second full-screen framebuffer pass every frame (`sceneTarget -> lensTarget -> screen`), and [`budgetedPostPass`](../../src/world/render/renderOptions.ts) (`:530-542`) only disables `bloom` at `budgetScale <= 0.7`, leaving `chromaticAberration` and `filmGrain` active even at `budgetScale = 0.35`.
- **Files & Symbols**:
  - `src/world/render/renderOptions.ts`: `QUALITY_PRESETS.performance`, `budgetedPostPass`
  - `src/world/render/postEffects.ts`: `PostPipeline`
- **Implementation Steps**:
  1. In `QUALITY_PRESETS.performance`, set `postEffects: { grade: 'neutral', bloom: false, filmGrain: false, chromaticAberration: false }`.
  2. In `budgetedPostPass(options, budgetScale)`: disable `chromaticAberration` whenever `budgetScale < 1` (eliminating the extra `lensTarget` render-target pass at the first sign of GPU overload), disable `bloom` at `budgetScale <= 0.7` (existing), and disable `filmGrain` at `budgetScale <= 0.5`.
  3. Alternatively, fold the 3-tap chromatic aberration offset directly into the final composite `RetroPass` / `GradePass` fragment shader when `bloom` is off so it never requires a separate `lensTarget` FBO even on `Balanced`.
- **Guide Cross-Reference**: [`performance_threejs.md`](performance_threejs.md) Tips 72-75 (fuse post-processing effects into one uber-pass; minimize render-target switches and full-screen bandwidth on mobile TBDR GPUs).
- **Expected Gain**: Removes 1 to 4 full/half-res FBO passes on `Performance` and under `renderBudget` scaling, directly cutting mobile memory bandwidth and fill-rate pressure.
- **Verification**: Update `tests/world/render/renderOptions.test.ts` / `postEffects` tests and verify `pnpm check`.

#### P0.5 Add Distance LOD / `lodEdge` to Bridge Railings and Clamp Shadow Casters to the Sun Shadow Box

- **Evidence**: At Nacka `Balanced`, `railings:beams` (`44,640` in-view tris, `84,024` built) + `railings:posts` (`7,440` in-view tris, `14,004` built) consume **`41.6%` of all rendered world triangles** and **`83.9%` (`57,360` tris) of all shadow-pass triangles**. At Sergels Torg `Balanced`, `194,040` railing triangles are built (`156,528` beams + `26,088` posts + `11,424` blocks). Furthermore, in [`viewRuns.ts:437-470`](../../src/world/render/viewRuns.ts), any `InstancedMesh` without `userData.lodEdge` uploads and shadow-casts **all** `given` instances out to `375 m`, even though the `retro: true` sun shadow map covers only `±105 m`.
- **Files & Symbols**:
  - `src/world/roads/bridgeRailings.ts`: beam/post geometry builders
  - `src/world/threeWorld.ts`: railing `InstancedMesh` setup & `lodEdge` assignment
  - `src/world/render/viewRuns.ts`: `sort` / `castAll` shadow-range partition (`isInside`)
- **Implementation Steps**:
  1. Split or LOD bridge railings at `~110-130 m`: use the corrugated profile near the player (`castShadow = true` with a `110 m` shadow/LOD edge matching the `±105 m` sun shadow frustum), and either a single 2-triangle flat strip (`castShadow = false`) or `ViewDetail` sub-pixel culling beyond `130 m` (a 0.3 m W-beam rail at 160 m is `< 0.45 px` tall at 448p).
  2. In `viewRuns.ts`, pass the active sun shadow reach (`shadowHalfExtent + shadowMargin`, e.g., `120 m` under `retro: true`) into `sort()` so `casting` never includes instances at `150-375 m` that lie outside the directional light's orthographic shadow camera.
- **Guide Cross-Reference**: [`performance_threejs.md`](performance_threejs.md) Tips 16 (`addUpdateRange` minimal upload range), 25 (aggressive mesh LOD), and 57-59 (tight shadow frustum and culling distant shadow casters).
- **Expected Gain**: Cuts Nacka in-view world triangles by `~35,000` (`-28%` whole-frame geometry), Nacka shadow-pass triangles by `~45,000` (`-65%`), and dynamic `instanceMatrix` buffer uploads during camera rotation by up to `75%`.
- **Verification**: `pnpm check`, visual check on Nacka highway interchange bridges, and `pnpm perf:build` / `SpeedTest`.

---

### P1: Draw-Call Consolidation, Dense-City Slice Slicing, and Bundle Splitting

#### P1.1 Code-Split Non-Initial UI Panels, Dev Tools, Radio Synth, and Story JSON out of `index-*.js`

- **Evidence**: `dist/assets/index-BpWVDtsu.js` is **`1,328.3 KB` raw (`477.8 KB` gzip / `429.3 KB` Brotli)**. [`src/App.tsx:1-144`](../../src/App.tsx) statically imports `DevToolsPanel`, `DevPerfPanel`, `DevGameLogPanel`, `DevStatePanel`, `WorldInspectorPanel`, `SpeedTest`, `AutoSpeedTest`, `MultiplayerPanel`, `SettingsPanel`, `SavesPanel`, `CharacterPanel`, `InventoryPanel`, `Phone`, `RadioMenu`, `VehicleSpawnMenu`, `radioStations.ts` (all procedural synth/Satie generators), and `terminalvelocity-opening.json`; only `OverMap` and `BusOverMap` use `React.lazy`. Also, `remoteAvatars.ts` dynamic imports are partially defeated by static imports elsewhere (`docs/todo/performance.md:48-50`).
- **Files & Symbols**:
  - `src/App.tsx`: wrap modal/drawer panels and dev tools in `React.lazy` + `<Suspense fallback={null}>`
  - `src/game/audio/radioStations.ts`: dynamic `import()` station synths when the radio switches on
  - `build-meta.ts` / `index.html`: keep `modulepreload` strictly on critical startup chunks so lazy chunks are not preloaded at boot (**Modern Web Guidance**: `optimize-preload-priority`)
- **Guide Cross-Reference**: [`performance_threejs.md`](performance_threejs.md) Tip 84 (lazy-load non-critical subsystems and debug panels) and **Modern Web Guidance** (`performance`, `optimize-preload-priority`, `identify-heavy-scripts`: minimize main-thread parse/compile blocking before first interactive frame).
- **Expected Gain**: Shrinks initial `index-*.js` by an estimated `350-500 KB` raw (`~110-160 KB` Brotli), reducing main-thread JS parse/compile time on mobile CPUs by `150-350 ms`.
- **Verification**: `pnpm run build:release` (verify `index-*.js` drops below `900 KB` raw and lazy chunks appear cleanly), `pnpm check`, and `e2e/app-smoke.spec.ts`.

#### P1.2 Slice the Remaining `85-151 ms` Dense-City Build Spikes (`Sergels Torg` / `Gamla Stan`)

- **Evidence**: At Sergels Torg, `perf:build` recorded `86.7-151.4 ms` worst slices and `perf:drive -- --location Sergels --speed 60` recorded a **`165.2 ms` worst frame** (`10.0 s` request-to-swap). V8 `--cpu-prof` pinned the remaining dense-city CPU concentrations in `buildSurfacesInto` (`threeWorld.ts:3425`, `449.0 ms` self), `withinSag` (`bridgeRailings.ts:264`, `417.2 ms` self), `buildRoadElevationProfilesJob` (`278.2 ms` self), `bridgeDecks.ts` (`near` `212.2 ms` + `planDeckSheetsJob` `177.0 ms`), `tunnelGeometry.ts` (`289.3 ms`), and `planRoadMarkingsJob` (`140.0 ms`).
- **Files & Symbols**:
  - `src/world/roads/bridgeDecks.ts`: `planDeckSheetsJob` (yield every `N` candidate deck pairs or via `deadline` check)
  - `src/world/roads/bridgeRailings.ts`: `withinSag` / `smoothRunJob` (yield per `M` edge samples rather than per whole multi-hundred-meter elevated viaduct)
  - `src/world/threeWorld.ts`: `buildSurfacesInto` (`placeBridgePiers` loop at `:4752`, `openGroundJob` / `splatLampLightJob`, and synchronous array concatenation before `mergeGeometriesJob`)
- **Implementation Steps**:
  1. Instrument `buildScheduler.ts` in `bench-world-build.mjs` (behind a `--trace-slices 20` CLI flag) to print the generator stack/label of every slice exceeding `20 ms`.
  2. Add inner segment-count yields (`if (++steps % CHUNK === 0) yield;`) inside `planDeckSheetsJob`'s `near` loop, `bridgeRailings.ts`'s `withinSag` viaduct scan, and `threeWorld.ts`'s `placeBridgePiers` loop.
- **Guide Cross-Reference**: [`performance_threejs.md`](performance_threejs.md) Tip 87 (keep per-frame main-thread work under 4-8 ms budget so 60 fps frames never drop) and **Modern Web Guidance** (`performance`: break up Long Animation Frames > 50 ms by yielding periodically to the main thread).
- **Expected Gain**: Drops Sergels Torg worst build slice from `85-151 ms` to `< 18 ms` and worst `perf:drive` frame from `165 ms` to `< 33 ms`, eliminating multi-frame freezes when driving into central Stockholm.
- **Verification**: `pnpm perf:build -- --location "Sergels" --runs 2` (verify `sliceHistogram` has `0` entries in the `>40 ms` buckets and identical `d89c131d` fingerprint) and `pnpm perf:drive -- --location "Sergels" --speed 60`.

#### P1.3 Collapse Draw Calls on `bus_sl_red.glb` (`35 -> 3`), Street-Light Cells (`16 -> 4`), Roofs (`12-14 -> 2-3`), and Traffic Cars (`7-8 -> 2`)

- **Evidence**:
  - `bus_sl_red.glb` uses **`35` primitives and `18` materials** for `9,446` triangles.
  - `street-lights` ([`src/world/props/streetLights.ts`](../../src/world/props/streetLights.ts)) creates **5 separate `InstancedMesh`es per 180 m lamp cell** (`poles`, `arms`, `heads`, `bulbs`, `bases`, plus `halos` at night), costing **`16` main draw calls + `13` shadow calls** at Nacka for just `2,244` triangles (`~140` tris/call).
  - `roofMaterialEntryFor` (`src/world/threeWorld.ts:1748-1768`) quantizes `style.roughness` in `0.05` increments into separate `MeshStandardMaterial`s, producing **`9-10` separate roof draw calls** (`10-390` tris each, plus `4` rooftop detail calls) at Nacka and Sergels Torg.
  - The 12 `car_90s_*` GLBs each have **`7-8` primitives** (`~2,700` tris); 15 parked cars in view add up to `105-120` draw calls.
- **Files & Symbols**:
  - `src/assets/models/vehicles/bus_sl_red.glb` & `car_90s_*.glb` (asset bake / `gltf-transform join --join-named`)
  - `src/world/props/streetLights.ts`: `createStreetLightInstances`, `createStreetLightMaterials`
  - `src/world/threeWorld.ts`: `roofMaterialEntryFor` (`:1748`), `withRoofPattern`
- **Implementation Steps**:
  1. **Street lights**: Merge the 4 non-emissive static parts (`pole`, `arm`, `head`, `base`) into **one** indexed `BufferGeometry` with vertex colors (`color` attribute carrying pole/head metal tones), leaving `bulbs` (emissive night switch) and `halos` (additive billboard) separate. That cuts street-light draw calls by **3x** (`16 -> 5-6` calls, `13 -> 3-4` shadow calls).
  2. **Roofs**: Pass per-building `roughness` (and flat roof `color`) as a vertex attribute into two shared materials (`pitchedRoofMaterial` with `vertexColors: true` and `flatRoofMaterial` with `vertexColors: true`) instead of minting a `MeshStandardMaterial` per `(color, roughness)` pair. That collapses `9-10` roof draw calls into **`2` draw calls** across every scene.
  3. **SL Bus & 90s Cars**: Bake solid-color sub-materials on `bus_sl_red.glb` into a small palette texture or vertex colors so the static bus body + interior draws in `1` opaque call + `1` glass call + wheels (`35 -> 3-6` calls), and join non-wheel body/trim primitives on `car_90s_*.glb` (`7-8 -> 2-3` calls), or use `BatchedMesh` / `InstancedMesh` for stationary un-entered roadside parked cars before a player enters or hits them.
- **Guide Cross-Reference**: [`performance_threejs.md`](performance_threejs.md) Tips 30 (keep mobile draw calls near ~100-200 total), 31 (`InstancedMesh`), 32 (`BatchedMesh` for multi-archetype static props/parked cars), and 33 (merge static same-shader geometry with vertex attributes).
- **Expected Gain**: Saves **`20-25` world draw calls** (`~20%` of `ThreeWorld` calls) plus **`30+` vehicle draw calls** on the opening bus ride and city streets.
- **Verification**: `pnpm check`, visual regression check on bus/lamps/roofs day & night, and inspect `WebGLRenderer.info.render.calls` via `?perfCapture=1`.

#### P1.4 Enable `coarseRuns` (`MeshoptSimplifier`) on Draped `pavements` for `Fine` / `Ultra` Ground

- **Evidence**: Switching from `Balanced` (`64 m` ground) to `High` (`8/16 m` ground) at Sergels Torg causes `pavements` to jump from `25,323` to **`230,603` in-view triangles** (`73%` of the entire frame; `160,744` tris at Nacka `High`) because `drapeOnLatticeJob` slices every sidewalk polygon across 8 m grid triangles while `pavements` only configure `uprightSize` (kerb riser culling) in `userData.viewDetail`, without `coarse` simplification.
- **Files & Symbols**:
  - `src/world/threeWorld.ts`: pavement mesh creation (`viewDetail` assignment)
  - `src/world/render/viewRuns.ts` / `src/world/render/coarseRuns.ts`
- **Implementation Steps**:
  1. Attach `coarse: { size: ..., error: ... }` to `pavements` (and `ground-elevated` on `8 m` grids if not already coarsened aggressively enough) in `userData.viewDetail`. Because `viewRuns.ts` already partitions `upright` kerb riser triangles behind `cut.upright` (`sortUpright`) and runs `makeCoarse` strictly over the flat `0 .. cut.upright` slab triangles (`viewRuns.ts:299`), adding `coarse` to `pavements` automatically simplifies distant flat sidewalk slabs while leaving near pavements and kerb drops untouched!
- **Guide Cross-Reference**: [`performance_threejs.md`](performance_threejs.md) Tips 25 (distance LOD) and 28 (`MeshoptSimplifier` locked-border decimation).
- **Expected Gain**: Cuts `High`-tier in-view triangles by **`120,000-170,000` triangles (`-45%` to `-55%`)** in central Stockholm.
- **Verification**: `tests/world/render/coarseRuns.test.ts`, visual check of distant sidewalks on `High` quality, and re-run scene triangle audit.

#### P1.5 Make Street-Layer Doorway Reservations Independent of `cachedFacades` and Drain `propCells` in `bench-world-build.mjs`

- **Evidence**: `threeWorld.ts:5688-5716` reads `cachedFacades.get(building.id)` during `buildStreetInto`, making street-lamp placement depend on wall-clock `pumpSkyline` progress; `scripts/bench-world-build.mjs` hashes `world:prop-cells` and `world.getProps()` before `pumpPropCells` finishes, causing `--shipped` to fail (`2dbbc189` vs `9e82f1ca`) and `street` legs to report varying prop counts.
- **Files & Symbols**:
  - `src/world/threeWorld.ts`: `buildStreetInto` (`:5688-5716`), plus optional `flushPropCells()` or `propCellsPending()` on `ThreeWorld`
  - `scripts/bench-world-build.mjs`: `benchShipped` (`:151`) and main build/street loop (`:218, :235`)
- **Implementation Steps**:
  1. Compute deterministic stoop depth/dog-leg reservation directly in a lightweight pure helper (or always resolve the building's facade/doorstep record for buildings within `streetReach` before doorway occupancy reservation) rather than branching on whether `cachedFacades` happened to cache that building already.
  2. Expose `propCellsPending(): boolean` (or drain prop cells alongside `skylinePending()`) in `bench-world-build.mjs` before calling `fingerprint()` and `propSummary()`, while still timing the curtain pump separately.
- **Expected Gain**: Restores 100% deterministic street-layer fingerprints across runs and makes `pnpm perf:build -- --shipped` a reliable zero-flake regression gate again.
- **Verification**: Run `pnpm perf:build -- --shipped --runs 3` and `pnpm perf:build -- --location "Sergels" --runs 3`, verifying identical street and full-world fingerprints on every run.

---

### P2: Memory Footprint, Shader Compile Polling, Asset Cleanup, and Streaming Polish

#### P2.1 Asynchronous `KHR_parallel_shader_compile` Polling in `programGate.ts`

- **Evidence**: `programGate.ts` calls `renderer.compile(stub, camera, targetScene)` for one newly arrived mesh in `afterFrame()` and un-gates it for the very next frame. Even when `KHR_parallel_shader_compile` is supported by desktop/mobile Chrome, drawing with a program on frame `N+1` forces the driver to block until background compilation completes if linking takes `> 16 ms`.
- **Files & Symbols**: `src/world/render/programGate.ts`
- **Implementation**: Use `renderer.compileAsync(stub, camera, targetScene)` (available in `three@0.185.1`, which internally polls `KHR_parallel_shader_compile` `COMPLETION_STATUS_KHR` across animation frames and falls back cleanly when the extension is absent), keeping the mesh withheld in `gated` until the returned Promise resolves!
- **Guide Cross-Reference**: [`performance_threejs.md`](performance_threejs.md) Tip 5 (`renderer.compileAsync()` to prevent shader compilation jank).

#### P2.2 Fix `ImageBitmap` and Material Texture Disposal Leaks + Lazy-Allocate `grassLayer`

- **Evidence**:
  - [`src/game/player/boxmanModel.ts:121`](../../src/game/player/boxmanModel.ts) calls `value.dispose()` on textures when swapping characters without calling `(value.source?.data as ImageBitmap | undefined)?.close?.()`.
  - [`src/game/spawnedModel.ts:157-160`](../../src/game/spawnedModel.ts) disposes `geometry` and `material` on spawned library models **without disposing any `THREE.Texture` properties on the material**, leaking WebGL textures in VRAM.
  - `createGrassLayer` in `threeWorld.ts:1949` allocates `13,008` triangles (`914 KB` of GPU buffers) eagerly even when `options.grass === false` (the default on `Performance` and `Balanced`).
- **Files & Symbols**: `src/game/player/boxmanModel.ts`, `src/game/spawnedModel.ts`, `src/world/landmarks/landmarkLayer.ts`, `src/world/terrain/grassTufts.ts` (or `threeWorld.ts`).
- **Implementation**: Centralize a `disposeObjectResources(root)` helper that walks materials, closes `ImageBitmap` sources (`tex.source?.data?.close?.()`), and calls `tex.dispose()`; lazily construct `grass:near` and `grass:far` buffers only when `grass.setEnabled(true)` is first called.
- **Guide Cross-Reference**: [`performance_threejs.md`](performance_threejs.md) Tips 36-38 (`ImageBitmap.close()` + full texture/material/geometry disposal).

#### P2.3 Deduplicate Rigged Character Animations (`34 -> 27` Shared Clips)

- **Evidence**: All 12 rigged character `.glb` files (`4,382 KB` raw total) embed 34 skeletal animations targeting the same 14-joint rig, whereas [`BoxmanClip`](../../src/game/player/boxmanAnimation.ts) (`:16-43`) only ever references **27** clip names. Baking 34 clips into every skin bloats each character GLB from `~30 KB` of mesh+webp texture to `275-936 KB` raw.
- **Files & Symbols**: `src/assets/models/player/rigged/*.glb`, `src/game/player/boxmanModel.ts`, `src/game/player/boxmanAnimation.ts`.
- **Implementation**: Strip the 7 unused clips immediately; optionally extract the 27 shared animation clips into one `boxman-animations.glb` loaded once at startup and retargeted onto lightweight mesh-only character skins (`~25-60 KB` each), accelerating character switches and multiplayer peer avatar loads.
- **Guide Cross-Reference**: [`performance_threejs.md`](performance_threejs.md) Tip 21 (strip unused animation tracks and share animation clips across identical skeletons).

#### P2.4 Quantize Normals, UVs, and Colors on Procedural Merged World Geometries

- **Evidence**: Built GPU buffer memory is `37.41-40.41 MB` on `Balanced` and **`119.82-129.66 MB` on `High`** (`ground-elevated` alone takes `37.3 MB` and `road-paint` takes `12.2-22.8 MB` on `High`) because all vertex attributes (`position`, `normal`, `uv`, `color`, `aSurfaceTone`, `aSurfaceGrowth`) are stored as 32-bit `Float32Array`.
- **Files & Symbols**: `src/world/render/mergeGeometriesJob.ts` and procedural surface builders.
- **Implementation**: Keep world-space `position` as `Float32Array` (required for sub-centimeter precision kilometer-wide around `WORLD_ORIGIN`), while packing `normal` into normalized `Int8Array` (`3-4 bytes` vs `12 bytes`), `color` / `aSurfaceTone` / `aSurfaceGrowth` into normalized `Uint8Array` (`1-4 bytes` vs `4-12 bytes`), and local pattern `uv` into `Int16Array` where bounded.
- **Guide Cross-Reference**: [`performance_threejs.md`](performance_threejs.md) Tip 23 (16-bit / 8-bit normalized `BufferAttribute` quantization cuts vertex bandwidth and VRAM by 40-60%).

#### P2.5 Stagger Post-Settle Ambient Burst and Add `long-animation-frame` Diagnostics

- **Evidence**: `1.5 s` after first settle, ambient traffic cars and `OPENING_RIDE` next-cell `.pbf` prefetch fire together.
- **Files & Symbols**: `src/game/terminalVelocityRuntime.tsx`, `src/game/vehicles/trafficVehicles.ts`, `src/performance/performanceCapture.ts`.
- **Implementation**:
  1. Wait until `shaderWarmup` finishes (or cap ambient traffic car template loads to 1 GLB fetch/clone every 250 ms) before spawning the 12 roadside car archetypes, and optionally bake the second Djurgarden `OPENING_RIDE` corridor cell into `vendor/worldcache/areas/` so the title-screen bus ride does zero live `.pbf` decoding or Mapterhorn resampling during the opening sequence.
  2. When `?perfCapture=1` is active, attach a `PerformanceObserver` for `'long-animation-frame'` (`LoAF`, Chromium 123+) inside `performanceCapture.ts` to record exact script attribution (`blockingDuration`, `scripts[].sourceURL`, `sourceFunctionName`) whenever a browser frame exceeds `50 ms` (**Modern Web Guidance**: `identify-heavy-scripts`).

---

### P3: Long-Term Architectural Track (`three` Upgrade & WebGPU / TSL)

- **Context**: [`docs/logs/2026-12-26-baked-noise-and-tsl.md`](../logs/2026-12-26-baked-noise-and-tsl.md) already tested TSL / `NodeMaterial` compatibility in `three@0.185.1` and verified two hard constraints:
  1. `WebGPURenderer` cannot be adopted incrementally because the world relies on **17 custom `ShaderMaterial`s**, **21 `onBeforeCompile` GLSL hooks** (`withLodFade`, `revealFade`, `rainedOn`, `withWear`, `withLampPools`, `applyGroundSurfacePull`, `matteShading`, `cloudShadow`, `fewLights`, etc.), custom multi-slice shadow FBO blits (`layeredShadowPasses.ts`), `programGate.ts`, `drawOrder.ts`, and a custom WebGL 2 `PostPipeline`.
  2. Running TSL `NodeMaterial` inside `WebGLRenderer` via `WebGLNodesHandler` crashes immediately when `scene.fog` is `FogExp2` (`fogDensity` uniform undeclared in generated GLSL).
- **Recommendation**: Do **not** attempt a partial TSL or `WebGPURenderer` swap while tuning smoothness. Execute P0-P2 on the battle-tested WebGL 2 pipeline first; treat WebGPU + TSL as a dedicated future milestone only if GPU compute culling or >500-call scenes become a goal, migrating all 21 `onBeforeCompile` modifiers into composable TSL node functions in an isolated branch with `FogExp2` verified on a newer Three.js release.

---

## 6. How to Use `performance_threejs.md` Safely in This Codebase

[`docs/performance/performance_threejs.md`](performance_threejs.md) contains 100 general Three.js r186 tips written with a strong `WebGPURenderer` and TSL (`three/tsl`) bias. Use the four-bucket classification below whenever consulting it for Terminal Velocity (`three@0.185.1`, WebGL 2):

### 6.1 Already Implemented (Often More Specialized Than the Guide)

| Guide Tips | How Terminal Velocity Already Implements It |
| --- | --- |
| **Tip 25, 28, 31** (LOD, Meshopt simplification, `InstancedMesh`) | `facadeRenderer.ts`, `nearTrees.ts`, `farTrees.ts`, `streetLights.ts`, `bridgePiers.ts`, `bridgeRailings.ts` use `InstancedMesh`; [`viewRuns.ts`](../../src/world/render/viewRuns.ts) + [`coarseRuns.ts`](../../src/world/render/coarseRuns.ts) perform 16-triangle sub-mesh frustum culling, `0.25 px` screen-size detail culling, and lazy `MeshoptSimplifier` far-block decimation. |
| **Tip 34** (`matrixAutoUpdate = false`) | [`stillTransforms.ts`](../../src/world/render/stillTransforms.ts) (`fixTransforms`) freezes static world object matrices right after placement. |
| **Tip 37** (Share materials across rebuilds) | `facadeMaterials`, `skylineMaterials`, `streetMaterials`, and `roofMaterials` live for the entire `ThreeWorld` lifetime specifically so streaming never triggers mass shader recompilation. |
| **Tip 48** (`reversedDepthBuffer`) | [`rendererSetup.ts`](../../src/world/render/rendererSetup.ts) enables WebGL 2 `reversedDepthBuffer: true` whenever `EXT_clip_control` and float color buffers exist, falling back to `logarithmicDepthBuffer: true`. |
| **Tip 53, 55-58** (Cap dynamic lights, static shadow caching, tight shadow maps) | [`fewLights.ts`](../../src/world/render/fewLights.ts) caps dynamic spotlights to `4` shared day & night (`bakedNight`); [`layeredShadowPasses.ts`](../../src/world/render/layeredShadowPasses.ts) caches static city sun-shadow depth in a second depth texture and renders the next shadow position ahead across `8` slices (`STATIC_SHADOW_SLICES = 8`), while street lamps bake into a 2D light-map texture (`lampLight`). |
| **Tip 63, 68** (Single render loop, monotonic clock, R3F imperative control) | `<Canvas>` runs under manual pacing (`framePacer.ts`), React state is decoupled from 60 Hz frame updates, and all world animations are pure functions of `setAnimationTime(seconds)`. |
| **Tip 80** (Cap pixel ratio / dynamic resolution) | `retro: true` renders at `448` vertical lines (`retroLook.ts`), and `renderBudget.ts` scales DPR down under load. |
| **Tip 86, 87** (Web Workers & frame-budgeted slicing) | PBF decoding (`vectorTileDecode.worker`), elevation decoding/grading (`ground.worker`), and Clipper polygon clipping (`surfacePlan.worker`) run in workers; main-thread world construction yields through `BuildScheduler`. |

### 6.2 Directly Applicable Right Now on WebGL 2 (`three@0.185.1`)

| Guide Tips | Where to Apply in Terminal Velocity | Roadmap Item |
| --- | --- | --- |
| **Tip 5** (`renderer.compileAsync()`) | Upgrade [`programGate.ts`](../../src/world/render/programGate.ts) from synchronous `renderer.compile()` to `renderer.compileAsync()` so `KHR_parallel_shader_compile` is polled across frames before unhiding new GLTF vehicles/landmarks. | **P2.1** |
| **Tip 16** (`BufferAttribute.addUpdateRange`) | Already used in `viewRuns.ts`, `nearTrees.ts`, `farTrees.ts`; tighten `casting` range in `viewRuns.ts` to the active sun-shadow radius (`±105 m`) so camera turns do not upload 375 m of off-shadow matrices. | **P0.5** |
| **Tip 21** (Trim & share skeletal animations) | Strip 7 unused clips (`34 -> 27`) and share one animation bank across all 12 `player/rigged/*.glb` skins. | **P2.3** |
| **Tip 22** (KTX2 / Basis GPU-compressed textures) | Applicable to the 8 poster `.jpg` textures (`580 KB`) and vehicle/landmark atlases to cut VRAM 4-6x and avoid main-thread image decode uploads. | Future P2 |
| **Tip 23** (Quantized 8/16-bit vertex attributes) | Pack `normal` (`Int8`), `color`/`tone`/`growth` (`Uint8`), and bounded `uv` (`Int16`) in `mergeGeometriesJob.ts` + quantize `car_90s_*.glb` and `horse.glb`. | **P2.4**, **P0.3** |
| **Tip 24, 29, 89** (Meshopt + Brotli wire compression) | Re-encode `winnebago.glb` (dropping Draco), compress `car_toyota_ae86.glb` & `car_dmc_delorean_1981.glb`, and ensure Brotli wire compression for `.glb` / `.bin` in `vercel.json`. | **P0.3** |
| **Tip 30, 32, 33** (~100 mobile draw calls, `BatchedMesh`, geometry merging) | Merge `bus_sl_red.glb` (`35 -> 3` calls), static street-light sub-parts (`16 -> 5` calls), quantized roof materials (`12 -> 2` calls), and `car_90s_*` primitives (`7-8 -> 2-3` calls) or batch stationary parked cars via `BatchedMesh`. | **P1.3** |
| **Tip 36, 38** (Texture & `ImageBitmap.close()` disposal) | Add `tex.source?.data?.close?.()` in `boxmanModel.ts` and full texture disposal in `spawnedModel.ts`. | **P2.2** |
| **Tip 39, 66** (Eliminate hot/large JS heap allocations, use TypedArrays) | Replace `105k-614k` per-triangle JS inspection arrays with `{ ends: Uint32Array, records }` run-length tables. | **P0.2** |
| **Tip 45, 46** (Preserve Early-Z, front-to-back occluder order) | Stop writing `gl_FragDepth` under `USE_REVERSED_DEPTH_BUFFER` in `depthBias.ts` and set `renderOrder = -2` on opaque building walls ahead of ground/roads. | **P0.1** |
| **Tip 57-59** (Cull distant shadow casters) | Stop casting sun shadows from railings and props beyond the `±105 m` shadow frustum. | **P0.5** |
| **Tip 72-75** (Fuse post-processing passes, cut FBO switches) | Disable `chromaticAberration` extra `lensTarget` pass on `Performance` and when `renderBudgetScale < 1`, or fuse into the final composite shader. | **P0.4** |
| **Tip 84, 85** (Code-splitting & selective preload) | `React.lazy` overlays/dev panels/radio in `App.tsx` to shrink `index-*.js` (`1,328 KB -> <900 KB`). | **P1.1** |
| **Tip 98** (Handle `webglcontextlost` / restore) | Verify `<Canvas>` / `terminalVelocityRuntime.tsx` surfaces a clean recovery prompt or restores shared world materials on mobile background context eviction. | Future P2 |

### 6.3 Dangerous Traps: Tips That Will Regress or Break This Engine If Applied Blindly

1. **Do NOT mix TSL `NodeMaterial` into the current `WebGLRenderer` scene (Tips 7-14, 43)**: `WebGLNodesHandler` in `three@0.185.1` throws a shader compile error when `scene.fog` is `THREE.FogExp2` (`fogDensity` undeclared; verified 2026-12-26).
2. **Do NOT use hardware `polygonOffset` alone on the `logarithmicDepthBuffer` fallback path (Tip 48 caveat)**: When `EXT_clip_control` is absent and `logarithmicDepthBuffer` activates, Three.js writes `gl_FragDepth` in every mesh's fragment shader, which causes WebGL's hardware `gl.polygonOffset` stage (computed from vertex depth before fragment shader execution) to be ignored. Only drop `gl_FragDepth` inside `#ifdef USE_REVERSED_DEPTH_BUFFER`, keeping `pulledFragmentDepth` for `#ifdef USE_LOGDEPTHBUF`.
3. **Do NOT dispose `facadeMaterials`, `skylineMaterials`, or `streetMaterials` on world rebuilds (Tip 36 caveat)**: Disposing shared materials per snapshot forces WebGL to re-link dozens of complex shaders mid-drive, which previously froze streaming for seconds (`AGENTS.md`). Dispose them only inside `ThreeWorld.dispose()`.
4. **Do NOT merge large kilometer-wide surface meshes without registering them in `fogCull` and `viewRuns` (Tip 33 caveat)**: Three.js frustum-culls a `Mesh` as an all-or-nothing bounding sphere. A kilometer-wide merged mesh without `viewRuns` forces the GPU to process 80-95% off-screen/fogged triangles every frame.
5. **Do NOT mutate `gl.shadowMap.enabled` imperatively inside R3F (Tip 68 caveat)**: `@react-three/fiber` re-applies `<Canvas shadows={...}>` on every React render with no dependency check, silently reverting imperative mutations (`AGENTS.md`).

### 6.4 WebGPU-Only Tips (Defer to P3)

Tips **1-4, 6, 15, 17-20, 50-51, 82, and 97** (`WebGPURenderer` init, WGSL compute shaders, `StorageBufferAttribute`, indirect GPU-driven frustum/Hi-Z occlusion compute, timestamp query sets via WebGPU pass descriptors, and bind-group layouts) require WebGPU and do not run on `WebGLRenderer`.

---

## 7. Measurement and Verification Playbook

Whenever implementing an item from Section 5, run the matching verification harness below and record before/after numbers in `docs/logs/`:

### 7.1 Fast Deterministic Build, Slice, and Fingerprint Gate (Node, No GPU Needed)

```bash
# 1. Build release precomputed areas + surface bake + production bundle
pnpm run build:release

# 2. Deployed Djurgarden start area on real 64 m ground (live vs deploy surface bake)
pnpm perf:build -- --shipped --runs 2

# 3. Suburban/interchange build + 3 street legs + restream across presets
pnpm perf:build -- --runs 2 --quality performance
pnpm perf:build -- --runs 2 --quality balanced
pnpm perf:build -- --runs 2 --quality high
pnpm perf:build -- --runs 2 --quality balanced --no-retro

# 4. Dense central Stockholm slice-spike stress test
pnpm perf:build -- --location "Sergels" --runs 2 --quality balanced

# 5. V8 CPU hotspot profile (writes .cpuprofile for flamegraph / self-time inspection)
node --cpu-prof scripts/bench-world-build.mjs --location "Sergels" --runs 1
```

**What to check**:
- A pure speed optimization that does not intentionally alter geometry **must** preserve the 8-hex-digit `fingerprint` printed by `perf:build` (once pending prop cells are drained; see P1.5).
- Watch `worstSliceMs` and `sliceHistogram` (`[<10ms, 10-20ms, 20-40ms, 40-80ms, 80-160ms, 160-320ms, >=320ms]`): smooth 60 fps streaming requires zero slices in the `>= 20 ms` buckets (`indices 2..6`).

### 7.2 High-Speed Streaming Keep-Up Gate (Node, No GPU Needed)

```bash
pnpm perf:drive -- --speed 30 --seconds 45
pnpm perf:drive -- --speed 60 --seconds 45
pnpm perf:drive -- --location "Sergels" --speed 60 --seconds 45
```

**What to check**:
- `past its 375 m reach in X% of frames` (target `0%` at `60 m/s` even in Sergels Torg, currently `22%`).
- `request to swap median / worst` (target `< 4.5 s` in dense city, currently `10.0 s` at Sergels Torg).
- `frames mean / worst` (target `worst < 33 ms`, currently `165.2 ms` at Sergels Torg).
- For real-corridor streaming across fresh vector and Mapterhorn WebP tiles from Nacka to Sergels Torg, temporarily install `sharp` (`pnpm add -D sharp`), run `pnpm perf:stream -- --speed 60 --offline`, and remove `sharp` before committing.

### 7.3 Browser Load Marks, `WebGLRenderer.info`, and Hardware GPU Ablation

```bash
# Terminal 1: start dev server
pnpm dev

# Terminal 2: automated frame-time & renderer.info capture
# Pass --hardware on a machine with a real GPU; omit in headless CI (uses SwiftShader)
pnpm perf:baseline -- --scenario initial-default,initial-performance --warmup 10 --duration 20 --hardware
```

**Interpreting SwiftShader vs Real GPU**:
- Headless SwiftShader rasterizes every pixel on the CPU (`~3 fps` at 1440x900), causing `renderBudget.ts` to step down to `0.35` and exaggerating fill-rate costs while hiding GPU driver bottlenecks like TBDR tile flushes, vertex bandwidth, and Early-Z rejection.
- **Always validate shader, Early-Z (P0.1), post-processing (P0.4), and draw-call (P1.3) changes on real hardware** using either `pnpm perf:baseline -- --hardware` or the in-game **Menu > More > Speed test** (`src/performance/speedTest.ts` + [`drawProbe.ts`](../../src/performance/drawProbe.ts)), which runs 3 scripted legs (*City by day*, *Woods by day*, *City by night*) followed by `gl.readPixels`-synchronized layer-hiding ablation timings (`everything`, `an empty world`, `corners only` via `gl.RASTERIZER_DISCARD`, `without roads and pavements`, `without ground`, `without water`, `without buildings`, `without trees, lamps and props`, `without sky`) to isolate exact vertex vs fragment vs per-layer GPU milliseconds on phones and laptops.

### 7.4 Mandatory Repo Done Gate

```bash
pnpm check      # ESLint + tsc --noEmit + all 455 Vitest files (5,055 tests)
pnpm test:lean  # check + 12 @lean Playwright smoke specs
```
