# cannon-es physics, a chase camera behind the player, three camera modes, and a start closer to the city

Date: 2026-10-29
Branch: `claude/amazing-pasteur-0ijyiy` (open)
Worktree: none (in place)

## Scope

1. Use cannon.js as the default physics engine.
2. Update the controls and camera so the chase camera looks the same way as the player
   character or vehicle.
3. Remove the hood, cockpit, top-down and orbit camera modes.
4. Start the journey closer to the city.
5. Go into the main game only on the X key or a discreet button.
6. Replace the "HUD" button with a discreet dash/x button.

## 1. cannon-es behind the existing `PhysicsWorld`

`cannon-es` 0.20.0, the maintained cannon.js and the engine gta11 runs on, steps the world
by default (`src/physics/cannonWorld.ts`). The in-house engine is still there behind
`?physics=legacy` (`src/physics/engine.ts`).

cannon replaces the in-house dynamics. It does the integration, contacts, the solver,
friction, restitution and sleeping. The rest of `PhysicsWorld` stays as it was, because
every caller depends on it and cannon has no equivalent:

- **The `RigidBody` records stay the game's bodies.** Each step pushes them into their
  cannon twins, steps, and pulls the result back. The car's raycast suspension, the
  gta11 flight models (which write angular velocity directly) and the walker's
  controller-placed body all keep acting on the record, and cannon starts from whatever
  they left. Mass and inertia are copied from the record rather than left to cannon,
  whose estimate boxes a whole compound. The damping rate is converted, because the
  records use `e^(-d dt)` and cannon uses `(1 - d)^dt`.
- **The ground is a height function.** A cannon Heightfield per body was tried first. Its
  pillar sides caught the car's chassis at the crest of the wood-edge ramp in
  `terrainDriving` and stopped it from 17 m/s to 1 m/s in two ticks. A single tilted
  plane under each body overshot past the crest at the ramp's grade, and the bumper hit
  that instead. What shipped is a 3x3 grid of thick boxes under each moving body, each
  fitted to the ground at its own four corners. A cell's chord across a crest lies below
  the ground, not above it. A cell steeper than 1 in 1 is a landuse step with its edge
  slope off, and is laid flat at its centre height rather than tilted into a ramp up a
  kerb.
- **A wheeled chassis whose springs are carrying it gets its patch dropped 0.35 m.** Up
  the ramp the springs bottom out and the chassis box comes within centimetres of the
  crest. The in-house engine only tests box corners against the ground and never saw
  that; cannon stopped the car dead on it. With two or more wheels down, the car meets
  the ground through its wheels. With fewer (airborne, on its side, on its roof) its body
  is solid against the road again. Chassis friction is also lowered to 0.12, because
  cannon caps friction per contact at `mu * g * m` regardless of load.
