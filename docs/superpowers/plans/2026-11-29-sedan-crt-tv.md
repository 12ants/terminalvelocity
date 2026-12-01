# Sedan CRT TV Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A small low-poly CRT TV stands beside the newest sedan, playing the user's clip muted on loop, and can be knocked over.

**Architecture:** `src/game/crtTelevision/` holds four focused files: a pure placement
module, the model and screen shader, the video loader, and the assembled TV (model +
video + dynamic box body). `nackaRuntime.tsx` places one TV after a sedan spawns, syncs and
interpolates it like a gta vehicle, and removes it with its sedan.

**Tech Stack:** TypeScript, Three.js 0.185 (`VideoTexture`, `ShaderMaterial`), the in-house physics (`src/physics/`), Vitest (jsdom).

**Spec:** `docs/superpowers/specs/2026-11-29-sedan-crt-tv-design.md`

## Global Constraints

- Prefix shell commands with `rtk`; pnpm only.
- Imports: `@/...` across folders, `./x` within a folder. Tests mirror `src/` under `tests/`.
- Comments explain the why only. No emojis or em-dashes in code, docs or commits.
- Heading convention (from `basis` in `nackaRuntime.tsx`): `forward = (sin h, 0, cos h)`, `right = (-cos h, 0, sin h)`. The driver's door is on the vehicle's left (local +x), so the passenger side is `right`.
- TV size: 0.5 m wide (x), 0.42 m tall (y), 0.45 m deep (z); the screen faces local +z.
- One TV at most; one `<video>` at most.

## Review Focus

1. The passenger-side spot is inside a lamp post or a wall: the TV must not start overlapped and get launched. Runtime picks the first clear spot (Task 1 `pickCrtSpot`, tested).
2. The sedan goes (CLEAR VEHICLES, the vehicle cap, runtime dispose): the TV and its video go with it, nothing keeps decoding (Task 3 dispose test, Task 4 wiring).
3. The runtime is disposed while the clip is still downloading: no `<video>` source is set afterwards and no object URL leaks (Task 2 test).
4. Autoplay is refused (`play()` rejects, e.g. iOS Low Power Mode): no unhandled rejection, and the next key or pointer press starts it (Task 2 test).
5. The clip fails to download (offline, 404): the TV still stands with a dark screen and nothing throws (Task 2 test).

---

### Task 1: Placement

**Files:**
- Create: `src/game/crtTelevision/crtTelevisionPlacement.ts`
- Test: `tests/game/crtTelevision/crtTelevisionPlacement.test.ts`

