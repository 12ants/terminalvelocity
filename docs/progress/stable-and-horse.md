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
- Not done: the stable's mesh in the scene, and hooking the story beats to real player
  proximity.

## The horse (rebuilt 2026-12-25)

- `src/assets/models/animals/horse.glb` is written by `scripts/rig-horse.mjs` from the old
  morph-target horse in the git history: the same mesh in metres with 29 bones and no tack.
- `horseCoats.ts` (pure) colours it from a seed: eleven coats, each a little different,
  with blazes, white legs and pinto patches.
- `horseMotion.ts` (pure) is how it moves: stand, walk, trot, canter (8.5 m/s) and gallop
  (15 m/s) from its speed, a leap, and when nobody rides it eight idles by the clock (graze,
  look, nibble, toss, shake, paw, rear, rest). `horseModel.ts` puts that on the bones.
- `horseBody.ts` (pure) is where it is: `idle`, `mounting`, `mounted`, `dismounting`,
  gathering and losing speed, in the air, held out of deep water and off walls.
- `horseField.ts` (pure) says which fields have horses and where they stand, the same for
  everybody; `horseHerd.ts` keeps up to nine of them near the player; `horseRoam.ts` (pure)
  is what one does with itself: stands, wanders, runs, waits for somebody walking up, and
  bolts from a fast car or a shot. Any of them can be ridden.
- `src/game/player/riderPose.ts` (pure) is the rider: vaults up, sits bareback, rises to the
  trot, forward at a gallop, turns to aim, and down again. `riderRig.ts` bends the
  character's own arms and legs to it, so every character rides.
- The pistol, the shotgun and the crowbar work from its back, all the way round.
- Horses can be killed for meat, the player's own too when nobody is on it; see [wildlife](wildlife.md).
- `e2e/horse-riding.spec.ts` plays it: mount, shoot, ride, jump, dismount.

## Dog companion (item 16): removed 2026-10-21

The dog companion (`dogCompanion.ts`, `dogModel.ts`, `dogTrust.ts`, `dogDebugBridge.ts`,
`e2e/dog-companion.spec.ts`) was removed from the game and its tests on request, to keep
the work on roads, bridges, sidewalks and terrain. Its trust key `terminalvelocity.dog.v1` moved to
`resetGame.ts`'s legacy keys, so a reset still clears it from a returning player's
storage. The dev state panel shows the story state only. The design records stay in
`docs/superpowers/` for anyone bringing it back. See
`docs/logs/2026-10-21-dog-companion-removed.md`.
