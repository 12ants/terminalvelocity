# Stable, horse and the removed dog

Part of the [progress folder](README.md). 

## Stable, tranquilizer, horse (item 15)

- `src/world/procedural/siteStable.ts`: deterministic stable siting — an OSM-tagged
  candidate (`amenity=stable`, `building=stable`, `leisure=horse_riding`,
  `sport=equestrian`) within `STABLE_OSM_MATCH_RANGE_METERS` if present, otherwise a
  forest-clearing placement inside a `forest`/`wood` polygon. Reuses `vegetation.ts`'s
  `hashed(seed, a, b)` FNV-1a hash for determinism, the same pattern the tree scatter
  uses. `docs/2026-08-04-stable-tile-probe.md` records that the live OpenFreeMap tile
  schema this game fetches does not currently carry stable-related tagging at either the
  `building` or `poi` layer — confirmed against real decoded tiles, not assumed — so the
  procedural path is the one that fires in this game today; the OSM path is kept for any
  differently-sourced `WorldData`.
- `src/world/stableStructure.ts`: an independent static collision body for the stable
  (`createStableBody`), built directly on `src/physics`'s box-collider primitives. Item 4
  (building collision frames) is not implemented anywhere in the repo — there is no
  per-building collider registration to extend — so this does not depend on it; it should
  fold into a general building-collision path if item 4 lands later. Visual mesh/geometry
  (walls, roof) is not built; only siting and collision are, per this item's own scope
  note that visual fidelity is secondary to a correct, tested body.
- `src/game/vehicles/horseBody.ts`: the horse as a controllable body — a pure gait/mount state
  machine (`HorseState`, `mount`/`dismount`/`stepHorse`), explicitly not a copy of
  `carryDrivenBody` (which drives a physics body's pose from an externally-computed
  model; the horse's pose *is* the state, driven by player gait/turn input and
  terrain-followed via an injected `terrainHeightAt`-shaped function every step). Mount
  range and the mount/dismount transition mirror the car's enter/exit-vehicle proximity
  pattern in `terminalVelocityRuntime.tsx` without sharing its implementation.
- Not done: wiring any of the above into `terminalVelocityRuntime.tsx`'s render loop/scene graph
  (spawning the stable mesh, rendering/controlling the horse model, adding a `PlayerMode`
  for riding, hooking the story beats to real player proximity). That file is a ~2400-line
  single frame loop already carrying the car/bus/on-foot modes; the risk of a blind
  integration outweighed what this pass could verify. Everything landed is pure,
  unit-tested logic per the item's own testing requirement — see the dated session log for
  exact counts.

## Dog companion (item 16): removed 2026-10-21

The dog companion (`dogCompanion.ts`, `dogModel.ts`, `dogTrust.ts`, `dogDebugBridge.ts`,
`e2e/dog-companion.spec.ts`) was removed from the game and its tests on request, to keep
the work on roads, bridges, sidewalks and terrain. Its trust key `terminalvelocity.dog.v1` moved to
`resetGame.ts`'s legacy keys, so a reset still clears it from a returning player's
storage. The dev state panel shows the story state only. The design records stay in
`docs/superpowers/` for anyone bringing it back. See
`docs/logs/2026-10-21-dog-companion-removed.md`.