**Interfaces:**
- Produces:
  - `interface CrtSpot { x: number; z: number; yaw: number }`
  - `crtTelevisionSpots(x: number, z: number, heading: number): CrtSpot[]`: the passenger-side spot first (2.3 m to the right, 0.5 m forward of the sedan's centre), then a fallback on the driver's side further back (2.3 m left, 1.8 m back, clear of the door). Both yaws are `heading + PI - CRT_TURN` and `heading + PI + CRT_TURN` respectively, `CRT_TURN = 0.5` rad, so each screen faces back along the car and turns partly toward it.
  - `pickCrtSpot(spots: CrtSpot[], isClear: (spot: CrtSpot) => boolean): CrtSpot`: first clear spot, else the first spot.

- [ ] **Step 1: Write the failing tests**
  - `places the first spot on the passenger side`: heading 0 at (10, 20) gives x close to 7.7, z close to 20.5.
  - `turns the screen back along the car and toward it`: heading 0, first spot; screen normal `(sin yaw, cos yaw)` has z < 0 (faces back) and x > 0 (toward the car at x 10).
  - `rotates with the sedan`: heading PI/2 at the origin gives the first spot's x close to 0.5, z close to 2.3.
  - `falls back to the driver's side`: second spot at heading 0 from the origin is x close to 2.3, z close to -1.8, screen normal x < 0.
  - `pickCrtSpot takes the first clear spot, else the first`.
- [ ] **Step 2:** `rtk pnpm vitest run tests/game/crtTelevision/crtTelevisionPlacement.test.ts`: FAIL, module not found.
- [ ] **Step 3:** Implement both functions.
- [ ] **Step 4:** Same command: PASS.
- [ ] **Step 5:** Commit `Place a CRT TV beside a sedan: the pure spot math`.

### Task 2: Clip asset and video loader

**Files:**
- Create: `src/assets/video/armborst.mp4` (from the upload: `ffmpeg -i <upload> -an -c:v copy -movflags +faststart`)
- Create: `src/game/crtTelevision/crtTelevisionVideo.ts`
- Test: `tests/game/crtTelevision/crtTelevisionVideo.test.ts`

**Interfaces:**
- Produces:
  - `CRT_CLIP_URL: string` (`new URL('../../assets/video/armborst.mp4', import.meta.url).href`)
  - `interface CrtVideo { texture: THREE.VideoTexture; video: HTMLVideoElement; dispose(): void }`
  - `createCrtVideo(url: string, fetcher?: typeof fetch): CrtVideo`: makes the `<video>` (`muted`, `loop`, `playsInline`, `defaultMuted`, `crossOrigin` unset), wraps it in a `VideoTexture` (sRGB, linear filters, no mipmaps), fetches `url` whole with an `AbortController`, sets `src` to a blob URL and calls `play()`. A rejected `play()` is caught and retried once on the next `keydown` or `pointerdown` on `window`. A failed fetch is logged with `console.warn` and leaves the screen dark. `dispose()` aborts the fetch, pauses, removes the gesture listeners, revokes the blob URL, clears `src` and disposes the texture.

- [ ] **Step 1: Write the failing tests** (stub `fetch` with a resolved `Response(new Blob())`, stub `URL.createObjectURL`/`revokeObjectURL`, spy on `HTMLMediaElement.prototype.play`/`pause`):
  - `plays the clip muted, looping and inline from a blob`: after the fetch settles, `video.muted`, `video.loop`, `video.playsInline` are true, `video.src` is the stubbed blob URL, `play` was called.
  - `retries a refused autoplay on the next key press`: `play` rejects first; no unhandled rejection; dispatching `keydown` on `window` calls `play` again.
  - `stays dark when the download fails`: `fetch` rejects; no throw; `src` never set.
  - `dispose before the download ends sets no source`: dispose, then resolve the fetch; `createObjectURL` never called (or its URL revoked) and `src` unset.
  - `dispose stops playback and frees the blob`: `pause` called, `revokeObjectURL` called with the blob URL.
- [ ] **Step 2:** Run the file: FAIL, module not found.
- [ ] **Step 3:** Encode the asset (check with `ffprobe` that it has one video stream and no audio), then implement.
- [ ] **Step 4:** Run the file: PASS.
- [ ] **Step 5:** Commit `The clip for the CRT TV, muted, and its looping video loader`.

### Task 3: Model, screen and body

**Files:**
- Create: `src/game/crtTelevision/crtTelevisionModel.ts`
- Create: `src/game/crtTelevision/crtTelevision.ts`
- Test: `tests/game/crtTelevision/crtTelevisionModel.test.ts`, `tests/game/crtTelevision/crtTelevision.test.ts`

**Interfaces:**
- Consumes: `CrtVideo`, `createCrtVideo`, `CRT_CLIP_URL` (Task 2).
- Produces:
  - `CRT_TV_SIZE = { width: 0.5, height: 0.42, depth: 0.45 }`
  - `createCrtTelevisionModel(screenTexture: THREE.Texture | null): { group: THREE.Group; screen: THREE.Mesh; dispose(): void }`: centred on the origin (the body's centre), flat-shaded shell with a tapered tube back, bezel, buttons, LED; `screen` named `'crt-screen'` on the +z face with a `ShaderMaterial` (uniform `map`, barrel curve, scanlines, vignette, `fog: false`, `toneMapped: false`, ends with `#include <colorspace_fragment>`). A null texture draws a dark screen.
  - `interface CrtTelevision { group: THREE.Group; body: RigidBody; place(x: number, groundY: number, z: number, yaw: number): void; sync(): void; dispose(): void }`
  - `createCrtTelevision(video?: CrtVideo): CrtTelevision`: dynamic body, one box collider with half extents `CRT_TV_SIZE / 2`, mass 18, friction 0.8, `userData { kind: 'crt-tv', category: CATEGORY_PROPS, mask: CATEGORY_ALL }`, no `propId`/`propKind` (so it is not a world prop). `place` stands it on `groundY` (centre at `groundY + height / 2 + 0.01`), sets the yaw, zeroes velocities, wakes it and syncs. `sync` copies body pose to group. `dispose` disposes the model and the video. Defaults to `createCrtVideo(CRT_CLIP_URL)`.

- [ ] **Step 1: Write the failing tests**
  - Model: `is the size of a small CRT` (box within 0.02 m of `CRT_TV_SIZE`), `puts the screen on the front`, `screen shader samples the clip` (uniform `map.value` is the texture passed), `dispose frees every geometry`.
  - TV (pass a fake `CrtVideo` with a spy `dispose`): `collider matches the model`, `place stands it on the ground facing yaw at rest`, `sync follows the body`, `dispose frees the video`.
- [ ] **Step 2:** Run both files: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run both files: PASS.
- [ ] **Step 5:** Commit `A low-poly CRT TV with a scanline screen and a knockable body`.

### Task 4: Runtime wiring

**Files:**
- Modify: `src/game/nackaRuntime.tsx` (`applySpawnVehicle` near line 3651, `removeGtaVehicle` near 3637, the tick sync after `physics.step` near 5430, the interpolation restore/record/present near 4253, 5519 and 5530)

**Interfaces:**
- Consumes: `crtTelevisionSpots`, `pickCrtSpot` (Task 1); `createCrtTelevision`, `CrtTelevision` (Task 3).

- [ ] **Step 1:** Refs: `crtTelevisionRef: CrtTelevision | null`, `crtSedanRef: GtaVehicle | null`, and a `TransformHistory` for the TV in `bodyHistoriesRef`'s style.
- [ ] **Step 2:** In `applySpawnVehicle`, after a sedan is added: create the TV if absent (add group to scene, body to physics), `pickCrtSpot` with `isClear` as a `physics.raycast` from the sedan's centre at 0.3 m over the ground toward the spot, ignoring the sedan body, mask `CATEGORY_PROPS | CATEGORY_BUILDINGS`, clear when nothing is hit within the distance plus 0.4 m; `place` it with `groundHeightAt`; set `crtSedanRef`. Spawned before the cap loop, so a capped-out old sedan cannot take the new TV with it.
- [ ] **Step 3:** In `removeGtaVehicle`, when the vehicle is `crtSedanRef`: remove the TV's group and body, `dispose`, null both refs.
- [ ] **Step 4:** Sync after `physics.step`; restore, record and present interpolation alongside the gta vehicles.
- [ ] **Step 5:** `rtk pnpm check`: lint, typecheck and all Vitest green.
- [ ] **Step 6:** Real-game check: `rtk pnpm dev`, then a Playwright script in the scratchpad that starts DRIVE from the title and spawns a sedan from the menu, screenshots both (TV beside the car, picture on the screen), and drives into it once to see it tip. Look at the screenshots.
- [ ] **Step 7:** Commit `Stand the CRT TV beside the newest sedan`.

### Task 5: Docs and done gate

**Files:**
- Create: `docs/logs/2026-11-29-sedan-crt-tv.md` (from `docs/logs/TEMPLATE.md`)
- Modify: `docs/PROGRESS.md` (the vehicles section)

- [ ] **Step 1:** Write the log and the PROGRESS entry.
- [ ] **Step 2:** `rtk pnpm test:lean`: report counts.
- [ ] **Step 3:** Commit, push `ccr-1ed0fdfb-gb84np`, open the PR.
