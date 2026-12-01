# A cleanup pass over the cannon adapter, the start button and the camera

Date: 2026-10-29
Branch: `claude/amazing-pasteur-0ijyiy` (open)
Worktree: none (in place)

## Scope

A `/simplify` review of the work in
[2026-10-29-cannon-physics-camera-and-start.md](2026-10-29-cannon-physics-camera-and-start.md):
reuse, simplification, efficiency and altitude. No behaviour was meant to change, and
the exceptions are listed below.

## 1. The cannon adapter does less per tick

`src/physics/cannonWorld.ts`:

- **Statics get a cannon twin only when they enter the world.** Before, every static
  added got a `CANNON.Body`, its own `Material`, its shapes and their offsets. Most never
  enter. `propLayer.rebuildActive` re-adds up to 900 props every 45 m of travel; building
  900 twins was measured at about 2.2 ms, all in one frame and all of it garbage.
  Materials are now shared per friction and restitution pair. The wheeled chassis gets
  its own material, since its friction is lowered.
- **Statics in the cannon world are kept in their own list.** The step used to walk
  every static twice: thousands of building walls, to find a few dozen in the world. A
  static's pose is pushed once, when it enters, because nothing moves a static.
- **A sleeper nothing touched is neither pushed nor pulled.** Pushing set
  `aabbNeedsUpdate`, so cannon rebuilt the bounds of every knocked-over prop lying where
  it fell, every step. Pulling ran `updateBodyDerived` on each of them.
- **The `gatherStatics` probes are kept per entry** instead of rebuilt every tick: a
  probe, an AABB and two vectors per moving body, plus an array and a Map. The vehicle
  loop no longer builds a closure, a filtered array and a Set every tick.
- **Contact manifolds are built when asked for.** The debug overlay is the only reader,
  and the manifolds were 6 allocations per contact per tick. They are cached by tick, so
  the result is the same.
- **`world.getContactMaterial` always answers undefined.** No ContactMaterial is ever
  registered, so every lookup missed anyway. Each one built a `${i}-${j}` string key, per
  body pair and per contact, every substep.
- **Shared helpers replace hand-written copies:**
  - `categoriesInteract` and `aabbOverlaps`;
  - `aabbCentre` and `expandAabbAlongVelocity`, now exported from `types.ts`;
  - `SLEEP_DELAY`;
  - world.ts's ground friction and `GROUND_SURFACE_REACH`, which the patch now reads
    instead of retyping;
  - the breakaway rule, now `breakAwayIfStruck` in `world.ts`, which both engines call
    with their own closing speed.
- **`vehicles()` is off the `PhysicsWorld` interface.** The cannon world keeps its own
  list in `addVehicle` and `removeVehicle`. Only it ever read the list, and only through
  the wrapped legacy world.
- A dead `applyMass` re-check in the step and the unused `options` on
  `createEnginePhysicsWorld` are gone.

**One behaviour change:** the striker's swept bounds in the breakaway test now also
stretch along its vertical travel, because they go through the shared sweep. A falling
striker counts as reaching a prop below it up to v.y/60 m sooner. The closing speed is
still measured horizontally.

## 2. The start button is a camera pick

The corner start button used to go through `runtime.startGame()`, a `startRequested`
control flag, a frame-loop block, `applyOpeningOutcomeRef` and the pure
`startFromOpening`, to set the camera to chase. `settleOpeningHold` already ends the hold
whenever the camera leaves cinematic, which is how a HUD camera pick ends it.

The button now calls `chooseCamera(OPENING_RELEASE_CAMERA)`, the path the camera panel,
C and touch use. The rest is deleted. The hold ends on the frame after the click, as it
did.

## 3. Camera leftovers from the removed modes

- The crane's radius was `hypot(back, side) * 0.8 * 1.6`. It is now one constant, 1.28.
  Its doc and `CRANE_RATE`'s no longer measure against the retired orbit mode.
- `CameraSubject.aboard` had no reader left outside tests.
- `EXTERIOR_MODES` was a set of one mode. `MODE_BOOST_DEG` and `DOLLY_MODES` in speedFeel
  both now meant chase only.
- `BUS_SEAT_OFFSET` lost the eye height that only the passenger seat view read.
- Stale comments naming the hood, cockpit, top-down and seat views were updated in
  cameraRig, followCamera, cameraSettings, speedFeel and lampHalos.
- **The cabin walk is `steerWalker`**, with a look that no drag reaches. It is the same
  arithmetic it had copied, including the 0.55 backpedal.
- **Test fixes:**
  - The camera tests no longer pass the removed fifth argument to
    `resolveCameraPlacement`.
  - The earlier edit had shortened `at(0, 0, 0)` to `at(0, 0)` against a three-argument
    helper. That only worked because `Vector3` defaults z, and tsc does not see `tests/`.

## 4. Shared physics cases run on both engines

The ground, breakaway and `removeLayer` cases in `world.test.ts` now run through
`describe.each` over the in-house and cannon engines. The copies in `cannonWorld.test.ts`
are gone. What stays there is only cannon's: the bus mask, waking a sleeper, the car,
the wood-edge bank, tunnelling and rays.

## Trade-offs and things left undone

- **Substeps are still global.** The fastest body sets them for the whole world, so
  driving at 26 m/s runs two full cannon steps a tick and boost runs six. Counting only
  bodies near something solid would miss car-on-car hits.
- **The look-drag gate stays a list of subject kinds.** `control.mode !== 'bus'` reads
  better, but it differs in the moment the mode is 'bus' with no bus to ride.
- **Blob and ball backpedal.** The blob walk and `ballMotion` each still have their own
  0.55 backpedal. That code predates this work.

## Verification

```
pnpm lint       # clean
pnpm typecheck  # clean (plus a one-off tsc over the edited test files: clean)
pnpm test       # 168 files, 2060 tests passed
pnpm test:e2e   # 26 passed (8.8m), software WebGL, NACKA_E2E_CHROMIUM set to the
                # preinstalled Chromium (the pinned headless shell is not installed here)
```

## Follow-ups

- None new. The cannon items in `docs/TODO.md` stand.