- **Statics.** The prop and building layers hold thousands of statics. Only those within
  2 m (plus this tick's travel) of something moving are put in the cannon world, found
  through the in-house grid broadphase. Each one leaves after a second with nothing near
  it.
- **Breakaway props** are promoted to dynamic *before* the step that hits them. The test
  is the striker's momentum toward the prop against its `anchorImpulse`, the same rule as
  before but evaluated ahead of the step. That way the hit that dislodges a post is the
  hit that throws it.
- **Fast movers.** cannon has no continuous collision. The step is split so no body
  travels more than 0.4 m per substep, with at most six substeps, which stops a car at
  200 m/s at a thin post.
- **Rays** (wheel probes, the camera boom, the walker's footing) still use the in-house
  geometry, which understands the height-function ground.

`world.ts` gained `vehicles()` so the cannon world can run the vehicles' springs before
it steps.

## 2. The chase camera looks the way the player faces

On foot, gta11's camera-relative walk is gone. With the camera free and the walker
turning to face its stick, the chase view ended up looking at the walker's side or face
as soon as it turned. Now A/D turn the walker at `personTurnRate` (2.6 rad/s), W walks it
forward, and S backs it off at 0.55 of the pace, which is the same steering the bus
cabin walk already used (`steerWalker` in `lookControls.ts`). The camera sits behind the
walker's heading.

The look drag is now one offset from the followed body's heading for every body, foot
included. It recentres 1.4 s after the drag stops, as the vehicles already did. Walking
forward while looking aside turns the walker toward the view at 4 rad/s and shrinks the
offset by the same amount, so the camera holds still while the body comes round under
it. That is how a mouse or the touch look pad steers. A vehicle spawned on foot appears
where the view looks, not where the walker faces.

## 3. Three camera modes

`CAMERA_MODES` is now chase, cinematic and freecam. Removed:

- The hood and cockpit rig fields and the first-person look-pitch path.
- `riderEye.ts`, the bus passenger seat that cockpit was.
- `isEyeInsidePerson` and the visor/boxman hiding it drove.
- The orbit clock (`cameraModeEnteredMsRef`).
- The top-down exceptions to ground clamping and shadow lead. `shadowLeadSector` no
  longer takes a mode.

The cinematic director's crane read the orbit radius. It now uses four fifths of the
flank's reach, which is where orbit sat.

A saved camera choice of a removed mode normalises to chase, because `isCameraMode`
rejects it.

## 4. A start closer to the city

The old opening route (Saltsjöbadsleden to Ryssbergen South, 5 km) was sampled every
50 m. Candidates were taken 15-22 m either side of the route and filtered with the same
predicates `openingRide.test.ts` holds the start to:

- `isSafeSpawnPoint`;
- the nearest drivable way is drawn, at grade, not a service road or a construction way,
  and 10-30 m off.

The new start is the point 3.25 km along, at 18.176857, 59.309383, 15 m from a secondary
road. It is 6.2 km from Gamla Stan instead of 8.9 km. The ride from there is the old
route's tail, 1.8 km, all on tiles already in the cache. The tiles carry no name for the
road, so `START_LOCATION_NAME` is 'Nacka' rather than a guessed street name.

`openingRide.test.ts` now asserts the new brief:

- the first 1.5 km heads toward the centre (mean cosine above 0.8, none at or below 0.5);
- the start is within 6.5 km of Gamla Stan;
- buildings within 80 m average at most 8, with at most 20 at the densest. Measured: 6.2
  and 17. The old "sparse" bound of 3 belonged to the woods;
- the route is 1.5-6 km long.

The on-road, through-building, traffic, corner and start-placement checks are unchanged
and pass.

## 5 and 6. X starts the game; the corner dash

The opening hold (`openingCinematic.ts`) is now released by X alone, or by the corner
button, which calls `runtime.startGame()` and goes through `startFromOpening`.

- While the film holds, every other game key (single characters, Space, arrows; C
  included) is swallowed in the capture phase. Clicks no longer release it.
- Tab, Escape, function keys, chords and keys typed into a text field pass through.
- X is consumed on release, so the first frame of the game does not open curled into the
  ball.
- PRESS X TO START is the hint over the film. The touch controls stay hidden until the
  game starts.
- The runtime announces the hold through `onOpeningHold`.

The corner button that read "HUD" is now a 44 px round target showing a faint dash, which
turns to an x while its menu is open. Over the film it is the start button, an x with a
salmon ring. Starting the game does not force the HUD up: the zen boot (HUD hidden until
Z) is kept as designed.

## Trade-offs and things left undone

- The legacy engine's tests (`world.test.ts`, `vehicle.test.ts`, `terrainDriving.test.ts`)
  still test the legacy engine. The cannon world has its own file, `cannonWorld.test.ts`,
  and the gta11 vehicle suite now runs on both engines. Run against cannon, a handful
  of the 43 legacy assertions differ by design:
  - a low-friction crate does not slide down a 1-in-5 bank (cannon's per-contact friction
    cap);
  - the car climbs the wood-edge ramp about 4% slower;
  - a slope-0 landuse step is not a wall;
  - the 200 m/s post contact lands one tick later. The car still stops short of the post.
- The walker plays its forward walk clip while backing off on S. gta11's GLB has no
  walk-back clip.
- Mobile: the touch stick now turns and walks rather than walking camera-relative. That
  matches the keyboard but has not been tried on a phone.

## Verification

```
pnpm lint       # clean
pnpm typecheck  # clean
pnpm test       # 168 files, 2059 tests passed
pnpm test:e2e   # 26 passed (12.5m), software WebGL
```

Headless play-through on swiftshader: the opening holds through W, C and a click, X
starts it, B gets off, W walks with the camera behind the walker, A turns walker and
camera together, and a spawned sedan and helicopter can be entered and driven or flown.

## Follow-ups

- Mirrored into `docs/TODO.md`: cannon rays, friction calibration, slope-0 steps as
  walls, a long session on real hardware before the legacy engine can go.
