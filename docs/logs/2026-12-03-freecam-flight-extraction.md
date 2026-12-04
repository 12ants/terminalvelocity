# Extract the freecam flight maths into freecamFlight.ts

Date: 2026-12-03
Branch: `improve-clarity-and-hygiene` (open)
Worktree: none (in place)

## Scope

Shrink `nackaRuntime.tsx` (the project's largest file and its own #1 known gap) by lifting
the freecam's flight arithmetic into a pure, tested module, following the pattern already
set by `cameraRig.ts`, `nearbyPlaces.ts` and `blobControls.ts`.

## What moved

The freecam block in `nackaRuntime`'s useFrame did three things inline: seed the look
angles from the camera's facing, integrate one frame of look input into new angles, and
build the direction to fly along. All three are now pure functions in
`src/game/freecamFlight.ts`:

- `seedFreecamLook(facing)` — yaw/pitch from the direction the camera looks.
- `integrateFreecamLook(look, input)` — held-key rate (times real frame time) plus drag,
  pitch clamped to `FREECAM.maxPitch`.
- `freecamMove(look, input)` — the normalized forward/right move with vertical added on top.

The runtime keeps the imperative shell (the refs, `state.camera`, the `lookDt` bound from
`rawDelta`, the `YXZ` rotation order) and calls the module for the maths. `LOOK` is no
longer imported by the runtime; `FREECAM` still is (for `maxLookStep`, `speed`, `boostSpeed`).

## Why a module, not just a tidy-up

The direction a movement key flies is easy to get backwards, and the block already carried
a comment about a past bug where W flew away from the view. A pure function is the only
thing that pins that under test without a browser: `tests/game/freecamFlight.test.ts`
asserts W flies toward -Z at yaw 0 (the regression), that a diagonal is normalized, that
vertical is added after normalizing, and that pitch clamps. The behaviour is unchanged; the
maths is now checked.

## Trade-offs and things left undone

- The other inline pieces the known-gaps file lists (active-body/rig selection, the
  bus-cockpit-seat placement, the position/quaternion easing) are still inline: they mutate
  refs and `state.camera` and are not pure, so they need a different shape of change.
- `freecamMove` returns a small plain object per frame rather than filling a scratch
  `Vector3`. The block it replaced allocated three `Vector3`s per frame, so this is fewer
  allocations, not more.

## Verification

```
pnpm typecheck   # clean
pnpm lint        # clean (NODE_OPTIONS=--max-old-space-size=4096)
pnpm vitest run tests/game tests/App.test.tsx  # 99 files, 1166 passed, 2 skipped
pnpm vitest run tests/game/freecamFlight.test.ts  # 12 passed
```

## Follow-ups

- Extract the bus-cockpit-seat placement next; it is the other camera-side inline block.
- The position/quaternion easing needs a small state object to be pure; its own change.