# Plan: world pass (draw area, fades, ad signs, road width, pavements)

Status: plan only, nothing implemented. Written 2026-11-07 from a read of the code, not a
change to it.

Six items from the request, in the order they should be built:

1. Road width default (decide first, it feeds item 5)
2. Smaller render area
3. Buildings fade in
4. Street lights fade in, in a random order
5. Pavements reach the buildings and curve at an angle
6. Ad signs: hitbox, and light on the boxman

Dependencies: item 1 before item 5 (pavement offsets come from `road.width`); item 2 before
item 3 (the fade's trigger is the near tier, whose size item 2 changes). Items 4 and 6 touch
the same lamp code and should land together or in that order. Run every hilly check with
the Hills setting at Real (the default is 0, the flat world).

## 1. Roads have their inherited width as default

### What was found

- Tiles carry no width. A decoded `transportation` feature has `class, subclass, layer,
  brunnel, surface, ramp, oneway, foot, bicycle, indoor, level, access, service`; there is
  no `width` and no `lanes`. So "inherited width" cannot mean data from the tiles.
- Width is assigned by class in `src/world/providers/maplibreProvider.ts:106` (the `widths`
  table, `absorbFeature` at about line 442) and ramps go through `rampWidth`
  (`roadStyle.ts:148`). The comment above the table records that these were narrowed on
  2026-11-06 from the values the repo inherited from nacka (motorway 13.6, trunk 11,
  primary 10, secondary 9, tertiary 8.5).
- The user-facing "Road width" setting (`WorldOptions.tsx`, `worldGeneration.ts`) is a
  multiplier already defaulting to 1 ("Mapped"). The procedural path
  (`resolveProceduralWorld.ts:214`) scales by `effects.widthScale`.

### Open question (answer before building)

Which reading is meant?

- A. Restore the pre-2026-11-06 inherited class widths as the table. This is a one-table
  change, plus the test and comment updates.
- B. Make the multiplier the only thing that varies and remove the in-code widening, so a
  road is its class's nominal OSM width unless the user widens it. The "Mapped" label and
  `hint="against each road's class"` already read this way, so B may already be true and
  the request may be about a different default (for example the procedural presets or the
  `Narrow` 0.85 choice).
- C. Per-road width inherited from a parent road (a ramp or service way takes the width of
  the road it leaves). Nothing in the code models a parent today.

Recommendation: confirm A or C with the requester. Do not touch B; it is already the
default.

### Knock-on effects whichever reading is chosen

- Lane count is `floor(width / 3.75)` of an interpolated width in the road shader. A width
  at or near a multiple of 3.75 flips the lane count. Keep every class clear of 7.5, 11.25
  and 15 (the existing 11.6 and 9 were chosen for this).
- Pavement station offsets, `generateNoSigns` (`road.width / 2 + NO_SIGN_SETBACK`), lamp
  and furniture setbacks all derive from `road.width`.
- Junction geometry (`roadJunctions.ts`) and bridge decks (`bridgeColliders.ts`) are sized
  from width; the bus corridor (`busCorridor.ts`) too.

Files: `maplibreProvider.ts`, `roadStyle.ts`, tests `tests/world/roads/roadStyle.test.ts`
and the provider tests. Invariant: widths feed the cached world data, so check whether the
committed area cache (`vendor/worldcache/areas`, emitted by `pnpm build:release`) bakes
widths and needs regenerating.

## 2. Decrease the area that roads, buildings and objects render in

### Current knobs

- `RENDER_QUALITY` in `src/world/render/renderOptions.ts:110`: per tier
  `buildingDistance` (350/500/650), `skylineDistance` (650/1000/1200), instance caps.
- Retro look caps: `RETRO_BUILDING_DISTANCE` 400, `RETRO_SKYLINE_DISTANCE` 850.
- The render budget scales `buildingDistance` down to `MIN_DISTANCE_SCALE` (0.75).
- `buildingDistance` also bounds lamps, furniture, signals, post boxes, footpaths and
  `lampLightRect`. Near tier is `NEAR_BUILDING_FRACTION` (0.5) of it.
- Fog: `fogDensityFor(skylineDistance)` ties density to the skyline distance, so shrinking
  `skylineDistance` alone thickens the fog and the world looks different, not just smaller.
- Roads and ground do not follow `buildingDistance`. Ground, landuse and ground roads are
  cut on the elevation grid out to 1.6 km (`groundMesh.ts`) and trimmed by fog culling
  (`fogCull.ts`, view depth). `WORLD_DATA_RADIUS` is 1300 (buildings) and 1500 (terrain) in
  `game/config.ts`, argued from a 420 m restream drift.

### Approach

1. Decide the target in metres per tier (a proposal: scale `skylineDistance` by about 0.7
   and `buildingDistance` by about 0.8; confirm). Change only `RENDER_QUALITY` and the two
   `RETRO_*` constants.
2. Keep fog consistent: `fogDensityFor` already derives density from `skylineDistance`, so
   fog gets denser by design. Check the horizon against the sky colour at each tier; if
   the fog looks too heavy, lower `FOG_OPACITY_AT_DRAW_DISTANCE` instead of keeping the old
   distance.
3. Name what bounds roads. Roads are bounded by fog culling and the 1.6 km ground cut, so a
   smaller skyline will not shrink road geometry by itself. Either lower the ground cut
   radius to fog reach plus drift (it is documented as exactly that) or accept that roads
   are already culled by fog. Measure with `pnpm perf:build` and `pnpm perf:baseline`
   before and after rather than assuming.
4. Re-derive `WORLD_DATA_RADIUS.buildings` from the new skyline plus the 420 m behind-the-
   centre allowance in `predictStreamCenter`; it may shrink too, which cuts snapshot size.

Invariants: build work stays sliced; do not reintroduce per-building allocation in the
visibility check; the skyline cut must stay hidden by fog (the stated reason fog and
distance share a number).

Tests to update: `tests/world/render/renderOptions.test.ts`, `renderBudget`,
`nightBalance.test.ts` (lamp reach and pool balance), any snapshot that pins distances.

Open questions: target distances; whether "other world objects" includes trees
(`treeInstances`) and water, or only buildings, roads and props.

## 3. Buildings fade in as they load

### Why it needs care

- Facade materials are shared for the world's lifetime and deliberately not disposed per
  rebuild, so the fade cannot be material opacity (it would fade every building at once
  and every rebuild).
- The near tier rebuilds up to four times a second. A fade keyed to "instance created"
  would restart for every building on every rebuild.
- Attribute budget: `createBatchMesh` (`facadeRenderer.ts:300`) binds nine custom
  attributes beside position, uv and the four instance-matrix columns, and the comment
  there says WebGL2 guarantees 16. That is 15 used. A new vec4 attribute does not fit;
  pack the fade into an existing attribute (for example widen `aDoorGlass` from vec3, or
  use the unused lane of `aFacadeColor`/`aFacadeParams`) and verify with a shader compile
  test.
- Skyline cells (`buildingSkyline.ts`) use their own `aSkyline` vec4 and shader.

### Approach

1. A first-seen time per building id, stored outside the rebuild (a `Map<string, number>`
   next to the scheduler or in `threeWorld`, pruned when a building leaves the near set
   for long enough). Time is read from the one animation clock (`setAnimationTime`), never
   an accumulator, so a dropped frame or rebuild changes nothing.
2. Write `fade = clamp((now - firstSeen) / FADE_SECONDS)` into the packed per-instance
   slot at build, and let the shader derive the live value from a `uTime` uniform so the
   buffer need not be rewritten per frame: store the first-seen time in the attribute, the
   shader computes `smoothstep` of `uTime - firstSeen`.
3. In the facade fragment shader, fade with a dithered discard (screen-space ordered
   dither against the fade value) instead of blending. Opaque path, depth writes and shadow
   maps stay as they are. The shadow depth material needs the same discard, otherwise a
   fading building casts a full shadow (or none).
4. Roof and doorstep meshes of the near tier need the same treatment or the shells fade
   while roofs pop.
5. A building moving from skyline to near tier should fade from its skyline appearance,
   not from nothing: keep first-seen only for buildings never seen at all; for ones that
   were in the skyline, start the near-tier fade at 1 (the skyline already drew them).
6. A fresh world (title screen, teleport, restream) fades everything from the first-seen
   time; a rebuild mid-session fades only the new ids.

Tests: a pure module for the first-seen/prune bookkeeping with its own Vitest file; shader
compile test for the attribute count; an e2e screenshot pair at t=0 and t=FADE to show the
change.

Open question: fade duration (proposal 0.6 s) and whether a building should also fade out
when it leaves the near tier.

## 4. Street lights fade in, in a slightly random order

### Current behaviour

`streetLightMeshes.ts:185` `setNight` drives lens colour, halo and the baked pool from one
`lampStrike(nightFactor)` curve ("so no part of a lamp is ever on while another is off").
The real spot lights in `lampLightRig.ts` multiply by `nightFactor` and a distance
weight. The baked pool is one lamp light map texture for the whole street
(`lampLightMap.ts`), so it has no per-lamp level.

### Approach

1. Per-lamp offset, seeded from a stable identity (position hash, the same trick as
   `noSigns` hashing `road.id`) so a rebuild never reshuffles the order. Offset in 0..1,
   applied as a shift of the strike threshold: lamp `i` strikes when
   `nightFactor > base + offset_i * SPREAD`.
2. Lens and halo are instanced: add a per-instance offset attribute and move the strike
   curve into the shader (or fill a per-instance colour/level array on `setNight` and
   upload; there are at most 650 lamps, so a per-night-step update is cheap).
3. The baked pool must follow the same offset or lit pools sit under dark lamps. Options:
   (a) bucket lamps into 4 groups and splat each into a colour channel of the map, then
   scale channels by their own strike level; (b) accept that the pool stays global and
   keep the stagger small enough that the mismatch is not visible. Recommend (a) if the map
   has a spare channel budget, else (b) with a measured spread; decide after reading the
   current channel use in `lampLightMap.ts` and `applyLampLight`.
4. Real rig lights: multiply the intensity by the picked lamp's own strike level so a lamp
   that is not yet lit has no light.
5. Keep `REAL_LAMP_LIGHTS` fixed (a changing light count recompiles every program).

Invariants: single curve for lens, halo, pool and rig; drive from `nightFactor`, a pure
function of the clock. Tests: `streetLightMeshes.test.ts`, `lampHalos.test.ts`,
`lampLightMap.test.ts`, `lampLightRig.test.ts`, `nightBalance.test.ts`; add a pure test
that the offset is stable for a given lamp and spread across 0..1.

Open question: how long the whole street takes to come on (proposal: spread across about
the first 25 percent of the dusk ramp).

## 5. Pavements stretch to the buildings and curve at an angle

### Current behaviour (`src/world/roads/pavements.ts`)

- Strip per side from stations `STATION` (2 m) apart, bisected to `REFINE` (0.5 m).
- `PAVEMENT_WIDTH` 2.4 m outward, but runs to a wall only if the facade is within
  `WALL_REACH` (1.5 m) of the pavement's own edge. Back-edge change is limited by `TAPER`
  (0.6 m per m) and `MAX_CONTINUED_TURN` (50 degrees) for continuations.
- Probes run out across the strip every `PROBE_STEP` (0.6 m), so a wall further than the
  reach leaves a strip of lawn.

### Approach (plain reading first)

1. Reach: raise the wall probe distance so a pavement extends to any building front within
   a new `WALL_REACH_FAR` (proposal 6 to 8 m) in the station's normal direction, subject to
   the existing blockers (another carriageway, water, a mapped footway, a junction corner).
   The pavement width becomes variable per station, up to that reach.
2. Angled buildings: where the facade is not parallel to the kerb, the back edge should
   follow the wall in a smooth curve, not step per station. Fit the back-edge offset with a
   limited second derivative (a low-pass of the probe results along the road, or a
   Catmull-Rom through the wall hits), and keep the existing `TAPER` as the maximum slope.
   Today a slanted wall gives stair-stepped stations simplified by `simplifyStations`; the
   smoothing should happen before simplification.
3. Do not let the wider pavement bury doors: keep the `BACK_LIP`, `MAX_FALL`, `MAX_RISE`
   rules so it stays level with the sill, and keep it under the lamps/furniture
   occupancy (`pavementOccupancy.ts`), which reserves the pavement for trees and posts.
4. The second reading, rounding junction corners between angled roads, already exists as
   `MAX_CORNER_INSET` and `CORNER_STEP`. Treat it as follow-up if the requester means it;
   do not change corner logic in this pass.

Dependencies: item 1 widths; lamps and ad signs read pavement clearance (`isPavementClear`
in `roadClearance.ts`), so a wider pavement changes which spots are clear. Check
`generateNoSigns` and `streetLights.ts` placement tests.

Invariants: planning stays a sliced generator (`PROBES_PER_YIELD`); the pavement is not a
collider (walkers step up through `PavementIndex.topAt`); no regressions to dropped kerbs
at path crossings. Tests: `tests/world/roads/pavements.test.ts` (add: wall at 5 m gets
paving to it; wall at 25 degrees gives a smooth edge; a doorway is not buried);
test with Hills at Real.

Open question: the maximum reach in metres and whether open squares and plazas should be
paved to the building line or only streets.

## 6. Ad signs: a hitbox, and their light on the boxman

### Hitbox

- `PropKind` (`propProfiles.ts:34`) has no billboard kind; the `billboard` string in
  `noSigns.ts` is an occupancy kind, not a prop. Signs are not registered in
  `registerWorldProps.ts`, so they have no collider.
- Recommend a static prop, not a knockable one: a knockable board would leave its baked
  light pool and light-shadow source behind (`lampLightMap.ts` noSignSpillSources,
  `lightShadows.ts` signShadowSources). Collider: two pillars (radius 0.1 at the ends of a
  3 m panel) plus a panel box from 1 m to the top (4.4 m including the frame), with the
  same yaw as the sign.
- Add a `'billboard'` kind with `anchorImpulse` effectively infinite (`anchorPerKg: 0` as
  for `fountain`), register through `registerWorldProps.ts` within
  `PROP_REGISTRATION_RADIUS`. The sign's face is a single instanced quad plus a glow quad
  (`createNoSigns`), so the registry's mesh/instance parts list can be empty for a static
  prop.
- The collider is a standing box on the pavement, so check it does not block the narrower
  pavements that item 5 widens, and that `NO_SIGN_FOOTPRINT` still matches.

### Light on the boxman

- The boxman (the player on foot) is lit by real lights and the emissive night glow
  (`nightGlow.ts`), not by the baked light map: the baked map only reaches facade and road
  shaders. The lamp rig (`lampLightRig.ts`) selects the nearest 4 street lamps with
  `selectLampLights`. Signs are not in that candidate set.
- Approach: add sign candidates to the rig. Expose signs from the world API the way
  `getStreetLamps` is (a `getNoSigns()` returning x, y, z, yaw, colour), pass both lists to
  the rig, and give each candidate a colour and range so the sign light is the poster's
  colour (`AD_POSTERS[].color`). Keep the number of real lights fixed. Keep the sign light
  without shadows (its shadows are already faked by `lightShadows.ts`).
- Cost accepted: `noSigns.ts` documents why signs avoid real lights (a real light costs
  every lit fragment in the scene). Spending one or two of the fixed rig lights on signs
  is the cost; reserve at most 1 of the 4 for signs so streets keep their lamp light.
  Alternatively, raise `REAL_LAMP_LIGHTS` to 5 and pay one more light everywhere; decide
  after a `perf:baseline` run.
- Fade: sign lights follow `nightFactor` and the same stagger as item 4, so they do not
  all switch on at once.

Tests: `tests/world/props/noSigns.test.ts` (collider placement), `propProfiles.test.ts`,
`registerWorldProps.test.ts`, `lampLightRig.test.ts` (sign candidates, weight, fixed
count). Open questions: knockable or static (this plan says static); whether the glow from
a sign should reach cars and the bus as well, which it will if it is a rig light.

## Cross-cutting

- Every item above changes world or game code, so run `pnpm test:all` and report counts;
  write a session log from `docs/logs/TEMPLATE.md` and update `docs/PROGRESS.md` and
  `docs/TODO.md`.
- Overlap with `docs/TODO.md`: the "Night, pavements and relief, next steps" section (line
  41) and the note at line 296 (roads popping in at the terrain draw distance) are
  neighbours of items 2 and 5; fold them into this work rather than duplicating.
- Branch per item, or one branch with one commit per item in the order above.

## Questions for the requester

1. Road width: restore the old class widths (A), or per-parent inheritance (C)? (B is
   already the default.)
2. Render area: the target distances per tier, and whether trees and water are included.
3. Fade durations for buildings (0.6 s?) and the lamp stagger (spread across how much of
   dusk?).
4. Pavement reach to buildings: maximum metres, and streets only or squares as well.
5. Ad sign hitbox static (recommended) or knockable.
