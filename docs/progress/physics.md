# Physics

Part of the [progress folder](README.md). 

- **The walker keeps to slopes** (2026-12-05, `game/player/groundFollow.ts`): its ground
  snap eased every change of ground, a slope's included, and trailed a steady slope by its
  rate times the time constant (a run down a 20% hill floated ~0.3 m). A slope's change is
  now ridden exactly; only the bob and real steps are eased. A resting sphere no longer sits
  r(1 − cos θ) into a slope.
- The physics world is the in-house engine again (`physics/world.ts`), on 2026-11-06:
  cannon-es, the default from 2026-10-29, is removed with its adapter and dependency.
  The in-house engine steps everything: its own integrator, contacts and solver, the
  height-function ground, and breakaway props promoted in the tick that hits them. (The
  ray-swept fallback for a car over 50 m/s went on 2026-12-28 with the one car that could go
  that fast.) See
  `docs/logs/2026-11-06-physics-world-options-colliders.md`; cannon's time as the
  default is in `docs/logs/2026-10-29-cannon-physics-camera-and-start.md`.
- Building colliders follow the footprint (`world/buildings/footprintBoxes.ts`,
  2026-11-06): one box where the minimum rectangle stays within 0.3 m of the outline,
  rectangles cut on the outline's own lines where every facade is square to one frame, and
  otherwise a box behind every facade reaching to the far one, stacked at sharp corners,
  with a core where the walls do not reach. Over the shipped areas the collider area
  outside the outlines went from 478,896 m2 to 112 m2 and the hollow inside from 1.37
  million m2 to 6,183 m2, for 67,387 bodies instead of 23,183. Covers are cached by id and
  outline hash. See `docs/logs/2026-11-06-physics-world-options-colliders.md`.

## Prop physics

- `propProfiles.ts` (the per-kind density/anchor tables and collider builders for trees,
  street lights, signals, mailboxes, bus stops, benches, small furniture and masts) moved
  from `physics/` to `world/`: it is city vocabulary, not something the generic rigid-body
  engine should know about. Every importer (`physics/propLayer.ts`, `world/propRegistry.ts`,
  `world/registerWorldProps.ts`) and its test file moved with it. See
  `docs/logs/2026-08-12-move-propProfiles-to-world.md`.
