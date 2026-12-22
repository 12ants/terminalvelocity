# Progress

What exists today, grouped by area. Newest work first within each group. Session-level
detail lives in `logs/`; this is the standing summary.

> Development history before 2026-12-05 (session logs, specs and plans) lives in the
> git history; this file keeps the standing summary.

## Repository

- 2026-12-22: footways lie on the bridges they run along, level with the street
  (`deckFootways.ts`): Slussen's stood 3 m over its bridge's foot, Skanstull's up to 12 m under.
  Decks that meet have no pale line across the asphalt, no parapet turning into the road, no
  torn sidewalk edge, and one railing per bridge. Ledges went from 143 to 83 over 18 places
  ([log](logs/2026-12-22-footways-on-their-bridges.md)).
- 2026-12-22: roads carried far over what they need are let down. Gullmarsplan's trunk road
  peaked at 58 m and landed twenty metres over its hill, over a road it passes under; it
  peaks at 46.5 now. A pass on the finished heights that only lowers, to what clears, lands
  and joins (`overliftedRoads.ts`, [log](logs/2026-12-22-overlifted-roads.md)).
- 2026-12-22: decks cut where they part. A slip road level with a motorway where it leaves
  it was one deck sheet with it all the way, stretched between the two like a tent, up to
  10 m high at Gullmarsplan and Gröndal. It is now cut where the two were last level
  (`splitDivergingJob` in `bridgeDecks.ts`). Bridge
  carriageways that sagged 2 to 8 m under their twins at Gröndal, Essingeleden and
  Gullmarsplan are level with them. `road:survey` counts such banks
  and pairs, and steps under a wheel ([log](logs/2026-12-22-decks-cut-where-they-part.md)).
- 2026-12-22: precomputed areas are written under content-hashed names and cached for good,
  and the service worker drops cached areas and tiles their manifest has retired, so a
  returning player no longer keeps the first start area they ever loaded. Vercel compresses
  the map tiles, and stores the answer for an empty landmark tile
  ([log](logs/2026-12-22-vercel-caching.md)).
- 2026-12-22: the start area's surfaces are planned at deploy. `build:release` builds the
  world the game would, on its real ground (sharp decodes the elevation tiles in Node), and
  ships what the build planned: road surface tiles, sidewalks, kerb drops, door paving and
  landuse levels (`roads/surfaceBake.ts`, 0.30 MB brotli). The first build takes what matches its own
  inputs and plans the rest live, so the world is the same to the fingerprint
  (`pnpm perf:build -- --shipped`). In Node a build goes from 2.1 to 1.4 s; in the browser,
  where workers already plan the tiles, the main thread saves about 0.3 s of 2.6 s
  ([log](logs/2026-12-22-surfaces-planned-at-deploy.md)).
- 2026-12-22: bridges, found by screenshot. Västerbron's footways sagged up to 7 m under
  its street and the deck sheet joined them in a bank 5.3 m high along each side; a path
  level with its carriageway at both ends now follows it however deep it sags. Every
  footbridge's walls were a scatter of holes, the path's edge fade running on them. Piers
  span 24 m to 60 m by the height of the deck, not 24 m throughout
  ([log](logs/2026-12-22-footbridge-walls-pier-spans.md)).
- 2026-12-19: bridge decks and cuttings, found by screenshot. A deck's walls and underside
  are concrete, lit by the sun the ground throws back up, where they were asphalt (or a
  shade of it) and black from the street under every overpass; the asphalt's night fill
  is kept off them. A cutting wholly inside a park left the park a hole its mound does not
  draw, so the lawn lay over the trench and only the parapets stood out of it (Slussen); a
  cut park is now split across each hole. Over the 16 named survey places that was 428
  holes in 113 landuse polygons. Road survey totals unchanged
  ([log](logs/2026-12-19-deck-concrete-parks-over-cuttings.md)).
- 2026-12-19: tunnels and roads. Road paint in a tube is lit by the tube; the tube's light
  combines its fittings as a union and rolls off under white, and its walls are a darker
  cream. A rail tunnel's mouth runs into a 30 m throat that darkens to its end wall, lit by
  the scene, with the track drawn into it. A street at grade over a tunnel's dug approach
  digs it to the least headroom and roof (3.1 m): Norrmalm's two street-covered portals
  stood 1.85 and 2.11 m out of the ground, now 0.05; the portals still over the ground at
  Slussen are behind building facades. Cutting walls carry lights every 18 m, staggered,
  switched with the street lamps and baked into the lamp light. Opposite one-way
  carriageways that overlap get a double line where they meet. Road survey totals over the
  16 named places unchanged ([log](logs/2026-12-19-tunnels-roofs-lights-medians.md)).
- 2026-12-18: landuse no longer flickers along the tile seams. Every landuse polygon
  crossing a seam came twice, one copy a tile, lying flush over each other for the ~20 m of
  the tile buffer, and the sampled overlap test missed most of them, so they shared a level
  of the landuse order and fought for the whole strip (at a grazing view in Nacka, most of
  the ground beside one seam). Copies of one feature are now joined into one polygon, and a
  copy only one tile carries (the tiles merge landuse under ids of their own) is cut to its
  tile, as water is (`joinLandusePiecesJob` in `maplibreNormalize.ts`). The overlap test
  steps its samples 5 cm in rather than 50, which finds the 10-25 cm slivers two
  neighbours' borders overlap in. Overlap left within 5 depth units: Nacka 8277 m² to
  17 m², Djurgården 66 739 to 38, Sergels Torg 99 249 to 42
  ([log](logs/2026-12-18-landuse-tile-seams.md)).
- 2026-12-18: repository cleanup, no behaviour change. The Fly.io leftovers (`Dockerfile`,
  `fly.toml`, `.dockerignore`), the token-optimizer scaffolding (its block in `CLAUDE.md`,
  `docs/INDEX.md`, `.contextignore`) and the stale generated `PROJECT_ANATOMY.md` are gone;
  about 80 exports nothing imported are module-local, six dead helpers are deleted, the eight
  copies of `wrapAngle` are one (`world/angle.ts`); the vehicle layout and parked-car
  numbers moved out of the runtime into `gtaVehicleCatalog.ts` and `trafficVehicles.ts`;
  dangling doc links and the finished `suggestions/code-health.md` are cleaned up
  ([log](logs/2026-12-18-repository-cleanup.md)).
- 2026-12-16: landuse no longer flickers against landuse. Each polygon is drawn over the
  larger ones it overlaps by a level of its own (`terrain/landuseLevels.ts`), and the pull
  that keeps it there is in metres, under the roads' at every distance; in Nacka the
  overlapping pairs under 5 depth units apart went from 366 to none. Places have no two
  faces in one plane any more (floor slab, wall linings, roof, pump band, kick plate), and
  the forecourt's stains, hoses and light pools lie along its slope
  ([log](logs/2026-12-16-ground-and-station-zfight.md)).
- 2026-12-15: a bridge's two carriageways land and stand as one deck at the higher one's
  height: a junction held at grade within 41 m of one deck end is let go where the
  carriageway beside runs further before its own (Västerbron's south landing, 3.1 m apart,
  now 0.02 m), the faired decks of one road are levelled to each other, and a deck is no
  longer kept apart from the ramp it lands on, so the slit and parapets down the middle of
  Västerbron are gone. A tunnel portal or deck end at grade on a hillside no longer kinks
  (60% at the Essinge tunnel, now 11%). Over 155 places bumps 312 to 302, warps 307 to 297,
  ten junctions released off grade ([log](logs/2026-12-15-paired-carriageways-and-portals.md)).
- 2026-12-15: cycleways are off by default (World options: Cycle paths), and overlapping
  landuse polygons, flush with the ground, are drawn in an order by their size through a
  per-vertex depth bias instead of flickering against each other
  ([log](logs/2026-12-15-cycleways-and-landuse-order.md)).
- 2026-12-15: roads are joined only where their heights line up, within 0.3 m: bridge deck
  sheets (`SAME_LEVEL`, was 2 m) and junction seams (`SEAM_CLOSE_METERS`, was 1.5 m). The
  ground surface already joined only stretches at grade. Warps over 155 places went from
  1381 to 308; three seams at Roslagstull are now steps (0.4-0.7 m)
  ([log](logs/2026-12-15-merge-level-roads.md)).
- 2026-12-15: the whole road survey (155 places) run after the deck fairing. Warps are
  counted only between ways the deck sheet blends (within 2 m), and a path following a
  carriageway fades onto it over ±10 m instead of stepping: bumps 321 to 312, warps 1938 to
  1381, everything else unchanged ([log](logs/2026-12-15-deck-survey-fixes.md)).
- 2026-12-15: bridge decks are faired (`roads/deckFairing.ts`): averaged over ±30 m and laid
  in one line over the clearances of the ways under them, tile-cut pieces faired as one,
  and the paths across a deck laid level with its carriageway. `pnpm road:survey` counts
  deck bumps and warps; over 38 places bumps went from 181 to 156 and warps from 1348 to
  1167 with steps, steep lifts and clearances unchanged, and Västerbron's worst bump from
  0.45 to 0.27 m ([log](logs/2026-12-15-bridge-deck-fairing.md)).
- 2026-12-15: with the relief off, landuse lies flush with the ground (it stood 2-5 cm
  over it), kept over the ground mesh by a depth bias; a walker who steps off a roof or a
  bridge deck falls (`walksOffLedge`, 1 m) instead of gliding down at the walk, so the fall
  clip and the hard-landing roll play ([log](logs/2026-12-15-flush-landuse-and-ledge-falls.md)).
- 2026-12-15: code-health pass. `.github/workflows/check.yml` runs `pnpm check` on every
  pull request and push to `main`; `pnpm test:coverage` gives a V8 coverage report on
  demand; ESLint pins `no-explicit-any` at error and warns on non-null assertions in
  `src/`; the switched-off GET UP button is gone; `docs/README.md` lists the dev bridges
  and notes that MapLibre is lazily split ([log](logs/2026-12-15-code-health.md)).
- 2026-12-13: roads meeting a little apart in height (up to 1.5 m) are brought to the
  higher one where they meet and eased back at 10%, rather than left with a step (the E20
  slip roads onto their ramp bridges at Roslagstull). `pnpm road:survey` keeps the road
  survey as a script: it builds real places on real ground in Node and counts steps,
  junctions off grade, steep lifts, clearance shortfalls and buried roads. Over its 155
  places, steps went from 3 to 0 and steep lifts from 66 to 63
  ([log](logs/2026-12-13-road-seams.md)).
- 2026-12-13: a tube crossing under another is dug a clearance below it as it stands, not
  below its ground, and a stack of tubes is dug again until each clears the one over it
  (Förbifart Stockholm at Skärholmen, Södra länken); a crossroads where a motorway's slip
  road ends is held on the ground rather than read as a merge (Roslagstull). Over about 170
  surveyed places, from Södertälje to Arlanda, clearance shortfalls went from 110 to 84 (the
  last 32 places were first measured with the tunnel fix already in) and
  junctions off grade from 70 to 48 ([log](logs/2026-12-13-tunnel-stacks-and-slip-crossroads.md)).
- 2026-12-13: two ways passing over one another are no longer joined where a vertex of each
  falls within the node snap. A street under a bridge at a shallow angle was lifted onto the
  deck (Järva krog, 4.6 m short). Clearance shortfalls went from 46 to 32 at the named
  places, 44 to 34 on the grid and 9 to 7 at 24 newly surveyed places across greater
  Stockholm ([log](logs/2026-12-13-road-snap-levels.md)).
- 2026-12-13: roads that meet stand at one height where they meet. A deck coming out of a
  tube's portal, or onto a street that cannot climb to it, comes down to meet it; a rail
  tunnel no longer joins a street whose end falls on its vertex; a deck given a hold at one
  end carries it on to the deck beyond. Over the same 71 places, steps between joined roads
  went from 25 to none (the worst were 7.8 m at Slussen and 6.4 m at Essingen), at the same
  build time ([log](logs/2026-12-13-road-profile-steps.md)).
- 2026-12-12: complex roads hold together. A street junction on the ground stays at grade
  and a bridge or tunnel ramp comes down to it (the roundabouts at Vikdalsvägen and Skvaltans
  väg no longer float or sink); where a junction holds a bridge short of its clearance the
  road under it is dug; a crossing lifts or digs only its own span and a ramp either side,
  not a whole long segment; a bridge running into a tunnel, a tube coming out onto a deck
  and a service tunnel's portal now meet the road they join. Over 71 surveyed places,
  junctions off grade went from 190 to 24 and steps between joined roads from 46 to 25, at
  the same build time ([log](logs/2026-12-12-complex-road-profiles.md)).
- 2026-12-10: the test suite brought up to the game as it stands: unit tests for the
  surfaces that had none (multiplayer wire protocol, physics broadphase/raycast,
  helicopter/airplane flight, spawnable-vehicle catalogue and doors, pavements and
  the road-ribbon frame, ground draw-distance and landuse colours, Satie piano
  pitches and score data), the blob's 'direct' drag dead zone ramped and extracted
  into `blobControls.ts` with its own tests, a lean e2e that boards an ambient
  parked car, drives it and leaves it, and the full-suite `findBy` timeout raised
  in the test setup after the App map test flaked at 1 s under parallel load
  ([log](logs/2026-12-10-tests-reflect-game.md)).
- 2026-12-10: stronger road and street flattening in `terrain/roadGrading.ts`: wider
  longitudinal smoothing windows per tier (120 / 64 / 32 m minimums), 3-pass B-spline
  profile smoothing, a wider flat apron (`FLAT_CELLS` 0.75 -> 1.1, `BLEND_CELLS` 1.25 ->
  1.6, `FLAT_MAX_SHIFT` 8 -> 12 m), sharper nearest-street ownership (`NEAREST_POWER`
  4 -> 6), and 3 passes per tier so streets lie flatter both across their width and along
  their length ([log](logs/2026-12-10-flatter-roads-and-streets.md)).
- 2026-12-09: a snapshot's ground is fetched, decoded and graded in a worker
  (`providers/ground.worker.ts`), where on the main thread each slice waited behind a
  drawn frame; the default ground (Performance and Balanced) is one 64 m grid, each node
  the mean of its cell; a street layer's sidewalks are kept per piece, laid and indexed,
  and laid ahead of the player in a frame's spare time (street layers while driving
  50-105 ms, from 82-225). Bridge decks are smooth: a deck sheet's top is fitted to the
  heights it blends (5 cm) rather than taken for planes, which stood up to 1.26 m off
  them at the seams, and a bridge's profile is filled to its upper hull, so it no longer
  sags between two crossings. Over 94 bridges in central Stockholm the worst change of
  grade under the wheels went from 28% to 6% (90th percentile) and the surface's turns
  from 147 to 46 ([log](logs/2026-12-09-ground-worker-sidewalks-bridge-decks.md)).
- 2026-12-09: the ground and road build is faster. Clipper is the C++ library compiled to
  WebAssembly (`roads/clipperNative.ts`, js-angusj-clipper) instead of the clipper-lib
  JavaScript port: a Nacka build 2.56 → 1.95 s and a streamed one 1.49 → 1.07 s (Node),
  301 of 303 meshes identical and the other two centimetres apart. A streamed snapshot's
  road-surface tiles are clipped in a pool of workers (`roads/surfacePlanClient.ts`) while
  the build draws the decks, which took a teleport's rebuild from 17.0-18.9 s to
  15.2-15.9 s under SwiftShader and the planner's main-thread time from 337 to about 50 ms;
  a flushed build, and Node, plan here.
  `Math.hypot`, which allocates in V8, is an exact two- and three-argument copy in the hot
  geometry (`world/hypot.ts`), with every `perf:build` fingerprint unchanged
  ([log](logs/2026-12-09-faster-ground-and-road-build.md)).
- 2026-12-09: the scene has an environment map, the dome's sky, for reflections only (the
  hemisphere stays the diffuse sky light), so Mapbox landmark windows are metallic glass
  reflecting it; landmarks collide as their own stepped roof heights on a 2 m grid instead
  of their footprint extruded to the top, so Hötorgsskraporna's podium and the gaps between
  its towers are walkable ([log](logs/2026-12-09-landmark-windows-and-colliders.md)).
- 2026-12-09: a footpath a ramp lifts comes down off it at 12% unless it is a street's
  sidewalk, read from the geometry (`roads/sidewalkWays.ts`: beside a carriageway, along
  it, for most of its length), which keeps the road's 6%; round Västerbron north 27% less
  of the park's paths stands half a metre or more over the lawn
  ([log](logs/2026-12-09-sidewalks-and-park-paths.md)).
- 2026-12-09: Mapbox landmarks with per-vertex feature colors (Hötorgsskraporna among them)
  take their albedo from those colors alone, as Mapbox does, instead of multiplying them by
  the glTF placeholder material, which painted them black; the color word is read by value
  ([log](logs/2026-12-09-landmark-feature-color-albedo.md)).
- 2026-12-09: a teleport out of the world on screen loads the world round the destination at
  once and builds it ground-first: data and ground heights 5.1-5.7 s after the teleport
  (12.5 s before), ground in at 7.5 s, before anything over it
  ([log](logs/2026-12-09-teleport-ground-first.md)).
- 2026-12-09: the first load's ground goes in first again, 0.4-0.5 s after its data rather
  than 2.4-2.9 s, framed on the real ground at the start instead of from under it, and the
  whole curtained load is built in 6.4-7.6 s rather than 16.7-19.3 s (Nacka, SwiftShader):
  the preview frames are spaced by what they really cost
  ([log](logs/2026-12-09-ground-first-load.md)).
- 2026-12-08: a ramp carried on off the ground by a second way is drawn as one deck with
  it, and a deck that comes down to grade ends square where it lands, so no slab or round
  end lies over the road (ribbon over carriageway at the Nacka interchange 1,143 cells to
  0); a deck's grade is rounded where it bends off the ground (`roads/deckCurves.ts`), which
  took the Västerbron north carriageways' creases from 14 to 3; railings turn at most 7
  degrees a joint and keep their loops whole (joints over 12 degrees 47 to 18)
  ([log](logs/2026-12-08-ramp-ends-railings-deck-curves.md)).
- 2026-12-08: repo cleanup, chunk splitting, and world-build hotspot pass
  (`chore/cleanup-and-perf`): removed tracked `package-lock.json` and root throwaway
  screenshot, fixed `pnpm lint` 2 GB heap OOM (`eslint.config.mjs` ignores and
  `NODE_OPTIONS=--max-old-space-size=4096`), removed ineffective dynamic imports in
  `remoteAvatars.ts`, split `vendor-geo` (115.72 kB) in `vite.config.ts` (`index`
  1,305.32 kB to 1,188.98 kB), and optimized `bridgeRailings.ts`, `groundCuts.ts`,
  `polygonOps.ts`, and `bridgeDecks.ts` with unchanged `perf:build` fingerprints, and fixed
  freecam so it does not update the environment and resets/re-seeds its pose on mode
  switches ([log](logs/2026-12-08-cleanup-and-perf.md)).
- 2026-12-07: softer ground and seamless sidewalks (`feat/subtle-world-loading`): lowered
  elevation grids one tier (`coarse` 32/16 m, `fine` 16/8 m, `ultra` 8/4 m), brought
  ground, landuse, pattern, and fog tones closer together, widened sidewalks (`5.8` m /
  `8.0` m major) with non-warping world-space concrete seams, subtler `0.06` m kerbs, and
  verge blending, staged primary surfaces before curtain reveal with 1.2 s layer dissolves,
  and fixed status log spam and post-teleport street/place stand-in scheduling under
  software WebGL ([log](logs/2026-12-07-subtle-world-loading.md)).
- 2026-12-07: street-level deer murals (`src/assets/art/art_deer.webp`) now appear on ~13%
  of eligible non-shopfront exterior building walls (`world/buildings/streetArt.ts`),
  sized 2.0-2.7 m square, keeping clear of doors and following the wall's ground slope,
  drawn in one alpha-tested instanced mesh with `withLodFade` on every quality tier
  ([log](logs/2026-12-07-deer-street-art.md)).
- 2026-12-07: a ramp's deck and ribbon are drawn only where it leaves the ground, so no
  slab lies over the ground's own carriageway; physics stands on the faces each raised road
  is drawn with (more than 5 cm off at 2 of 65,379 points at the Nacka interchange, from
  3,632); railings are cut into sections that stay within 1.5 cm of a smoothed line
  ([log](logs/2026-12-07-decks-colliders-railings.md)).
- 2026-12-07: streets stay level across on hills: the grading gives a minor street the nodes
  nearest it rather than averaging two streets a block apart, frees the flat core to move
  8 m, and grades each class twice; minor-street samples tilted over 6% fell from 11.3% to
  7.8% at Södermalm (15.7% to 1.9% on its 8 m grid). A tunnel under a hill higher than
  the line between its portals stays under it instead of being laid on the hilltop. The
  load was profiled; no change ([log](logs/2026-12-07-roads-level-tunnels-load.md)).
- 2026-12-07: underground junctions: a cutting's wall under another way's tube is that
  tube's wall, in its light; where two tubes' ceilings overlap, one gives way under the
  other; a bridge-tagged road's railing stops where it dips into a tunnel
  ([log](logs/2026-12-07-underground-junctions.md)).
- 2026-12-07: tunnel portals are a frame (headwall and jambs) the tube's and the
  cutting's walls end behind, stopped short of a slip road at the mouth; tube ceilings
  tilt with the road's cross-fall; the tube's light is toned down and never white
  ([log](logs/2026-12-07-tunnel-portal-seams.md)).
- 2026-12-06: Mapbox 3D landmark models (`mapbox.mapbox-3dbuildings-v1-meshopt` z14 GLB
  tiles) stream over the loaded environment via `/api/mapbox/landmarks` (with optional
  `VITE_MAPBOX_ACCESS_TOKEN` fallback), snap to terrain, suppress overlapping procedural
  OSM buildings using embedded `mapbox:footprint:id` footprints, generate matching solid
  colliders, and toggle under World settings (`3D landmarks`)
  ([log](logs/2026-12-06-mapbox-landmarks.md)).
- 2026-12-06: ran every performance harness on a low-end CPU and compared against
  2026-12-01: the world build is ~27% slower than five days ago, central Stockholm builds
  in twice the start area's time, and the main chunk is 1,263 KB
  ([report](performance/2026-12-06-benchmark-run.md),
  [log](logs/2026-12-06-benchmark-run.md)). Fixed two harness bugs: `perf:baseline`'s
  Performance captures measured Balanced, and `perf:build --quality` did not apply the
  tier's preset.
- 2026-12-06: kerbs are a bevelled granite stone 2 cm proud of the paving, a ground
  pavement's back edge sinks under the grass, motorways and main roads are graded on
  longer windows than side streets (and a road's ways as one line), tunnels have lit bands
  and a brighter entrance zone, and bridge decks' sides and undersides are concrete
  ([log](logs/2026-12-06-kerb-stones-sunken-pavements-highway-grading.md)).
- 2026-12-06: the ground is graded level under streets (`terrain/roadGrading.ts`), trees
  thinned to 0.65x and street lights set 30 m apart
  ([log](logs/2026-12-06-road-grading-and-density.md)).
- 2026-12-05: the repository became `12ants/terminalvelocity` and the game is called
  Terminal Velocity (`terminalvelocity` in every machine-readable name: package, storage
  keys, service worker caches, User Timing marks, debug globals, `TERMINALVELOCITY_E2E_*`
  env vars) after earlier names (nacka, snacka, onana, hello, terminal-velocity). Hosting
  moved from a Cloudflare static-assets Worker to Vercel (`vercel.json`); wrangler, the
  Checkly monitor, Vercel Speed Insights, the npm lockfile, unused GLB models and the
  historical session logs, specs and plans were removed.
- 2026-12-05: phase 1 of the `threeWorld.ts` decomposition (branch
  `refactor/decompose-threeworld`): the exported geometry builders moved into
  `world/build/geometry/` (`roadGeometry`, `repave`, `buildingGeometry`, `shoreGeometry`,
  `groundGeometry`, `instanceMeshes`), re-exported from `threeWorld.ts` so no consumer
  changed; `threeWorld.ts` 6,857 → 5,382 lines, `perf:build` fingerprints unchanged. The
  `createThreeWorld` monolith and its shared state remain for phases 2–7.
- 2026-12-03: added the first tests for `world/orientedRect.ts` (the minimum-area oriented
  rectangle behind building colliders): area, oriented rectangle, and containment.
- 2026-12-03: fixed a minute-carry bug in `formatClock` (the time-of-day readout printed
  "23:00" for 23:59.64 instead of "00:00") and added the module's first test.
- 2026-12-03: measured where house load-in time goes (`pnpm perf:build`): a full build is
  ~8 s, of which the near tier + skyline (the houses) are ~2-3% and surfaces the rest; the
  first-load world swaps in only at commit, so the lever is total build work, not build
  order. `buildBuildingsInto` was trimmed (one `buildingRecord` per building, memoized
  terrain index reused), fingerprint unchanged.
- 2026-12-03: the freecam's flight maths moved out of `terminalVelocityRuntime.tsx`'s frame loop into
  `game/freecamFlight.ts` (pure, unit-tested), the same pattern as `cameraRig.ts` /
  `nearbyPlaces.ts`; the runtime keeps only the imperative shell.
- 2026-12-03: `perf:baseline`'s default scenario is `initial-default` (the Performance
  tier, the default since 2026-11-29), with `initial-balanced` kept as an explicit
  Balanced-tier scenario; the Playwright dev server now ignores `.worktrees/` so creating
  a worktree mid-run no longer full-reloads the page under a spec.
- 2026-10-28: started from the world generation and game of an earlier repository,
  without its Author Studio. `src/` is organized as `game/` (camera, vehicles, player,
  quests), `world/` (terrain, roads, buildings, props, render, providers, procedural) and
  `ui/`; world styling rules moved out of the game folder so the scene builder no longer
  depends on it.
- 2026-11-01: `pnpm typecheck` covers `tests/` and `e2e/` as well as `src/` (52 type errors in
  stale fixtures fixed), `pnpm check` is the fast gate both `test:lean` and `test:all` build on,
  the browser helper scripts default to the dev server's port, and the dead Overpass
  normalizer is gone. AGENTS.md is the one home of the commands and working agreements.
- 2026-11-01: `scripts/bootstrap.sh` sets up a fresh checkout and `pnpm doctor` checks one;
  a SessionStart hook runs the bootstrap in Claude Code cloud sessions and points e2e at the
  container's own Chromium when Playwright's pinned revision is missing.

## Multiplayer (2026-12-05)

- Rooms of players who see each other: a `?room=` link or the game menu's Multiplayer
  section joins one, the address bar keeps it as the invite link, and the HUD says who
  joins and leaves. Peers are drawn as the boxman on foot and a tinted box of the
  vehicle's size otherwise, with a name tag, interpolated 300 ms behind. Transport is
  Apinator (a presence channel per room, `client-state` client events); joins are signed
  by `api/realtime/auth.ts`, which needs `APINATOR_APP_ID` and `APINATOR_SECRET` set. A
  first slice on a self-hosted Node relay was replaced by this the same day. See
  [`multiplayer.md`](multiplayer.md) and
  [`logs/2026-12-05-multiplayer-rooms.md`](logs/2026-12-05-multiplayer-rooms.md).
- Road trip (2026-12-05, updated 2026-12-06): the title screen's MULTIPLAYER hosts or
  joins a room and starts on foot at the start without spawning a sedan; chat in the game
  menu with incoming lines as HUD
  notices; GO TO a player; players as named markers on the teleport map; sedans,
  helicopters, airplanes and winnebagos drawn as their real models; a peer's ride changes
  when its position arrives. See
  [`logs/2026-12-05-road-trip.md`](logs/2026-12-05-road-trip.md).
- Shared vehicles (2026-12-05): up to a vehicle's capacity (sedan 4, scattered cars by
  length) ride as one driver and passengers; peers are solid to each other's cars and
  walkers; the existing weapons hurt other players (applied by the victim's page); a peer's
  vehicle stays in the world when they get out, and its hull is no longer drawn. See
  [`logs/2026-12-05-shared-vehicles.md`](logs/2026-12-05-shared-vehicles.md).
- Crashes and run-overs (2026-12-05): hard impacts cost a vehicle health by the closing
  speed shared by mass, and hurt the people in it; a vehicle that meets a walker hurts them
  on the walker's own page; shots at a peer's car hurt that car; a wreck hurts and ejects
  its driver and passengers. Boarding a peer's free seat has its own prompt and touch
  button. The garage now spawns all 15 library models (buses and motorhomes, which now
  drive) and the horse. See
  [`logs/2026-12-05-crashes-and-garage.md`](logs/2026-12-05-crashes-and-garage.md).

## Player and vehicles from gta11

- **New vehicles, rigged Dude, and Bearman enemy** (2026-12-07): replaced the three removed
  traffic library vehicles with Muscle car, Peugeot 504 (stripping `KHR_materials_transmission`
  in `fixTrafficMaterial` so glass stays single-pass), and Volkswagen Golf II, and updated
  moved asset paths (`animals/horse.glb`, `vehicles/winnebago.glb`). Baked
  `src/assets/models/player/dude.glb` onto the boxman's 14-bone skeleton with all 34 clips
  (`rigged/dude.glb`) and added Dude to `characterCatalog.ts`. Added Bearman
  (`src/assets/models/npc/bearman.glb`) as a heavy bruiser enemy type mixed into normal
  spawns (30% share, cap 2 live, 150 HP, 24 dmg, walks from afar and sprints with axe raised
  inside 14 m), drawn with pooled `SkeletonUtils.clone` instances driven purely from the
  clock ([log](logs/2026-12-07-vehicles-dude-bearman.md)).
- **The diver is the default body** (2026-12-05). The ambient parked cars seat the walker
  under their roof (the seat was 0.42 m too high in a hatchback, measured) and draw their
  unlit, see-through and spec-gloss bodies as lit solid paint
  (`logs/2026-12-05-reveal-fade-balanced-default-diver.md`).
- The plain models in `assets/models/vehicles` now appear as ambient parked cars, sparsely
  streamed along the roads (2026-12-03). They carry no Sketchbook markers, so
  `trafficVehicles.ts` synthesizes a box hull, a four-wheel layout and a driver's seat from
  each model's bounding box, normalized to metres; a `'traffic'` kind reuses the gta11
  rigid body, sedan transmission and seat interaction, so they are drivable like any other
  car. They live apart from the hand-spawned vehicles and stream in and out within 240 m of
  the player (target 7), seeded deterministically per 80 m cell so a street keeps the same
  cars, each stood only where its footprint is clear of buildings, lamps and other bodies;
  the two models that carry their own wheel nodes (DeLorean, Shenmue) spin and steer them.

- Imported sedan, helicopter and airplane now use authored driver entrances and timed
  entry/exit clips, visible seated drivers, swinging doors and safe exits that inherit
  vehicle momentum. The sedan has five automatic gears, spring steering and a rear-wheel
  handbrake.

- A 1973 Winnebago Chieftain is the fourth spawnable vehicle (2026-11-11). E at its side
  door steps the player in on foot; the cabin is walked, with its interior doors opening
  at the walker, and drawn cut away so the camera sees in; E behind the driver's seat sits
  down and drives; E at the wheel, at a stand, gets up again. Its steering wheel and doors
  are posed from the model's own clip, track by track (`winnebagoClipParts.ts`), and it
  drives on the sedan's transmission with its own tune.

- A small low-poly CRT television stands beside the newest sedan (2026-11-29), on its
  passenger side, playing a clip muted on repeat behind a scanline screen shader. One TV,
  moved to each sedan spawned (DRIVE start or the vehicle menu), removed with it. A dynamic
  body a shot knocks about; the sedan and the walker pass over a set this small.

- The boxman (gta11's character) is the default on-foot body, animated from its own clips
  over this game's walk physics. Since 2026-10-29 (later the same day) A/D turn it and W/S
  walk it along its facing, so the chase camera behind it looks where it goes; a drag
  (mouse or the touch look pad) swings the view and, walking forward, turns the walker
  toward it (`lookControls.ts`). gta11's own camera-relative walk is retired. gta11's sedan, helicopter and airplane can be
  spawned (N, VEHICLES, touch SPAWN) as real bodies in the physics world, built from the
  collision and wheel metadata in their GLBs; the aircraft fly by `gtaFlight.ts`. The
  touch controls are gta11's layout.
- The boxman plays the rest of its 34 clips the way gta1111's Sketchbook states do
  (2026-10-31, `stepBoxmanAnimator`):
  - setting off (`start_forward`) and pulling up (`stop`)
  - turning on the spot (`rotate_left`/`rotate_right`)
  - landings: `drop_idle` standing; `drop_running` moving; `drop_running_roll` for a
    hard landing (under -8 m/s, about a 1.6 m drop)
  - walking backwards, as the stride played in reverse; the GLB has no back-walk loop

  Getting into the game's own car opens the door and sits down after the walk to it. Getting
  out stands up and shuts the door, or rolls clear (`drop_running_roll`) above 3 m/s
  (`vehicleMoves.ts`). The gta11 vehicles board through their own interaction instead
  (entry above); its clips play through the same animator.
- Six more bodies for the walker, chosen under Game menu › Player › Character and kept in
  user settings (2026-12-05): Diver, Hoodie, Old man, Leather jacket, Janitor, T-shirt,
  from `src/assets/models/player`. Each is baked onto the boxman's own fourteen-bone
  skeleton with all 34 of its clips (`scripts/rig-characters.mjs`, tuned per model in
  `scripts/lib/characterRigs.mjs`), so the boxman's loader and animator drive all of them
  unchanged. The swap is live, keeps the stride, and the old body stays on until the new
  one has loaded.

## Procedural generation

- The tree scatter (`vegetation.ts`) plants on one jittered grid anchored to the world
  origin, so overlapping copies of a forest (tile buffers, landuse plus landcover) plant
  one stand instead of two, and a tile clipping a polygon differently moves nothing. Trunks
  keep off roads (clearance scales with crown size), building footprints, water polygons
  and inner rings. Cells are clipped to the building draw distance around the anchor and the
  budget keeps the nearest trees, so a forest wrapping the player with every vertex out of
  range still plants around them. The stage yields every few hundred cells: warm worst
  slice ~2-5 ms, where the old scatter was one 57-73 ms block on the same synthetic world.
- Procedural rules (`resolveProceduralWorld.ts`) follow the design's precedence (global, category, kind/property, area,
  feature), compose probability and density, clamp every effect to one shared range table,
  test area masks against a centroid/midpoint, and match buildings by `building=*`. Tree
  rules now reach the scattered forest through `WorldArea.treeDensity`, so the vegetation
  presets change real data rather than only the (absent) mapped trees.
- World generation settings (`world/worldGeneration.ts`, Settings > World, 2026-11-06):
  how many buildings stand (none to all, smallest first), their height, which roads are
  laid (main, all but paths, all), road width, tree density, and the street furniture
  switch. Applied to each map snapshot before anything is built from it, so colliders,
  props and street names agree with what is drawn; stable per feature id; the snapshot
  passes through untouched at the defaults. See
  `docs/logs/2026-11-06-physics-world-options-colliders.md`.
- Project and preset files are validated field by field before they replace anything
  (`projectDocument.ts`). Presets apply over the defaults, so click order no longer matters,
  and rule ids are never reused.
## Physics

- **The walker keeps to slopes** (2026-12-05, `game/player/groundFollow.ts`): its ground
  snap eased every change of ground, a slope's included, and trailed a steady slope by its
  rate times the time constant (a run down a 20% hill floated ~0.3 m). A slope's change is
  now ridden exactly; only the bob and real steps are eased. A resting sphere no longer sits
  r(1 − cos θ) into a slope.
- The physics world is the in-house engine again (`physics/world.ts`), on 2026-11-06:
  cannon-es, the default from 2026-10-29, is removed with its adapter and dependency.
  The in-house engine steps everything: its own integrator, contacts and solver, the
  height-function ground, breakaway props promoted in the tick that hits them, and a
  ray-swept fallback for a car over 50 m/s. See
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

## Camera

- Three modes: chase, cinematic and freecam (2026-10-29). Hood, cockpit (and with it the
  bus passenger seat, `riderEye.ts`), orbit and top-down are gone. Chase sits straight
  behind whatever the player is, along its heading; a look drag swings it and it settles
  back 1.4 s after the drag stops.
- The game opens on the cinematic camera (`openingCinematic.ts`): the scripted opening
  ride boards the player onto the director framing the bus from outside as it runs west
  through Nacka toward the city, and holds there until the PS2-style WAKE UP prompt (App, 2026-11-07; it came and went and came
  back: a timed wake-up replaced it that morning) or X, unadvertised, is pressed, which
  puts the camera on chase (the cabin rig, aboard). The hand-over is 11 s on a time warp of
  3 (`cameraBlend.ts`), under 1% of the way at half time, and the rider gets up by
  themselves 4 s after it ends (`OPENING_AUTO_GET_UP_SECONDS` in `openingSeat.ts`). The
  GET UP button that was the quicker way was switched off and then removed (2026-12-15).
  The film opens on black (App's `.opening-veil`, opaque under the loading curtain) and
  fades up over about 10 s once the world is revealed, slowest at the start; while it
  holds, a vignette darkens the frame (`.opening-mood`), lifting over 4.6 s with the
  hand-over (2026-11-01). The rider sleeps in a kerb-side window seat on the `sitting`
  clip and stays sat after the wake-up: four game seconds on, a GET UP button (key E) comes
  up over them, and only its press stands them into the aisle on `stand_up_left` at
  0.12x, about 4.8 s, with the controls held until up (`openingSeat.ts`, 2026-11-01). The director holds its shots 1.6x longer over the film
  (`OPENING_SHOT_PACE`, 9.6 to 16 s), so its first cut comes after the fade.
  Superseded on 2026-11-07 by the title screen (Interface, below), and the WAKE UP button
  by the timed wake-up: the start screen (`ui/components/StartScreen.tsx`, 2026-11-06) was how to play: WAKE UP
  rides the bus as above; WALK, DRIVE and FLY take the player off it at once
  (`leaveOpeningRide`: the bus is retired on the spot, the player stands at the kerb end of
  the alight walk, camera on chase), and DRIVE and FLY then park a sedan or helicopter and
  put the player through E's own entry at its driver's door (`boardNewVehicle`). A column
  of choices, centred, square-cornered on a dim black ground in a dim white, faded in from
  11 s into the film, WAKE UP flashing white for under a second every 4.8 s, and a dim
  fullscreen symbol in the top-left corner, under them START AT (a starting location,
  one of the overmap's teleport places, remembered in the user settings; anywhere but
  Nacka drops WAKE UP, since the bus only runs from there, and WALK, DRIVE and FLY leave
  the bus and teleport there before any vehicle is parked) and, only when there is saved
  progress, NEW GAME (behind a confirm: erases the story and stamina saves,
  `resetTerminalVelocityProgress`, keeps every setting and the save slots, and reloads), and, once a
  save slot holds a game, LOAD GAME, nothing else (2026-11-06,
  `docs/logs/2026-11-06-start-menu-location-and-new-game.md`).
  Save and load (`game/saveGame.ts`, `ui/components/SaveSlots.tsx`, 2026-11-06): three
  slots under the game menu's "Save & load", each holding where the player is, the time of
  day, the story engine's state and the stamina save. Loading (from the menu or the start
  screen) writes the slot back as the running story and stamina saves, leaves the place
  under `terminalvelocity.resume.v1`, and reloads; the next start skips the start screen, leaves the
  bus and teleports there on foot (`docs/logs/2026-11-06-save-and-load.md`). An autosave
  (`terminalvelocity.autosave.v1`, 2026-12-18) is listed above the slots, load only: the
  game writes it every 60 s while playing and when the tab is hidden or closed, never over
  a manual slot; NEW GAME keeps it (`docs/logs/2026-12-18-autosave.md`). The film is shot on wider lenses than the director's own
  (`OPENING_SHOT_FOV`, 52 to 68 degrees); fullscreen is its own choice and does not start the game. There is no
  text prompt over the film; every other game key, C included, and any click is
  swallowed, so the film cannot be ended by accident. A camera picked on the HUD still
  ends the hold. Alt+Tab or Cmd+Tab away does not end the hold. Leaving cinematic for a
  follow mode is a 9.5 s move on the degree-7 smoothstep of time squared (so it leaves
  far more gently than it arrives: a quarter of a percent of the way three seconds in, a
  third of it at two-thirds time, 2026-11-01), flat in
  speed, acceleration and jerk at both ends (`cameraBlend.ts`), its start held in the
  bus's frame aboard, or in the world if the last shot was a planted pass-by, so the
  camera sets off from rest instead of being jerked to the bus's speed; out of the film
  the letterbox opens over 7.5 s on a slow-in curve (3.6 s for C, `.is-opening`). See `docs/logs/2026-10-21-cinematic-opening.md`,
  `docs/logs/2026-10-29-cannon-physics-camera-and-start.md`,
  `docs/logs/2026-10-31-installable-app-and-start.md` and
  `docs/logs/2026-10-31-wake-up-hud-and-walks.md` and
  `docs/logs/2026-11-01-darker-opening-and-long-nights.md`.
- Camera defaults (2026-10-31): FOV 95 degrees and distance 0.65, a wide lens with the
  boom pulled in to keep the body a readable size. Saved settings keep their own values.
  The lens is shaped to the screen (`playerLensFov`, 2026-11-01): opened up upright
  (`fovForAspect`), narrowed to 0.84 of the dial across a landscape screen from 1.6:1
  (95 is drawn 80 up), and 13 degrees wider in the bus's saloon, eased in and out over
  about a second as the rider boards and alights.
- The car, bus, pill, blob and horse are drawn between their last two 60 Hz ticks, by the
  accumulator's leftover fraction (`renderInterpolation.ts`), so a 120 or 144 Hz display
  moves the followed body, and the camera with it, on every frame instead of every other.
  The simulation only ever sees tick poses, and a move made outside a tick (a teleport,
  boarding, the opening ride placing the bus) is taken as the new pose rather than slid to.
- A follow camera (`followCamera.ts`) eases one boom per subject and is re-seeded when the
  subject changes. Chase, orbit and cinematic booms pull in at a wall at once and let out
  slowly, so a building never hides the subject.
- The cinematic mode is directed (`cinematicDirector.ts`): seeded, frame-rate independent
  cuts between a long-lens flank, a high crane drifting across the subject's front and a
  kerbside pass-by with a checked sightline, under a letterbox. Sightlines see tree crowns
  (`treeCrowns.ts`): each set-up is taken from its clear side, and a shot the trees hide
  is cut short. Pitched roofs block the camera's sightlines and boom too
  (`roofVolumes.ts`, camera-only, never physics), the cinematic mode culls buildings by
  distance so a cut never opens on the last shot's buildings, and a planted shot centres
  the shadow map between the lens and the subject.
- Speed reads on screen (`speedFeel.ts`): FOV kick, dolly zoom and a clock-driven shake,
  under a "Speed effects" camera setting. Crouch is on X. See `docs/logs/2026-10-13-cinematic-world-and-camera-pass.md`.

## Street furniture and night visibility

- **The street is there to crash through** (2026-11-28).
  - Lamps stand every 20 m (from 30), with the caps half as large again.
  - A refuge island with a lamp stands halfway across each zebra crossing on a wide two-way
    street. On a divided road there is one in the median.
  - Standing props are hit by boxes wider than drawn, a lamp's 0.6 m square, and weigh
    what they are drawn as.
  - Lamps (base, column, head), ad boards (two pillars and the panel) and bridge railing
    sections come apart into pieces when knocked loose.
  - A hard hit on any prop throws a puff of debris.
  - Bridge railings are fewer: none on culverts, and a ramp's from 1.2 m. They come in two
    looks per bridge, a concrete parapet or a motorway guardrail, and each 3 m section breaks
    off at about 25 km/h.
  -
- **The map's flights of steps are steps on a hill** (2026-11-20, `roads/stairways.ts`;
  only with real elevation). A way tagged steps (`WorldRoad.steps`, from the tiles'
  `subclass=steps`, its kind still `path`) is laid on the ground as stone treads: a riser
  of exactly 0.16 m where the ground rises past the tread before, a landing where it does
  not. Stood on like a doorstep. 81 flights and 796 treads round five places on the
  shipped tiles.
- **On a slope, doors, stoops and windows meet the ground** (2026-11-18, stage three of
  [`todo/door-paths.md`](todo/door-paths.md); only with real elevation, the flat world
  is unchanged). The building's floor stays where it was:
  - Each wall gets a ground line. A window the hill reaches (sill within 0.3 m of the
    line) is not drawn, and the plinth rises with the ground. The line rides in the spare
    components of `aFacadeColor` and `aDoorGlass`, not a new attribute.
  - A door's wall is chosen with the height of the ground at its foot counted against it.
  - The door stands on its doorstep, and the doorstep on the ground: uphill the sill is
    lifted to the hill, and downhill the stoop grows to as many 16 cm risers as reach the
    ground, up to 12 (`MAX_STOOP_STEPS`). Where that does not fit, a shorter flight with
    the door lower in its wall.
  - A wall the ground falls further from than the facade is drawn down (4 m) stands on a
    plain stone foundation down to the ground (2026-11-19, 86 of 4 086 walls measured; see
    `logs/2026-11-19-wall-foundations.md`).

  On the shipped tiles round five places: doors with the sill under the ground went from
  142 of 721 to 1, doors with nothing down to the ground from 302 to 10, and half-buried
  windows from 1 514 to 2.
- **Doors face the street, and the pavement or a path reaches them** (2026-11-17, stages one
  and two of [`todo/door-paths.md`](todo/door-paths.md)):
  - A door the map does not place goes in the wall the street is reached from
    (`roads/walkableIndex.ts`, per snapshot), not the longest.
  - The pavement runs on to any wall standing within 3 m behind it, and a door set up to
    12 m back gets a paved walk out to the pavement (`roads/doorPaving.ts`, as `paved` ways
    in the sidewalk band). Gamla stan's lanes are paved wall to wall.
  - Every other door gets a footpath, up to 40 m, to the nearest pavement, verge street,
    path, or a neighbour's door path. It goes straight out, or out a step and turned. It is
    paved in the city and gravel elsewhere.

  On the shipped tiles round five places, doors standing on something to walk on went
  from 141 of 720 to 685 of 721; most of the rest open onto enclosed courtyards. Mapped
  driveways stay dropped.
- The lit "no" boards (2026-11-09) are physics props a car at about 30 km/h knocks over, and
  share the four real lamp lights: the nearest lamps or boards get them, a board's in its
  own colour, three times as strong, from the face the player is in front of, so the
  boxman and the vehicles are lit by it and throw its shadow.
- The street detail follows the player (2026-11-09): pavements, lamps and their baked light
  pools, signals, shelters, furniture, post boxes, signs, neon, trees, bridge railings and
  piers are one street layer (`threeWorld.ts`'s `buildStreetInto`, `world:street`), rebuilt
  on its own, sliced and staged, once the player is 120 m from where it was last built,
  round a point 100 m ahead of them, and dropped behind them with the layer it replaces. It
  used to be built once per snapshot and run out a few hundred metres into a long drive.
  Generated props are named by position, so a knocked-over one stays down across rebuilds.
- Real lamp light (2026-11-07, `props/lampLightRig.ts`): the four lamps nearest the player
  carry shadow-casting spot lights over their baked pools, shading only the bodies that move
  (player, bus, cars), so the bus and the player throw shadows at night, on the road too.
  Streets are lit every 30 m (was 45 m) and the lamp caps are higher. Raised pavements
  (`roads/pavements.ts`, since 2026-11-16 grown from the road surface by
  `roads/sidewalks.ts`; see Rendering): along built-up streets, stood on by walkers and the furniture.
  Since 2026-11-07
  each side is one continuous strip of cross-sections along the mitered kerb line, carried
  round bends where the map splits a street into ways. It narrows past obstacles, runs up
  to a facade, and steps out round a junction's rounded corner at full width. It keeps off
  junction patches and the fills between ways as well as other carriageways. A 10 cm
  granite kerb with a chamfer over the road at every station, paving falling to 4 cm over
  the ground behind, faint procedural slab and kerb-stone joints. Built in slices.
  Paths carry on into them:
  a path across a pavement goes under it, with a dropped kerb and tactile paving where it
  reaches the street. A footway beside the street is taken into the pavement. Every
  pavement end ramps down to the road. Paths that stop a few metres short of a street are
  carried on to it (`roads/pathLinks.ts`). Footways where the streets have pavements are
  drawn in a paved grey (`repavePaths`, the `paved` road style); in woods and fields they
  stay gravel.
  Since 2026-11-07:
  a path leaving a pavement's back edge gets the paving run on 1.2m along it, rounded into
  the edge either side, and a footway turning away is followed back round a fillet. Paved
  footways draw the pavement's slabs. Until 2026-11-16, street bridges got a 1.6m sidewalk inside each edge
  of the deck, unless a footway is mapped on its own deck beside it, and the street's
  pavement rises with the approach ramp and narrows onto it. The pavement runs on across
  driveways (service roads up to 6m) with a 3cm lowered kerb, is 3.2m along main roads and
  2m along living streets, and is weathered in patches. Ramp and deck paving is its own
  mesh, not cut onto the ground lattice. `PavementIndex.topAt` takes a height ceiling.

- Street furniture keeps out of the trees and out of each other (`pavementOccupancy.ts`,
  2026-10-18). One index per world build holds what stands beside the roads: trees by
  trunk and by crown as drawn, mapped objects, signal heads, shelters, lamps, benches, bins
  and post boxes. The build fills it least freedom first (trees, mapped objects, signals,
  shelters, lamps, generated benches and bins, generated post boxes), and each stage
  commits only what survived its cap. Lamps and shelters step up to 4.5m and 6m along the
  kerb past what blocks them. Lamps prefer a gap between crowns, and two posts lighting
  the same carriageway stand at least 12m apart, which ended the cluster of first posts on
  every junction corner and the doubled post at every way continuation and tile seam. See
  `docs/logs/2026-10-18-shared-pavement-occupancy.md`. The scattered trees give way to all
  of it rather than the other way round: placed after the furniture, a fill tree is drawn
  only where its trunk and crown stay clear of what stands there, so a forest road's lamps
  stand clear of the spruces (`docs/logs/2026-10-18-trees-give-way-to-furniture.md`).
- A lamp post with nowhere to stand in reach of its kerb looks further out, behind a
  pavement the map draws as its own footway, and then on the kerb across the road
  (2026-10-20). Before this, 135 of the 350 verge posts due on the cached map were dropped,
  and every other post on a dual carriageway. Over the whole map the walk now places 2258
  lamps where it placed 1902.
- Furniture is generated along `minor` (residential) streets too, kept out of water and
  off bridge spans, and every placement cap keeps the nearest items. Lamps, signals and
  neon are sliced generators selected per road segment.
- At night each lamp lights a pool baked into a per-build lamp light map (warm under
  lamps, cool under shelters, coloured under neon) that roads, facades and the ground read,
  with a soft instanced halo per lamp. Main roads get 8m outreach-arm columns, side
  streets lanterns, decks parapet posts. See `docs/logs/2026-10-13-cinematic-world-and-camera-pass.md`.

- Sparse world data now gains deterministic roadside trash cans and benches, plus fountains
  in clear park/garden areas. Placement yields per candidate, caps at 180 generated objects,
  rejects roads, buildings and water, and stays within the building draw distance.
- Bins have lids, benches have supports and backrests, and fountains have a water surface
  and central jet. All parts remain instanced. Nearby bins and benches use breakaway prop
  physics; fountain basins have static collisions. Mapped furniture now shares terrain
  height between rendering and collision registration.
- Night ambient colors are brighter and street fill rises from 1.8 to 2.3 for better
  obstacle and road visibility. Daylight stops and the dark sky remain intact.
- New proposals: gameplay and
  engineering.

## Prop physics

- `propProfiles.ts` (the per-kind density/anchor tables and collider builders for trees,
  street lights, signals, mailboxes, bus stops, benches, small furniture and masts) moved
  from `physics/` to `world/`: it is city vocabulary, not something the generic rigid-body
  engine should know about. Every importer (`physics/propLayer.ts`, `world/propRegistry.ts`,
  `world/registerWorldProps.ts`) and its test file moved with it. See
  `docs/logs/2026-08-12-move-propProfiles-to-world.md`.

## World start location

- Anywhere in the world (2026-11-17): the title's MAP and the map in play take a place
  anywhere on the globe, walking, driving or flying. Every LocalPoint is measured from
  `WORLD_ORIGIN` (`game/worldOrigin.ts`), chosen once per page: `START_LOCATION` within
  50 km of it, so all of greater Stockholm plays exactly as before, and the place itself
  anywhere further. A jump beyond 50 km of the running origin leaves the place, the hour
  and the vehicle as a resume and reloads onto an origin there; a load of a save made far
  away does the same. Measured from Nacka, Tokyo had put the walker 7,000 km from the
  origin, shredded by float32 steps, with no world loaded round it; it now stands in
  Shibuya. The local frame wraps across the date line, the opening ride is not planned away
  from home, and the stamina collection stays home's (away, a session keeps the maximum and
  writes nothing back).
- Built anywhere (2026-11-28): twenty places surveyed, from Midtown and Central to Lagos and
  Taveuni on the date line, built in Node from the live tiles and seen in the browser. A
  way that ends on another meets it there rather than crossing it (`CROSSING_END_TOUCH`):
  Amsterdam's canal bridges stood 5 m up over the quay streets at their feet, and ways
  raised over 3 m fell from 1,002 to 172 there, 242 to 16 in Venice, 272 to 146 at Sergels
  torg. A landuse contour drawn twice is drawn once, which took the Étoile's worst slice
  from 613 ms to 59 ms. Tunnel parapets build in slices. An outline its parts cover is left
  to them, and a thin part floating over open ground is left out instead of standing as a
  wall across the street (`buildingParts.ts`: Central's walkways, the London Eye's
  capsules). Landuse is laid on the ground as carved under water, as the ground mesh is, so
  Amsterdam's canals are water again on real ground, and a protected area is no longer drawn
  as a park. A hidden way on a lower layer (a station's passage) no longer lifts the
  streets over it, and the open sea loads as sea instead of the preview grid's city. The
  side traffic keeps to is read off the dual carriageways, and the bus and the signal heads
  keep to it: right at home, where both had been on the left. A
  partition too big for one slice is cut in 96 m cells. The noon sun stands
  higher nearer the equator and in the north south of it (`sunPathFor`).
- The game starts in Nacka (18.176857, 59.309383), 3.25 km along the previous opening
  route, 6.2 km from Gamla Stan instead of 8.9 km (2026-10-29). The ride from there is
  that route's tail, 1.8 km to Ryssbergen South, on tiles already shipped. See
  `docs/logs/2026-10-29-cannon-physics-camera-and-start.md`.
- Previously: the game started on the verge of Saltsjöbadsleden's inbound carriageway, in the woods
  south of Saltsjö-Duvnäs (18.213936, 59.293055), so the opening ride heads in to the city
  on a sparse road from its first metre: over its first 2 km the heading's mean cosine
  toward Gamla Stan is 0.97 (min 0.93) with 0.6 buildings within 80 m on average, on
  drawn carriageway, with the traffic, round corners the bus can take. The ride is 5.0 km
  (435 s) to Ryssbergen South, unchanged. Picked by routing ~2000 sampled road points
  with the real router and scoring their first 2 km; `openingRide.test.ts` asserts the
  brief on the cached tiles, and fails it from the old Nathorstvägen start. The tile
  cache gained 11 tiles. See `docs/logs/2026-10-24-opening-ride-into-the-city.md`.
- A car can now be spawned on demand from the `CAR` HUD button (and a matching row in the
  world settings panel). The world still opens with no car — `CAR_ENABLED` stays `false`
  — but boarding and the enter prompt now read a live `carSpawnedRef` instead of that
  constant, so the button puts the existing car within reach and lets it be driven. Its
  physics body joins the world only when it is summoned (2026-11-09): until then it was an
  invisible, solid car at the origin and beside each bus stop the player got off at.
  Pressing it again recalls the same car rather than adding another. See
  `docs/logs/2026-09-03-spawn-car-button.md`.
- The game starts at a roadside spot on Nathorstvägen in Hammarbyhöjden, picked at random
  (seed 20260905) and verified against the shipped tile cache with the repo's own
  predicates: out of water and buildings, beside a bus-drivable street that is neither a
  driveway nor a tunnel, and with the opening ride provably routable to Ryssbergen. The
  disabled car is no longer added to the scene, and the horse feature no longer adds its
  placeholder or loads its GLB, so neither vehicle spawns into the opening world. See
  `docs/logs/2026-08-13-highway-start-without-car-or-horse.md` for the vehicle half.
- `START_LOCATION` (and the opening ride departing from it) moved from Nacka Forum
  (48 buildings in its z14 tile) to a real road on Ryssbergen's northern edge
  (18.147349, 59.322186; 10 buildings in its tile) — picked against live OpenFreeMap
  tile data, not guessed. The opening ride's destination moved with it, to a real road
  120m from the bonfire camp (`CAMP_LOCATION`) instead of Krukmakargatan 6km away, so the
  ride stays short and low-density end to end rather than crossing back into the dense
  corridor it was moved to avoid. `TELEPORT_LOCATIONS`, shipped tiles, and the
  precomputed `ryssbergen-north` `WorldData` area all re-derive from config as designed —
  no committed tiles needed re-fetching, since the existing cache already covered the new
  points. See `docs/logs/2026-08-06-relocate-start-to-ryssbergen.md`.

## Performance measurement

- The developer performance panel now sorts frame samples once per refresh instead of once per percentile and stops the exact runtime capture it started during cleanup. The bus alight sampler also avoids allocating a temporary control-point array every simulation tick. App/runtime lint regressions were resolved, including reactive story flags in the developer panel and the missing blob-control method in the App test runtime. See `docs/logs/2026-08-13-performance-and-debug-cleanup.md`.
- `buildScheduler.ts` reports a per-slice duration histogram (`SLICE_HISTOGRAM_BOUNDS_MS`:
  8/16/33/50/100/250ms buckets, plus overflow), not just `worstSliceMs`. Threaded through
  `WorldBuildDiagnostics.sliceHistogram`. Answers the standing TODO gap — "wants a
  per-slice histogram, not just the worst value" — without touching the scheduler's own
  yield behavior or any of the placement generators (trees/lamps/neon are still one
  unyielded block each; chunking those was judged too risky to attempt blind, since their
  spacing/dedupe logic runs across the whole input array and batching would need each
  generator's internals read first). The histogram is the prerequisite for judging whether
  that's an outlier problem or a some-of-every-build problem before spending effort there.
- `performanceMetrics.ts` provides framework-free, bounded frame sampling and a JSON-safe
  report schema. It records nearest-rank frame-time/FPS summaries, long-frame counts, and
  render-budget scale bounds; raw samples are included only for explicit debug output.
- Runtime capture is opt-in through `TerminalVelocityRuntime`'s explicit debug API. It copies post-render
  WebGL counters, current render options, source feature counts, tile-source cache/network/decode
  diagnostics, and world-build diagnostics without retaining mutable renderer or scene objects.
  Renderer/vendor identity uses the privacy-gated debug extension when available and is otherwise
  labelled unavailable; backend classification stays explicit harness metadata rather than a guess.
- Browser automation can opt in with `?perfCapture=1`. That installs the typed,
  schema-versioned `window.__TERMINALVELOCITY_PERFORMANCE__` capture bridge only for the current app mount;
  normal loads create neither the global nor a sampler.
- `pnpm perf:baseline` runs named fresh-context Playwright captures with the normal SwiftShader
  flags by default, writes per-scenario JSON plus a comparison table, and documents the separate
  hardware-mode and cache-comparison boundaries in `docs/performance/README.md`.
- `e2e/performance-capture.spec.ts` pins the bridge contract in a real browser (tagged `@lean`)
  and asserts a plain load installs no global. It exists because the capture script reaches the
  app only through `window.__TERMINALVELOCITY_PERFORMANCE__`, so nothing else would catch a rename.
- A reproducible baseline exists: `performance/2026-08-04-baseline.md`.
  It records three scenarios plus a repeat, and is explicit that its frame times measure
  SwiftShader rather than the game — p50 moved 10.8x between two runs of the same scenario while
  draw calls moved 0.5%. Its durable findings are the counters: six to eight world replacements
  per 30-second window, build slices of 72-186ms against a per-frame scheduler, and 1072 draw
  calls at balanced quality.
- `src/world/terrain/terrain.ts` adds a spatial index (`buildTerrainIndex`/`terrainHeightAtXZIndexed`) over
  the ground-height query, the first optimization taken from the baseline's ranked candidates
  ("spatial indexes for terrain and collisions" — the terrain half; see
  `performance/2026-08-05-terrain-spatial-index.md`).
  `terrainHeightAtXZ` was a linear scan of every landuse/park polygon, called from the physics
  ground callback and bus/on-foot probes every tick (`terminalVelocityRuntime.tsx`) and from every road-point
  and tree/object placement during a world build (`threeWorld.ts`); both now read a memoized 40m
  grid index instead. Measured directly against the real functions (not a reimplementation): 10.7x
  faster over 50,000 queries against a 961-polygon set, with identical output to the linear scan.
  The harness's own build-time capture was not used as the before/after — it moved in the wrong
  direction between runs despite building an almost identically-sized world, the same host-
  contention noise the 2026-08-04 baseline found in frame time. A deterministic (non-timing)
  regression test bounds the index's bucket size in CI. `buildingColliders`/`buildingLayer`'s own
  `terrainHeightAt` calls are unchanged — cached per building id, not a per-frame hot path.
- Both spatial indexes now key their cells by a flat `row * columns + column` integer, and
  **range-check a query against the index's own extent before building that key**. The key is
  only unique inside the extent it was measured from, so a query one column outside it wrapped
  onto the last column of the row below and was handed a bucket from the far side of the world.
  Insertion could never leave the extent, so this was query-side only; every current `anyNear`
  caller re-tests its candidates exactly (`roadClearance` measures a real point-segment distance,
  `doorstep` a real polygon overlap), which is why it cost work rather than answers. `terrain.ts`
  dropped its `` `${cx},${cz}` `` string keys for the same integer scheme `spatialGrid.ts` already
  used: 5.6ms → 3.6ms over 20 000 queries against 1 024 polygons (the linear scan is 71.8ms), the
  difference being a string allocated and hashed per query on a path the physics runs every tick.
  `buildTerrainIndex` also holds oversized polygons aside rather than copying one into thousands
  of buckets, and skips a non-finite bound that would make its fill loop non-terminating.
  `tests/world/spatialGrid.test.ts` is new — the module had no test file of its own. See
  `docs/logs/2026-08-15-rtk-and-spatial-index-keys.md`.

## World data

- Real ground elevation (2026-11-07): every snapshot carries a grid resampled from
  Mapterhorn's terrain tiles (z13, Terrarium WebP, Lantmäteriet's 1m model over Sweden) onto
  8m lattice nodes in the local frame (`terrain/elevation.ts`, `providers/elevationSource.ts`),
  loaded beside the vector tiles and shipped for the teleport areas under
  `vendor/worldcache/elevation/`. The `TerrainIndex` adds it under the landuse relief, so
  physics, trees, props and buildings stand on the hills; the ground is a mesh on the grid
  itself (`terrain/groundMesh.ts`), carved under water; roads, pavements and landuse are cut
  onto its triangles (`terrain/latticeDrape.ts`) so they lie exactly on it; road profiles
  are built over the ground and put on a per-road datum, bridges and tunnels spanning
  between their ends (`roads/roadDatum.ts`); water lies at the level surveyed inside it;
  buildings on a slope stand on a plinth down to their lowest corner. A HILLS setting
  (Flat, Gentle, Real, Steep) scales it; Flat is the old world exactly. Real is the default
  (since 2026-11-28; it was Flat from 2026-11-07, while the hilly world drew slower under
  software WebGL), and a Flat stored in those weeks is moved onto it once.
- One provider normalizes into a `WorldData` model: live MapLibre/OpenFreeMap vector
  tiles. A second, bundled-Overpass-snapshot source existed as dead code (no snapshot
  was ever committed) and has been removed — see `docs/logs/`.
- A way crossing a tile seam is cut at the seam when the tile across it was fetched too
  (2026-10-29, `clipToOwnTile` in `maplibreProvider.ts`). Each tile carries its own copy
  of a way about 19.5m past its edge, so every crossing road was drawn twice for ~39m.
  Bridges suffered most: the copies' railings each stood on the other's deck, so both
  railings, outer and inner, vanished for the length of the overlap. The two copies now
  meet end to end. 24 263 roads became 23 099 at Gamla Stan.
- Water polygons are cut at the seam the same way (2026-10-29, `clipRingToOwnTile`), and
  their copies reach ~19.5m past a tile edge too. Where two overlapped, the sheet was a
  darker band, and each copy's edge out in the other's water drew a shore: shallows and
  foam across open water at every seam, over a bed shelving to nothing. A cut edge, and
  any edge with another water polygon beyond it (`markInnerWaterEdges`), is now a seam
  (`WorldArea.seams`): no shallows, no foam and no shelving bed along it. Landuse copies
  were left whole then, so the relief would not bank down to the seam; since 2026-12-18
  they are joined into one polygon instead (see Repository).
- Road widths per class live in one table in `maplibreProvider.ts` (a mirrored copy in the
  Overpass normalizer went with it on 2026-11-01).
  The major classes were tightened on 2026-10-25 from 18/16/14/12/10m to
  14/12/11/10/9.5m (motorway/trunk/primary/secondary/tertiary); residential stays 9m —
  see `docs/logs/2026-10-25-tighten-wide-roads.md`. Every drivable class lost about
  another metre on 2026-10-29: 13.6/11/10/9/8.5m, residential 8m, service 4.5m. 13.6m
  keeps a motorway carriageway three lanes wide, clear of 13.5m, where the shader's lane
  count would flip between two and three. Tightened again on 2026-11-06 to
  11.6/9/8.8/8.4/8.2m, each class under a metre wider than the 8m street below it, with
  the highway lane paint on 3.75m instead of 4.5m so a motorway is still three lanes and
  a trunk two (`docs/logs/2026-11-06-tighten-wide-roads.md`). Slip roads (OpenMapTiles `ramp`, OSM `*_link`)
  are a lane wide whatever class they link, 6.5m off a motorway or trunk and 6m
  otherwise (`rampWidth`); they were drawn as full carriageways. See `docs/logs/2026-10-29-roads-junction-clusters-ramps-merges.md`.
- Overlapping buildings (`world/buildings/buildingDuplicates.ts`, 2026-11-06): after the
  provider's id-based seam checks, a geometric pass drops a same-height copy covering 80 %
  of the smaller footprint (the same house from two tiles under different ids, 92-232
  pairs a location) and a lower building 92 % inside a taller one, and draws a taller part
  inside a lower outline 10 cm inside its own walls so they no longer coincide. Sliced on
  the normalize budget. See `docs/logs/2026-11-06-duplicate-buildings.md`.
- `vectorTileSource.ts` owns fetching: the TileJSON index is resolved once per session,
  decoded tiles are kept in an LRU bounded by total feature count, and a partial failure
  yields a partial world instead of an error screen.
- Tile requests share one app-wide budget of 8 with two priority lanes. A load defaults
  to background priority only when it's a corridor with nothing else saying otherwise —
  route-finding (below) stays background and queues behind the world the player is
  waiting on, but a caller streaming a corridor onto the screen itself opts back into the
  foreground lane explicitly (`WorldDataProvider.load`'s `priority` param).
- Vector-tile PBF parsing and GeoJSON conversion run in one lazy module worker, with
  fetched `ArrayBuffer`s transferred rather than copied. Unsupported browsers or a fatal
  worker error fall back to the shared main-thread decoder for subsequent tiles without
  changing cache, priority, abort, or partial-failure semantics.
- Providers accept an optional **corridor** (`WorldDataCorridor`): a route line plus a
  pad, instead of a disc around a midpoint. Buildings clip to the ribbon along that line
  (`withinLocalCorridor`) rather than to a disc around one point, so a corridor fetch
  keeps its buildings along its whole length, not just near wherever `center` happens to
  land.
- While the bus is actually running its route, streaming switches from predicting a point
  ahead of the camera to fetching the next leg of the already-known path as a corridor —
  a leg at a time, `BUS_CORRIDOR_LOOKAHEAD_METERS` (2400m) ahead once
  `BUS_CORRIDOR_RESTREAM_METERS` (1200m) has passed since the last leg
  (`nextRideCorridorLeg`, `terminalVelocityRuntime.tsx`). Free-roam movement (on foot, driving,
  freecam) still uses the point-ahead disc prediction, which has no known route to follow.
- Seam handling: a building carried whole by two neighbouring tiles renders once, whether
  the copies are identical or one of them is clipped at the tile edge.
- `worldDataCache.ts` de-duplicates in-flight and completed loads by quantized center, so
  the speculative preload ahead of the camera and the real stream share one fetch.
- Turning decoded tiles into a `WorldData` (`normalizeMapLibreFeatures`) is sliced across
  a time budget the same way the geometry build after it is (`buildScheduler.ts`), via
  `normalizeMapLibreFeaturesInSlices`. Previously this ran as one uninterrupted
  synchronous pass over every fetched tile's features — the stutter on every stream
  update while driving, not just the first load.

## Rendering

- **Balanced antialiases with FXAA, the render budget counts seconds, and a loading world
  shows its roads before its landuse** (2026-12-14): MSAA 4x was ~2.4x the frame cost at
  Nacka under SwiftShader (1.1-1.4 fps against 2.9-3.4 at fixed resolution); an untouched
  stored Balanced moves onto FXAA (revision 7). The budget, fed the real frame length rather
  than the 50 ms-capped `dt`, steps after 1.5 s of slow frames as well as after 45 of them,
  so a slow machine settles in ~15 s rather than ~60. A previewed build puts its roads,
  tunnels and rails in ahead of the landuse and water
  ([log](logs/2026-12-14-fps-defaults-and-roads-first.md)).
- **Buildings, roads and props fade in where they first appear** (2026-12-05,
  `revealFade.ts`): a per-cell, per-kind map of first-seen times dissolves each in over
  0.7 s by dither; rebuilds of what is on screen draw whole.
- **Balanced is the default tier again** (2026-12-05): full lighting, baked sun shadows and
  lamp light, on the coarse 16 m ground grid (Balanced's own since then); an untouched
  stored Performance moves onto it (revision 5).
- **A loading world shows from its ground on** (2026-12-05, `RebuildOptions.preview`): a
  first load, a teleport or a reload goes into the scene once its ground is built and fills
  in over it, behind the curtain (drawn back to its bar) and the title (its backdrop sheer),
  paced by its draw cost; input is held until the commit, and a streamed world still swaps
  in whole. The ground is up ~18 s before the rest at Nacka under SwiftShader, for ~4-5 s
  more load there.
- **Surface patterns on every tier by default** (2026-12-05): they run on the Lambert ground
  too, and follow a "Ground patterns" setting instead of the lighting.
- **Grass blades round the player, in a wind that changes** (2026-11-29,
  `terrain/grassTufts.ts`, `render/wind.ts`). A setting ("Grass"), off by default, and with it
  off nothing of the grass or its wind is built or drawn.
  Single-triangle blades within about 17 m, in two rings, placed and bent on the GPU from a
  48 m grid the CPU keeps up to date a strip at a time as the player moves (`grassField.ts`),
  and not drawn at all with no grass round the player or a camera far from it: how tall and
  how many by the surface they grow
  in (`SurfacePattern.tufts`: a mown lawn short, a meadow long, a wood sparse, a lawn's
  patches in the yards), none on roads, paving, buildings or water, in the ground's own
  colour under them. One wind for the world, wandering and gusting as a pure function of the
  clock; past the blades its gusts roll across a meadow's colour. Never at the performance
  tier.
- **The ground and its landuse have patches, stripes, plots and flowers** (2026-11-28,
  `terrain/surfacePattern.ts`). A world-space tint in the shader the ground and every landuse
  polygon share, per kind and per OSM tag under the class (`WorldArea.cover`: a `grass` is a
  park, meadow, scrub, flowerbed, allotments or a golf course): broad light, dry and damp
  patches, clumps near to, a pitch's mowing stripes and a field's rows along their own sides,
  allotment plots with bare soil, flowers in beds and meadows, and lawn in the yards and the
  bare ground of the suburbs, thinning toward the city. Shows under the PS2 look, from a 128²
  noise tile; off at the performance tier. Bare rock, kindergartens and district outlines
  are no longer drawn as lawn.
- **A bridge's footway is one deck with its street** (2026-11-28, `roads/bridgeDecks.ts`'s
  `footwayDeckWays`). A footway or cycle track mapped as its own bridge within 3 m of a
  street deck's kerb, at its height, is gathered into the street's sheet: one deck, the
  parapet round the outside of both, and the footway's strip off the carriageway the
  street's sidewalk there, kerbed. A sheet's parapet is drawn wherever any of its ways is
  near the player (it was filed under its first way, and a big sheet could lose all of it),
  and a deck lamp stands out on a joined footway's sidewalk rather than in the lane. A
  platform mapped as a line beside a track is raised along it (`platformLineAreas`), and a
  closed one read as its area; a street running into a hidden passage ends square at its
  mouth (`passageMouths`). A street meeting a dug road at a junction, or its other
  carriageway alongside it, no longer roofs it as a tunnel: the slab of tube roof that stood
  over the street at Slussen's tunnel mouths is gone. A way tagged `indoor` (a station's
  concourse, a mall's walkways) is no road: drawn across squares, and under them lifting the
  streets to clear it, Odengatan nearly 10 m over Odenplan and Vasagatan 6 m over
  T-Centralen.
- **Squares, pedestrian streets, platforms and lowered kerbs** (2026-11-27). The tiles' `transportation`
  polygons were all dropped; the pedestrian and footway areas and the platforms on the
  ground are now `WorldData.plazas`.
  - A square is paved as part of the sidewalk (`SurfaceArea` in `roads/roadSurface.ts`):
    joined to the pavements beside it and rounded where they meet, the carriageway cut out
    with a kerb. Sergels torg was a lawn and Slottsbacken bare ground.
  - A pedestrian street (`WorldRoad.pedestrian`, OSM `highway=pedestrian`) through the
    built-up city is paved 7 m wide (`PEDESTRIAN_STREET_WIDTH`), not as a 2 m footpath.
  - A platform (`roads/platforms.ts`) stands over the ground by the track along it, a
    short step under a train's floor beside a railway or the tunnelbana, a step over the
    rails at a tram stop, a kerb high where no track runs by. Its edge along a track has a
    pale coping and a white line, it is solid (boxes with the bridges' frames), walked on
    through the paving's index, and a rider leaving a train steps off onto it.
  - The kerb drops to 2 cm where a footway's centreline crosses it, over the path's width
    and 0.3 m either side, ramping back up over 0.8 m (`roads/kerbDrops.ts`): the paving's
    outline gets a corner at each drop's sides and ramp feet.
  - Dev bridge: `__TERMINALVELOCITY_TUNNELS__.lookFrom(x, y, z, yaw, pitch)` puts the camera anywhere
    and `drawn(name)` says whether a mesh is built, for screenshot surveys.
- **The roads are one surface** (2026-11-16, `roads/roadSurface.ts`). The ways on the
  ground are widened, joined per 128 m tile with Clipper (WebAssembly since 2026-12-09) and closed by 2.5 m: every
  inside corner rounded, every gap under 5 m paved, small traffic islands filled, a
  roundabout's island kept. One asphalt for every drivable class. Junctions, merges,
  roundabouts, split carriageways and bends are all that one operation; the junction
  patches (`roadJunctions.ts`), the fills between ways (`roadCorridors.ts`), shade ramps,
  paint fades and the per-road draw order are gone.
  - Laid on the ground by partitioning it along the landuse banks' contours before it is
    triangulated, splitting edges that sag and lifting what is left
    (`roadSurfaceMesh.ts`), then draped on the elevation lattice. Ground surfaces are
    pulled toward the camera by 0.2% of their distance, at most 8 cm
    (`GROUND_SURFACE_PULL`). Nothing showed through the carriageway in probes of the built
    scene, flat or with Hills at Real.
  - Paint is strips over the surface, painted only where no other carriageway covers the
    line (`roadMarkings.ts`): a centre line stops at a junction, a slip road's edge line
    where its lane joins.
  - Sidewalks are the carriageways that take one, grown by its width, minus the
    carriageway, plus the paved footways (`sidewalks.ts`): raised to a 10 cm kerb at the
    road, falling to 4 cm over the ground behind. `PavementIndex.topAt` and the
    pavement occupancy are answered from them.
  - Decks adjoining at one height are one sheet (`bridgeDecks.ts`): one outline, one slab,
    heights blended across its ways, a railing only on the outline from 1.2 m off the
    ground and open where a road carries on. Physics stands on the sheet.
  - Tiles' outlines, triangles and sidewalks are cached across snapshots. First build at
    the start location 2.44 s (was 1.73 s); a streamed rebuild's street layer 1.03 s (was
    1.98 s).
  - Gone and not rebuilt: deck sidewalks, dropped kerbs and tactile paving, lowered kerbs
    across driveways, turning circles, the median's double line.
    and [`todo/rendering.md`](todo/rendering.md).
  - 2026-11-17: contours of banks the carriageway never meets are left out of its
    partition (`curvesThatCut`, 7% off a first build), and every step of the road build
    that ran whole between two yields is sliced: the sidewalks, their geometry and walking
    index, a tile's triangles and closing, a sheet's outline and railing. The worst
    slices of a street and a streamed rebuild are back near what they were before the
    surface.
  - 2026-11-17: the ground's sidewalk ends square where its street leaves the ground (a
    `cut` surface layer at each ramp foot, bridge head and tunnel portal) instead of
    ringing across the road. A street's deck sheet has a 1.6 m sidewalk inside each
    outer edge, a kerb over the deck, from that same line, walked on and railed on; not
    round a median gap, facing another deck within 12 m, or beside a mapped footway deck.
    Deck sheets are kept across streamed snapshots (`DeckSheetCache`).

- Quieter facades and a city-coloured ground (2026-11-07): no balconies; 0.5 m of bare wall
  under the ground-floor windows and 0.75 m over the top ones; per-building ornament
  richness, period mixing and dark trim; one lit window, top floor, in one building in ten;
  the ground plane and built landuse grey with building density (`terrain/groundTone.ts`).
  Height differences are a player setting (World: Height differences, Slopes, Rising
  ground).

- Buildings reach as far as the roads do (2026-11-01, `buildingSkyline.ts`). Past the near
  tier (200 m with the PS2 look, 250 m balanced) every building is part of the skyline:
  one merged mesh per 128 m cell, a box and its roof in its facade's colours, with a
  window grid lit at night, out to 850 m (PS2 look) or 650/1000/1200 m by tier. The fog
  follows the skyline instead of the near distance. The near tier is chosen by distance
  alone, a cell at a time with a release margin, so turning the camera rebuilds nothing,
  and its facade batches build in slices. A budget change no longer rebuilds the whole
  world on the spot (a 1-3.5 s freeze, at the moment the frame was already slow), the
  street lights are not cut by it, and the building distance stops at three quarters. The
  shadow map re-renders when a build is swapped in rather than on every frame of one.
  Snapshots keep buildings 1300 m round their centre (was 560 m, which left 140 m behind a
  player who had just restreamed), and building colliders keep their bodies across a new
  snapshot instead of all being dropped and re-added. Tree caps went up by about 70% and
  the scatter reaches as far as the skyline.
- Superseded 2026-11-16 by the one road surface (top of this section). Ways that run
  side by side are drawn as the one road they make (2026-10-29,
  `roadCorridors.ts`). A pavement beside its street, a footway beside a cycle track and
  the two carriageways of a divided road are joined kerb to kerb across a gap of up to
  3m on the ground. A bridge drawn as several ways becomes one deck: the gap between
  decks (up to 6m, 2.5m to a pavement) is a slab of their own depth just under them, so
  there are no railings down the middle of Centralbron and no water between its
  carriageways. Physics stands on that slab, and it collides. Where two ways
  part, the fill ends in a notch, the paved gore of a fork, rather than in a square cut.
  Opposite carriageways get a solid double line down the median. A one-way carriageway or
  street paints its lanes across its width with no centre line. Side-by-side tagged
  bridges of one layer are lifted together, so one crossing's clearance no longer stands
  one carriageway 2.6m above the other. A street carrying straight on into a narrower one
  is drawn in to it over a taper.
  Since the same day's second round, a fill stops at a fork's paved nose and leaves a gap
  where a street crosses the median, and a one-way way that runs over another going the
  same way, a slip road merging, fades its markings out over the stretch and draws under
  it (`RoadMerge`).
  Where a road's two carriageways overlap instead, a strip over the band they share is
  drawn over both. It covers each one's inner edge line, grime and lanes there and paints
  the double line down its middle; on a bridge it is a top surface just over the decks.
  Two decks going the same way get a plain one where they overlap, a slip road joining a
  carriageway on a structure (2026-10-31, see
  `logs/2026-10-31-same-way-deck-bands.md`).
- Where a ramp carries on into the next way up off the ground, no ledge stands across the
  road at the joint, drawn or under the wheels. Each way's stub there is cut to what the
  bend between the two needs (2026-10-31, `RoadElevationProfile.stubs`, see
  `logs/2026-10-31-joined-deck-stubs.md`).
- A grass gore whose sharp point runs under a motorway lane no longer shows through it:
  the drape takes a cross-section where the point's ridge tops out, and the drawn bank
  insets a sharp corner by its exact miter where that fits between its sides (2026-10-31,
  see `logs/2026-10-31-gore-tip-under-lane.md`).
- A pavement's deck lying level on its carriageway's no longer flickers through it: the
  carriageway's deck wins the depth test, as the road is drawn over the path on the
  ground (2026-10-30, `PAVEMENT_DECK_DEPTH_BIAS`, see
  `logs/2026-10-30-bridge-pavement-flicker.md`).
- Superseded 2026-11-16 (one asphalt for every class). A road ending in a compound
  junction in another asphalt's grey, a motorway ramp's
  lighter one at the start, takes the junction's over the 15m before its mouth, and the
  crossings and fills on it with it (2026-10-31, `RoadShade`, the third component of
  `aRoadPaint`). Before, it stopped in a straight line across the road where the
  junction's paving began.
- **Zebra crossings** (`roadCrossings.ts`, 2026-10-29): where a footpath's centreline
  crosses a primary, secondary or tertiary street's at grade, at 60 degrees or squarer,
  half-metre stripes run across the street from kerb to kerb, 3m wide. They are drawn
  after every ground road and junction. Before, a pavement stopped at one kerb and began
  again at the other.
- Buildings draw one window row per storey with modules by building kind, per-wall lit
  window patterns, each door in its own colour, Stockholm wall colours (read from the
  tiles' `colour` or a weighted swatch) and gabled or hipped roofs on villas. A pill or blob
  that climbs a house walks up its pitched roof rather than standing in the attic
  (`roofVolumes.ts`). The facade cap
  is spent whole buildings at a time.
- **Facades are dressed by period** (`facadeOrnament.ts`, 2026-10-31). Each building
  reads as one of seven periods, from stone-city classic to the villa:
  - plinths, cornices with dentils, belt courses, and rusticated ground storeys;
  - window surrounds with caps, keystones and first-floor pediments;
  - quoins or corner boards on outside corners;
  - pilasters, board-and-batten cladding, glazing bars, and French balconies.

  Each feature is admitted only where the wall's own window grid leaves room for it.
- **Shops trade at street level.** A store is flats over a shopfront, and so are some
  stone-city blocks, commercial buildings and offices. A shopfront is display bays,
  continuous glazing or arched bays, with a lettered fascia and goods behind lit glass.
  Striped awnings match the fascia's colour. Any `shop=*` tag makes a store.
- **Doors get stoops** of one to three steps with handrails, and the door stands on top
  of its stoop. A door can also get:
  - a portal frame;
  - a square or arched fanlight;
  - a cap and a lamp that lights at night;
  - or a canopy.
- **Shops stand where the map has them** (`storefrontFrontage.ts`, 2026-11-01). Each
  storefront POI is matched to the building it fronts, inside a footprint first. That
  building is flats over a shop. The wall nearest the shop gets the shopfront and a shop
  door across from it. Buildings without a POI still roll for a shopfront.
- **Party walls are blank** (`partyWalls.ts`). A wall a neighbour's footprint stands
  against gets no windows, door, shopfront or sign. Above a lower neighbour it shows as
  the blank firewall it is.
- **Balconies stand out of the wall** (`balconies.ts`): concrete slabs with painted
  parapets on post-war blocks, light funkis balconies, and iron railings on the stone
  city's first floors. Never over the ground storey, the entrance's stack or a
  neighbour. Three instanced draws.
- **Shops fit 3m ground storeys.** The shop's sign band slims from 0.55m to 0.36m in a
  storey under about 3.05m, down to 2.85m, so a mapped shop in a building whose
  `building:levels` makes 3m floors gets its display windows. Awnings are cut shallower
  where a full one would hang below 2.25m. A sign band with a neon sign on it carries no
  painted lettering.
- **On foot, doorsteps and stoops are stood on**, tread by tread, instead of walked
  through. The pill, the blob and the ball all ask threeWorld's `doorstepSurfaceAt`. It
  answers for the doorsteps the current build drew, and it is not a collider, so
  vehicles and the camera are unaffected.
- **Doorsteps keep off the carriageway.** A stoop that would stand on a street the bus
  drives falls back to a single step, and in a lane that reaches the wall, to none. A
  per-snapshot index (`roads/carriagewayIndex.ts`) files only the carriageways beside
  buildings, in slices of under 2.5ms.
- **Awnings and door canopies keep off the street too**, cut to 0.6m or left off where a
  full one would reach over a carriageway. Awnings are solved once per facade record
  (`buildings/awnings.ts`) rather than on every buildings rebuild.
- **Performance, 2026-11-01:** the road build's longest slices are sliced (worst warm
  slice at Sergels Torg 149ms to 28ms, `render/mergeGeometriesJob.ts`); the scene's light
  count no longer changes at dusk, dawn or the car's first spawn, so nothing recompiles
  every lit program; and the bridge collider refresh costs about 0.2ms instead of 3 to
  30ms. Ways under construction are drawn as their class and never routed over.
- The sun rises east, peaks south at 48 degrees and sets west, drawn as a disc with a
  golden-hour glow. The moon is the key light at night. Water reflects the hour's sky. The
  sky dome centres on the drawing camera, and the shadow frustum leads along the camera's
  heading and fades out at its edge.
- Roads drape over landuse banks instead of running buried through them, sit 3cm over the
  ground, carry lane paint in metres, and `pier` ways are timber boardwalks clear of the
  water from the quay out. Decks lying across a bank tilt, with their colliders, parapets
  and lamps. Islands are cut out of the water sheet, and no shore band paints over one.
  Lamp halos draw after every road.
- Bridge decks stand on piers (`bridgePiers.ts`): columns under a cap beam at an even
  spacing under every stretch clear of the ground, never on the carriageway the deck
  crosses and never in the middle of the water it spans. Each column collides. A
  grade-separated crossing is no longer taken for a signalled junction (no masts under a
  bridge, and the bus no longer stops on one for a red light below), and no shelter or post
  box stands at street level beside a bridge's lifted approach ramp. See
  `docs/logs/2026-10-17-bridge-piers-and-grade-separation.md`. See `docs/logs/2026-10-13-cinematic-world-and-camera-pass.md`.
- The opening camera made one slow, continuous move from the standard top-down framing to the standard cinematic bus framing (retired 2026-10-21 for the held cinematic opening above). The pill's automatic bus exit also begins at its actual cabin position instead of snapping back to the authored seat before walking out. See `docs/logs/2026-08-13-opening-camera-and-bus-exit.md`.
- The time-of-day curve now lingers longer near sunrise and sunset, while the two below-horizon sky stops and the warm street-lamp fill are slightly brighter for better night visibility. See `docs/logs/2026-08-13-brighter-night-longer-twilight.md`.
- One `WebGLRenderer` owned by `terminalVelocityRuntime`, not a map custom layer. Ground, water,
  parks/landuse, roads, buildings, procedural facades, street furniture, vegetation,
  street lighting, traffic signals and shopfront neon all come from `threeWorld.ts`.
- Signalised junctions are found in the road network itself (`trafficLights.ts`) —
  no source data marks them — and cycle green/amber/red as a pure function of one clock,
  so nothing is ticked and a junction off screen is never out of step. The bus obeys
  them: `resolveBusRoute` (`busCorridor.ts`) finds every signal its own fetched corridor
  crosses independently of what's currently rendered, and the ride autopilot layers a
  braking ceiling for the nearest ahead stop that isn't green on top of its existing
  route-profile and requested-stop limits, re-checking the live aspect every tick so a
  red that turns green before the bus arrives doesn't stop it needlessly. The car and
  cross traffic remain unaffected by signals. At night (2026-11-01) the lit lens runs past
  white, a soft glow comes up round it (one additive batch per lens position, only the lit
  heads drawn), and each head throws the colour it shows onto the road over its stop line
  as an additive pool that changes with the aspect; none of it is drawn by day.
  Since 2026-12-18 (`docs/logs/2026-12-18-traffic-lights.md`) a head is a housing on a
  bordered backplate with a hood over each flat lens, hung on brackets in front of its
  mast, one vertex-coloured geometry; every junction mast carries a far-side head on its
  back for the traffic beyond the junction; signalled junctions have walk signals at both
  ends of each crossing (green for the first 8 s of the parallel traffic's green), the
  walk lenses carry a standing or walking figure; a refuge island on a signalled crossing
  has a mast with a head each way. The light cast is a soft throw down the approach lane
  (the far-side head's dimmer, a walk signal's a small kerb pool) that fades 0.35 s
  between colours as the lens snaps, and the lit lens lights its own hood and face. Like the
  street lamps they cast real light and shadow: the vehicle heads share the lamps' four
  shadow-casting spot lights (at most two of them), lit in the colour each head shows,
  and join the shadow decals on the tier without shadow maps.
- Neon signs (`world/buildings/neonSigns.ts`) hang on the fascia of the shopfront each
  shop POI gives its building, one per wall, and that fascia is left unlettered. A
  building drawn without one gets its sign on the wall nearest the shop, above the
  ground storey. Drawn by a shader rather
  than by geometry or textures: one instanced draw for the whole city, seeded per sign,
  with a failing tube on a quarter of them. **Off since 2026-11-01**
  (`DEFAULT_WORLD_FEATURES.neonSigns` in `threeWorld.ts`), kept built and tested.
- Ad boards (`world/props/noSigns.ts`, 2026-11-01): free-standing advertising boards on
  two pillars (one at each end of the panel), at a seeded random spacing (about 230 m) and kerb along every carriageway but
  motorways, at least 120 m apart, clear of the furniture, roads, buildings and water.
  Since 2026-11-06 each face carries one of eight retro ads (`world/props/adPosters.ts`,
  images in `src/assets/ads/`, packed at runtime into one shared atlas the face shader
  samples by a per-instance index; the board is 3 x 4 m to match them), lit from behind:
  a poster by day, brighter at night with an additive glow round the board in the poster's
  own colour, and a 7.5 m pool of it baked into the lamp light map. Until the atlas has
  loaded a face says "no" in black on that colour, as every board did before. Four instanced draws, at most 40 boards a build, on the street-furniture toggle.
  The street lamps' and boards' lights shade whatever the player is at night (`lightShadows.ts`:
  up to three soft ground decals projected from each light's height, as strong as the baked
  pool at that spot; `ThreeWorld.setShadowCaster`, sized per body in the runtime).
- A deserted town at night (2026-11-01): a window is lit at 4 % of its profile's share at
  full night (it was 100 %), the skyline at 3 % (was 45 %), and a door's fanlight, glass
  and lamp only for a few doors a street. Shopfronts are less inviting: most bays dark (40
  % lit by day, 10 % at night), grey half-empty shelves behind grimy glass in a cold tired
  light at under half the old glow, signboards faded under grime with a third of their
  letters gone, and dull awnings.
- Bus shelters (`world/busStops.ts`) are placed procedurally along primary/secondary/
  tertiary roads, 320m apart and alternating sides, the same way street lamps are —
  glass panels between metal corner bars, an arched roof, a wooden bench, and a
  fluorescent tube baked into a material colour on the lamps' own dusk curve. Seven
  instanced parts for the whole batch; on the street-furniture toggle. Scenery only —
  the bus does not yet serve them.
- Post boxes (`world/mailboxes.ts`) stand along residential, service and unclassified
  streets, 470m apart, all on one kerb of a given road (chosen from the road's own id, so
  a rebuild never moves one across the street), never within 40m of another box, surveyed
  or generated, and clear of every shelter, lamp, signal, tree and bench (the occupancy
  index above). Yellow body, arched lid, dark slot facing the pavement; five instanced
  parts, on the street-furniture toggle, and inspectable as "Post box". Individually
  mapped `amenity=post_box` nodes join the same batch (facing taken from the nearest
  road) instead of the crude generic prop they used to get.
- A bonfire camp (`bonfireCamp.ts` + `bonfireModel.ts`) stands at an authored point
  in Ryssbergen: five seated pills, a stone-ringed fire, and the first thing in the world
  that talks back. Walk within 6m and `E · LISTEN` surfaces one line from that pill's own
  wrapping sequence. Its fire is the second real light in the world after the phone torch,
  gated on the night factor and flickering as a pure function of the clock. Switched off
  since 2026-11-09 (`CAMP_ENABLED` in `features.ts`): not built, no LISTEN, and the
  "Listen at the bonfire" beat has no place to fire at.
- Builds are sliced across frames by `buildScheduler.ts` and staged off-scene, so the
  world on screen is never half torn down and no frame blocks. This now includes the very
  first build, which reports real progress to the loading curtain (`buildProgress()`).
- PCF shadows with a texel-snapped frustum that follows the player; a tightened shadow
  camera depth range; per-tier map size, radius and normal bias.
- Facades darken a fixed band at their real ground contact line, independent of the
  shadow map: normalBias (needed to stop a wall's own face from acning against itself)
  pushes the shadow sample point away from exactly the corner where a wall meets the
  ground, which without this read as a stray bright line at the base of every building.
- Motorways and trunk roads paint as their own tier (`getRoadStyleKey`): a solid, wider,
  whiter centre line and a shade lighter asphalt than primary/secondary, without moving
  either out of the `major` `RoadFamily` that traffic-light and bus-stop placement key
  off.
- Time of day drives a gradient sky dome, star field, moon, fog colour, and custom shader
  uniforms for the facade/road materials Three's own light uniforms cannot reach.
- The camera has four player-facing dials — distance, pitch, responsiveness and field of
  view (`cameraSettings.ts`) — persisted with the rest of the user settings and applied as a
  *transform on whichever body rig is active*, so one "closer" means the same thing on foot
  as in the car. Distance leaves the first-person eye positions alone (they are eye
  positions, not framing); pitch rotates the boom rather than lengthening it, and tilts the
  aim instead in the modes that have no boom; responsiveness moves the easing time constant
  geometrically about its own previous fixed value, so the default reproduces the old feel
  exactly.
- Orbit is defined from the moment it was entered rather than from the world clock, so it
  starts directly behind the body instead of at whatever bearing the session had reached.
- The follow camera is held clear of the ground the physics callback reports — decks
  included — so a boom swung down a slope or off the side of a bridge no longer ends up
  under the world looking at the backs of its faces.
- Z-fighting is handled structurally rather than by bias tuning: class-ordered road
  elevation plus a fixed per-road draw order, extruded landuse terrain instead of decals,
  and road elevation smoothed to clear terrain without spiking.
- Grade separation is a sampled `RoadElevationProfile` per affected road
  (`roadElevationProfile.ts`) that rendering and physics both read. A crossing resolves by
  normalized `structure`/`layer`, the winner lifts to a clearance the module owns, and
  that lift then ramps out through the *shared road nodes* at each end — so a bridge tagged
  over its span alone still meets the ordinary streets it joins at the same height instead
  of ending in mid-air. Roads with no separation evidence never enter the map.
- A road tagged `bridge` stands off the ground on the tag alone (`BRIDGE_MIN_DECK_LIFT`),
  whether or not the crossing search found a road beneath it — which in a city built on
  water is most of them. The lift is capped at what the span's own length can ramp out at
  the max grade, so a footbridge over a ditch stays a hump rather than pushing a viaduct's
  earthwork into the paths at both its ends.
- The deck slab has a *per-point* thickness, so the approach ramps that carry a bridge back
  to street level are extruded as the same structure and taper into the ground where they
  reach grade, instead of the tagged span ending on an end cap with a bare ribbon
  continuing off it.
- Decks and their ramps carry parapet railings (`bridgeRailings.ts`), merged into one draw
  call, built off the same mitered ribbon frame (`roadRibbon.ts`) as the carriageway so a
  post cannot drift off the deck at a bend. Height grows with the deck's own lift rather
  than switching on at a threshold, so a railing rises out of the approach as it climbs.
- **Bridges are solid from both sides, and the space under them is empty.** A committed
  build hands physics a list of `BridgeCollider` frames (`world/bridgeColliders.ts`), which
  `physics/bridgeLayer.ts` streams in and out around the player the way buildings and props
  already are. Deck frames are boxes one slab thick, so nothing fills the clearance
  underneath: a car or a pill passes under a viaduct instead of climbing an invisible wall,
  and the same slab stops a jump from below at its underside rather than hoisting the
  jumper onto the road above (`resolveCharacterCeiling`). Railing frames are read straight
  off the *rendered* parapet prisms, so every opening, bend and slope is identical in
  collision and in the mesh without a second placement algorithm.
- **Every body asks the ground where it already is.** `roadElevationAtPoint` and the shared
  `groundHeightAt` callback take a `maxHeight`, and answer with the highest road surface at
  or below it. Callers pass their own height plus a small step allowance, so a deck
  overhead can never become the surface a body stands on, while a body already on that deck
  keeps it. This is what makes driving, walking, riding and busing *under* a bridge work at
  all — the car and its wheels, the pill, the blob, the horse, the follow camera and the
  bus's four suspension corner probes all go through it.
- The point query resolves against the same mitered triangles the carriageway is drawn from
  rather than a capsule around the centreline, so the pavement at an outer bend and at the
  endpoint overlap where two ways meet is solid, and the empty inner corner of a bend is
  not. Crossings resolve lowest structure first, so an upper deck in a stack clears the
  actual lower deck rather than the terrain beneath both.
- Parapets stop at junctions. A railing post or rail is dropped where another profiled road
  covers it at *the same height* (within a few centimetres), which is a deck-height test
  rather than a layer-tag test — so a ramp joining a tagged span at grade opens too. The
  rail between two posts is sampled along its whole length, so a narrow path joining
  between two posts still gets an opening instead of a rail across its mouth. A road
  crossing *underneath* is at a different height and leaves the parapet intact.
- Lamp posts stand on the surface under them rather than at `y = 0`: the terrain beside the
  road, or — where the road is a deck — inboard of its kerb, inside the parapet, at the
  deck's own height. The deck height is asked per road at the lamp's own distance along it,
  so a lamp on the street running *under* a viaduct is not hoisted onto it.
- An elevated deck draws in its own merged, depth-writing pass ordered after every ground
  road, which is what stops the carriageway it crosses over from painting across it. Ground
  roads still do not write depth, so same-class junctions resolve by draw order as before.
  The deck variant also alpha-clips: a depth write happens whatever a fragment's alpha is,
  so the near-invisible fringe its edge and tip fades leave was being written as an
  invisible occluder and bit holes out of the water and the road under a deck's own end.
- A deck is also the one road geometry that casts: it is a closed slab (top, underside,
  walls, caps) standing over a carriageway, each face group carrying its own vertices so
  none of them borrows another's normal. Ground ribbons still only receive — they can cast
  nothing but onto themselves.
- A road ribbon's ends dissolve over exactly the half-width stub `extendRoadEndpoints`
  adds past each mapped endpoint, and not at all where the end is a deck standing off the
  ground with an approach ramp to hand over to, or where a junction patch covers it.
- **Junctions and dead ends look like roads** (`roadJunctions.ts`, 2026-10-18).
  Superseded 2026-11-16 by the one road surface (top of this section); kept as history.
  - Where three or more flat roads meet, through roads included, a patch fills the node
    with curved kerbs between the arms. The ends it covers keep a 5cm opaque stub and stop
    dissolving past the far kerb.
  - A bend of 25° or more gets its outside corner filled.
  - A residential street that just stops ends in a turning circle. The circle is kept off
    buildings, water, other roads and banks.
  - Every patch paves the pavement-occupancy index with its outline. Lamps, benches, bins,
    post boxes, shelters and scattered tree trunks keep off curved corners, turning circles
    and rounded ends (2026-10-20). A service road or path gets a rounded end of its own
    width.
  - Patches carry no centre line or wheel tracks (`aRoadPaint`). They drape over landuse
    kerbs along the same contours the ribbons use.
  - Each arm is fanned from its own end. An end is joined only where the patch covers it.
  - A main road running through a junction, or split into two ways at it, keeps its
    centre line across the patch.
  - Tunnels, decks, ramps, piers and anything meeting them are left as they were. A road
    with an elevation profile still gets its junction where it lies at grade around the
    node (2026-10-20). Before, any profile at all left a junction out: 604 of them on the
    cached map, now 387, each on a real lift or dig.
  - On the cached map: 1631 patches with 88.6k triangles in a build, beside 190k of
    ribbon. Planning takes 560–840ms per build, in about 530 slices at p95 about 3ms.
  - Each patch is ordered against its own roads in its style's draw call
    (`orderRoadDrawing`): over the ones that end in it, under the ones that carry on.
  - Junctions joined by links inside one junction (one-way links up to 40m, two-way up
    to 12m: a signalled box, a roundabout's ring, a staggered crossroads) are drawn as one
    (2026-10-29, `joinCompoundJunctions`). Every patch takes the links' style, each link
    gets a cover, and all of it draws after every ground road, so every road ending in it
    stops at its mouths. The junction under Värmdöleden at the start of the opening ride
    was a patchwork of two shades, square ends and edge lines.
  - A kerb's curve runs at most 6m past where the two kerb lines meet, so a shallow fork
    ends in a tight nose rather than a wedge of tarmac (2026-10-29). Patches and fills are
    worn as evenly dark as a ribbon's tracks and grime leave it on average
    (`UNPAINTED_WEAR`); they were about 5% lighter. See `docs/logs/2026-10-29-roads-junction-clusters-ramps-merges.md`.
- Footpaths are opaque warm gravel with a pixel and a half of antialiased edge, so a
  crossing is the colour of the paths into it. At 0.22 opacity every crossing compounded
  into a paler blob, and footbridge decks clipped every fragment away.
- **The PS2 look** (`retroLook.ts`, `RenderOptions.retro`, on by default) is also the
  cheapest way to draw the world:
  - a 448-line frame upscaled with hard pixels, held in `<Canvas dpr>` so R3F keeps it
  - 16-bit colour with a 4×4 Bayer dither, through three's `CustomToneMapping`
  - the smallest shadow map (2026-10-31; it had none), so things cast and receive
    shadows in the default look too
  - buildings to 400m under fog 99.7% opaque at the cut
  - no grass normal map
- **Post effects** (`colorGrade.ts`, `postEffects.ts`, `RenderOptions.postEffects`, 2026-12-12):
  a Color grade (Neutral, Filmic, Teal, Nordic, Noir, Bleach), Bloom, Film grain and
  Chromatic aberration, under Settings → Look. Not a quality tier's, off by default, and
  changing one rebuilds nothing. With all off no pass runs. With any on, the scene goes into
  one multisampled half-float target and one full-screen composite tone maps it through
  three's own chunks, so the PS2 look's quantise and 448 lines still apply. Bloom is a
  5-level chain from half resolution down. See `docs/logs/2026-12-12-post-effects.md`.
- **Antialiasing** (`RenderOptions.antialias`, 2026-12-12): Off, FXAA, MSAA 2x, MSAA 4x
  under Settings → Graphics, set by the tier (Performance FXAA, Balanced and High MSAA 4x).
  Live: where the post pass can run, the canvas is made without MSAA, MSAA becomes the
  pass's scene-target samples, and FXAA runs inside the composite. Where it cannot run (no
  half-float), the canvas keeps its own MSAA as before. See
  `docs/logs/2026-12-12-antialiasing-option.md`.
- The world is flat by design and its landuse extrusions are deliberately small (a wood
  banks up to ~1.1m, everything else a 6-16cm kerb). Ground height is one function,
  `terrainHeightAt`, which tests real polygon containment rather than a bounding box —
  roads and trees both read the ground from it.
- Landuse polygon edges are bevelled, not a hard vertical wall — `buildParkGeometry`
  compensates for `ExtrudeGeometry`'s bevel extending past both ends of the requested
  depth, so the final height and ground contact point match the unbevelled version
  exactly, just with sloped rather than vertical top and bottom edges.
- The road elevation build is sliced into the frame budget: `buildRoadElevationProfilesJob`
  is a generator the surface build delegates to with `yield*`, yielding at each phase
  boundary and every 256 items inside its loops. Longest unyielded stretch 12.5ms -> 2.7ms
  at 3070 nearby roads, total time unchanged — which is the point of slicing.
- `buildRoadElevationProfiles` reads the ground through the terrain spatial index rather
  than scanning every landuse polygon per query — 2.1x at 1537 nearby roads, 3.9x at 3070,
  measured before and after. The index was the dominant cost of the whole step and had
  never been threaded into that module.
- GLB models can be spawned from the companion repository `12ants/models` (dev tools →
  Model library). The catalogue is discovered from the repository listing so a model added
  there needs no change here, with a baked-in fallback when discovery fails; every spawn is
  normalised from its own bounding box so its longest side is 4m and its base is on the
  ground, and placed through the same ground sampler everything else uses. *Tip last* turns
  a model authored Z-up upright and re-fits it. Decoration only: no
  collision, and a world rebuild leaves them alone.
- The intro screen shows the exact date and time of the push (`pnpm push` stamps
  `build-stamp.json`, `build-meta.ts` reads it), faint in the corner. The commit hash it
  used to show is gone.
- A body set down somewhere it was not standing a moment ago goes through one rule,
  `settleHeight`: the ejection from a sinking car and a teleport both use it, so neither can
  bury a body in a landuse mound or leave it standing on a lake bed. Teleport also sets the
  car's height, which it never did — it kept whatever elevation it had wherever it came from.
- Street furniture stands on the ground under it, not at `y = 0`: bus shelters, post boxes
  and traffic signals go through one `standOnGround` post-step off the shared terrain
  datum, and their collision frames follow. Deliberately a post-step rather than something
  the generators do (unlike the lamps, whose height also decides their *horizontal*
  placement) — where a shelter goes is a question about roads, how high it stands is a
  question about the ground.
- Water gets a foam shoreline: `buildShorelineGeometry` offsets a band inward from each
  water polygon's own boundary (never outward over land) with vertex colour fading from
  near-white at the true shoreline to the water's own tint at the band's inner edge, so
  it blends into the plain surface mesh beneath. No reflection yet — that needs its own
  render-to-texture pass, which nothing in this renderer has built yet.
- Water moves: two normal-map layers scroll against each other (one layer alone reads as a
  sheet sliding sideways), the surface is tinted towards the sky at grazing angles and left
  more transparent looking straight down, and the foam band washes along the shore in slow
  bands. All of it is a pure function of `setAnimationTime`'s clock, and one water material
  plus one foam material is shared by every polygon in a build. Each pixel of water is
  drawn once, by whichever sheet gets there first (a stencil, 2026-10-29): the map overlaps
  polygons of one stretch of water, and a second sheet over the first was a darker patch.
- **The shallows are drawn**, so the depth model is visible rather than only felt: a wash
  of pale bottom-colour runs in from every shore and fades to nothing at exactly the shelf
  width the gameplay uses, so where the wash ends is where you can no longer stand. A seam,
  where the water goes on in another polygon, is no shore, and a band meeting one runs
  its full width right up to it (2026-10-29). Both
  water bands come from one builder that clamps its width to what the polygon can hold —
  `insetRing` has no notion of a ring running out of interior, and a 7m band on a 6m
  stream folds inside-out.
- **Water has an implied depth** (`src/world/terrain/waterIndex.ts`). There is no bathymetry in the
  source and no elevation model at all, so a sheet drawn 2cm over the flat ground would
  make every lake ankle-deep. Depth is derived the way terrain relief is: a point is as
  deep as it is far from the nearest shore, shelving to 3.2m over 7m through the same
  smoothstep a landuse bank uses. Island rings shelve too. This is the surface bodies stand
  on inside water, and it meets the land exactly at the shoreline.
- **The player swims.** Wading is slower than walking and gets slower as it deepens; past
  1.15m of water the body lifts off the bottom and floats with its head out, and stands
  back up below 0.85m (two thresholds, so a body at chest depth does not flip every tick).
  The float height is pinned to the entry depth, so the changeover has no step in it. The
  pill and the blob both swim, through one shared `stepWaterMovement`. The horse wades the
  shallows and refuses deeper water — it does not swim, so the water's edge is a wall it
  can turn away from rather than a surprise.
- **A car driven into water drowns**: `entering` (still steerable, reversible) →
  `disabled` (no control, damped) → `sinking` (the player is put out, on the shore if the
  search finds one and swimming beside the car if it does not) → `submerged`, nose down.
  It runs every tick in every mode, so a car pushed in or abandoned in the water sinks the
  same way. Recalling the car is the explicit recovery. Car mode itself is currently
  disabled (`CAR_ENABLED`), so none of this is reachable by playing until it is put back.
- Roads: corner-aware smoothing on import, so straight runs keep their vertex count and
  only real bends are rounded; and a shaded cross-fall, so a carriageway reads as a
  crowned surface without tripling its vertex count to build one.
- `renderBudget.ts` scales facade instance caps, building draw distance, street-light
  count and pixel ratio under sustained frame drops.
- Buildings past 60% of the (budget-scaled) building draw distance skip the detailed
  facade batch and draw as the plain extruded box instead — a full window-grid/shopfront
  instance was being spent on a few pixels of silhouette out there. The cutover scales
  down with the render budget alongside the outer draw distance, so a struggling frame
  rate pulls both in together.
- Visibility checks are cheap enough to run four times a second: per-snapshot centroid and
  bounding-sphere caches, distance-before-frustum ordering, and an order-independent
  fingerprint instead of sorting and joining every visible building id.

## Play

- Every session starts at midnight with the time-of-day cycle running (both 2026-10-25);
  the cycle switch is remembered, the hour is not. The cycle starts when the world first
  appears, not at mount, so the loading curtain does not spend the night. The clock runs
  at half pace through night, dawn and dusk and 1.25x in full day (`timeOfDayPace`,
  2026-11-01): about 178 s of night, 157 s of twilight and 54 s of day, a 6.5 minute
  cycle where an even pace gave 89, 85 and 66 s in four minutes.
- Teleport, a random place, the car and a new bus ride work from the moment the player is
  at the kerb; a ride planned while the last bus is still pulling away retires it. A
  refused request says why (GET OFF THE BUS FIRST, NO OPEN PLACE IN REACH) in a short
  notice. See `docs/logs/2026-10-25-play-through-bug-sweep.md`.
- The phone is found, not owned: it lies glowing on Sergels torg (`phonePickup.ts`), and
  until the player walks over it there is no PHONE button, T and F do nothing, and no SMS
  toast shows, though messages still collect in its inbox. Finding it sets the saved story
  flag `phone:found`. The Sergels Torg teleport now lands beside it instead of in the
  fountain.
- An ENTER (or MOUNT) button floats over a car or horse in reach, placed by the runtime
  every frame, and does what E does.
- The forest rave invite is switched off for now (`FOREST_RAVE_ENABLED`); the bonfire camp
  still stands.
- The game opens on a bus ride: Saltsjöbadsleden to Ryssbergen South, routed at startup
  from live road data (`OPENING_RIDE` in `config.ts`), watched on the cinematic camera
  until the first press. Press **B** to get off anywhere along it.
- Walk up the aisle to the driver and **E · TALK TO DRIVER** opens a conversation: "hey
  kid, / this is the last bus. / this is a sketchy neighborhood. / are you sure you want
  to get off here?" Yes or no, he says "ok", and on yes the bus pulls in and sets you
  down; on no you ride on. Keyboard (Y/N, 1/2, arrows, Enter), mouse and a TALK touch
  button. The rider stands still while talking, and the conversation closes if the bus
  stops driving. The front wheel housings and the cab are rider colliders. The talk, the
  answer and getting off the bus are story flags; `opening:left-bus` was required by the
  bonfire's first beat and set by nothing until now. See
  `docs/logs/2026-10-24-talk-to-the-driver.md`.
- Crouch (**X**, or BALL on touch) curls the pill or blob into a low-poly ball that rolls
  at 7.2 m/s (10.5 boosted), spins by the distance it covers, and climbs any wall it is
  pushed into at 3 m/s on stamina: 100 to start, 25/s drained climbing, 20/s back after a
  1 s rest, and a climb needs 25 to begin. Glowing crystals, at most one per 48 m square
  (hashed, deterministic, on roofs inside footprints, never in water), each add 25 to the
  maximum (cap 250) and refill it. The maximum and the collected crystals are saved across
  a reload, scoped to the origin the item ids are measured from (`staminaSave.ts`,
  `terminalvelocity.stamina.v1`, throttled, flushed on pagehide). The pill's and blob's jump-climb is
  held at the face of a marked surface and paid for in the same stamina
  (`walkerClimb.ts`). The meter shows in zen mode. Flat roofs now hold a standing pill or
  blob (`resolveCharacterSupport`). See `docs/logs/2026-10-24-ball-and-stamina.md` and
  `docs/logs/2026-10-24-open-issues-alight-climb-save.md`.
- The bus road graph joins the two copies of a road that a tile seam cuts in two
  (`joinSeamCopies` in `busRouting.ts`), which reconnects Skuru, Ektorp, Björknäs and
  Orminge to the network. See `docs/logs/2026-10-24-tile-seam-routing.md`.
- Three player modes: driving the car, riding the bus, and on foot. Boarding, alighting
  and the automatic seat-to-curb walk are a small state machine (`busLifecycle.ts`).
- The walk off the bus is routed (`alightPath.ts`, 2026-10-31): down the aisle to level
  with the door, out through it and a step along the pavement toward the front, with
  rounded corners, one ease over the whole route, a duration from its length (1.2 to 5 s
  at 1.5 m/s on average, since 2026-11-01) and a facing that follows the direction of
  travel. The rider walks the aisle at 1.5 m/s, 2.4 with Shift and no sprint, and indoors
  the boxman's stride plays down to 0.45x rather than the outdoor floor of 0.6x, with
  setting off, pulling up and turning at 0.7x (2026-11-01, a little brisker than the
  first slow walk that day). It steps down
  only through the door, and the camera that takes over comes to rest outside, behind
  the player on the kerb.
- E on foot by the game's own car walks to its driver's door first (`approachPath.ts`,
  2026-10-31), round the bonnet or the boot when the door is on the far side, and gets
  in there; a jog past 3 m, given up after 3.5 s. Any steering takes the body back. The
  gta11 vehicles are boarded from within reach of their driver's entrance instead
  (`gtaVehicleInteraction.ts`).
- The blob (**G** on foot) has two selectable input schemes, swapped with **V** or the
  touch button and persisted like the camera mode. 'direct' is this project's usual tank
  layout; 'blobby' is the camera-relative drag-to-move scheme ported from the prototype
  kept at `docs/misc/blobby/`. The blobby scheme now resolves in `blobControls.ts` as a
  pure function, tested against the prototype it came from: analog movement magnitude so a
  touch stick at 30% walks instead of running, an auto-run threshold set past the forward
  bias every held pointer carries (so a walk is reachable with a pointer at all), a clamped
  forward axis, and a camera orbit rate lowered from the prototype's ~300 deg/s, which was
  tuned for an analog mouse rather than a keyboard's instant full deflection. The scheme
  was previously unselectable on touch, which is the one platform where drag-to-move is the
  only way to move. See `docs/logs/2026-08-15-blobby-controls.md`.
- The bus routes over drawn roads and with one-way traffic: ends snap to junctions a drawn
  road touches, hidden (tunnel) links cost 6x, and driving against a one-way way costs 2x
  rather than being forbidden, so the graph connects what it always did. The opening ride
  used to spend 895 m off any drawn road and 79 m inside buildings. See
  `docs/logs/2026-10-21-bus-routes-over-drawn-roads.md`.
- Bus routing is `ngraph.path` NBA* over a snapped road graph, with a precomputed
  accelerate/brake speed profile so corners are eased into and the quoted ETA matches the
  ride actually delivered. Routed paths are Douglas-Peucker simplified first, so the
  graph's 2m quantization jitter is not mistaken for cornering.
- The saloon sign shows the street the bus is currently on plus distance remaining, and
  faces back down the bus at the seats; the front blind shows where the service
  terminates and faces the street from outside the windscreen. Both hold their last
  resolved value between label points rather than blanking.
- Vehicle lighting and handbrake: all active vehicles (the procedural car, the bus and its SL
  shell, spawned GTA sedans, Winnebago, all 15 library/traffic models, helicopters, airplanes,
  and trains) run headlights on by default day and night, toggleable while driving or piloting
  with `L` (plus the legend chip and touch `LIGHTS` button); ambient roadside parked cars
  start dark and switch their headlights on once entered. Road vehicles carry rear tail,
  brake, and reverse lamps (aircraft carry landing and port/starboard navigation lamps;
  trains carry instanced front headlights on lead cars and red tail lamps on rear cars), and
  `vehicleLightRig.ts` pools three fixed shadowless `SpotLight` pairs across dynamic vehicles
  and train heads so spawning or streaming never recompiles city shaders. `Space` and the
  touch `HANDBRAKE` button lock the rear axle with isotropic sliding friction so road vehicles
  kick the tail out in handbrake turns and light their brake lamps. The bus saloon remains
  dim and warm (lamp 0.7, panels 0.17, floor pools 0.15). See
  `docs/logs/2026-12-09-vehicle-lights-and-handbrake.md`.
- Auto drive (2026-12-12): in the car, on the horse, or in any spawned vehicle, `U`, the
  game menu's Travel → `Auto drive…` (`Autopilot…` in an aircraft) or the touch `AUTO`
  button opens the route planner; the picked destination is driven along the road network
  at corner and signal speeds (car, horse, road vehicles) or flown in a straight line at
  cruise altitude (helicopter hovers low over it, the airplane circles). Any drive control
  hands back; the same key, row or button stops it. Ground autopilot brakes for a car, bus,
  train or person dead ahead (`autoDriveSensor.ts`), and steers a lane round one that is
  standing when the side is clear, though never round a red-light queue. Lost, it stops and
  asks the planner for a way back to the same destination (`autoDriveReroute.ts`).
  `game/vehicles/autoDrive.ts`; see
  `docs/logs/2026-12-12-auto-drive.md`.
- The bus is drawn and driven 1.12x its dimension sheet (`BUS_SCALE`, 2026-11-01), as the
  bus group's scale: everything in its own frame (saloon, seats, door, the rider's place)
  stays in the sheet's metres, and whatever crosses into the world (where the rider is
  drawn, the corner probes and wheel travel, the wheelbase along the route, the door
  button, the physics box) goes through the scale. The rider's aisle pace is divided by it,
  so the walk is the same speed on screen.
- The bus's wheels are covered: a housing closes every arch behind its wheel, a faceted
  band stands proud over each, and spats cover two thirds of the rear duals, all clear
  of the tyres at full lock and full suspension travel (tested). The saloon light is
  faked without new lights: fluorescent fittings down both sides, additive light pools
  on the floor and seats, glowing stop buttons and console instruments, and step lamps
  that light with the doors. 133 meshes became 123. See
  `docs/logs/2026-10-21-bus-wheel-housings-and-saloon-lighting.md`.
- The bus's wheels roll about their own axle proportional to distance travelled
  (`BUS_WHEEL_RADIUS`), front ones included even at full steering lock — the roll axle
  nests inside the steer group, so the two rotations never fight.
- Seven camera modes including a free-flying camera, each shown by name in the control
  hint and the touch camera button whenever it changes; a world inspector that raycasts
  the rendered scene; a teleport overmap; a live bus route planner.
- Camera placement per rig/mode (`cameraRig.ts`) and the nearby-places HUD ranking
  (`nearbyPlaces.ts`) are pure, tested functions extracted out of `terminalVelocityRuntime.tsx`'s
  frame loop — the rest of that loop (bus autopilot, on-foot movement, car physics, the
  inspector raycast, the render budget, the streaming state machine) is still one file.
- Bus/car/person movement and bus-lifecycle timing (`advanceBusLifecycle`) run on a fixed
  60Hz tick (`fixedTimestep.ts`'s `accumulateFixedSteps`), decoupled from render rate: a
  slow frame runs several bounded catch-up ticks instead of one dt-clamped step, so a
  frame-rate drop no longer runs the world in slow motion. Catch-up is capped at 8 ticks
  per real frame (~133ms), past which the remainder is dropped rather than owed forward.
  Camera easing, fog, the flashlight and HUD throttling are unaffected — they still key
  off the real per-frame delta.

## Interface

- E reaches further, and its floating buttons stay on screen (2026-11-29). Every press-E
  interaction has a longer reach: the car 6 m (was 4.5), a spawned vehicle's door 3.5 m
  (2.4, and the walker is carried there at no more than a run), the camper's door 2.6 m,
  the horse and a train 4 m (2.5), the fire 9 m (6), a shop's spots about half again, the
  bus door 1 m (0.6) and the driver 1.8 m (1.5). A shop's spots other than its door are
  offered only from inside its walls, which the longer reach would otherwise carry through.
  ENTER, MOUNT, GET OFF and TALK are no longer hidden when their object leaves the view:
  the button is held at the screen's edge on the object's side, from behind the camera
  too, with its arrow pointing there (`game/floatingButtonPlacement.ts`).
- A verbose system log for developers (2026-11-09): dev tools' "Verbose system logs" switch
  puts every world load, build (full, buildings, street, skyline), render-budget and shader
  step and the main gameplay changes into the LOG panel, which filters by subject and can
  be paused. `e2e/street-follow.spec.ts` (`@lean`, about a minute and a half) checks it and
  the street layer following the player in a browser.
- The title screen (2026-11-07, `TitleScreen`) is NEW GAME, LOAD GAME, MAP and SETTINGS.
  Only NEW GAME plays the bus intro: the runtime holds the opening ride back
  (`deferOpeningRide`) and boards it on `startOpeningRide`, so behind the title the player
  waits on foot at the start. NEW GAME asks nothing, not even over saved progress (which it
  erases, keeping settings and save slots), and nothing is pressed over the intro: the
  rider wakes 4 s into the film. LOAD GAME goes to a save's place with its progress; MAP starts
  at a preset place or one picked on the map, walking, driving or flying.

- Prompts to press a key are buttons now (`ui/hintPrompt.ts`, 2026-11-01): a runtime hint
  that names a key (E · TALK TO DRIVER, E · LISTEN, E · DISMOUNT, PRESS B TO GET OFF) is
  drawn as a button with that key on a cap, which does what the key does; one a floating
  button on the thing already offers (ENTER, MOUNT, GET OFF at the door) is not drawn
  again; only lines that say what is happening stay text. A coarse pointer gets no hint
  button, TouchControls having its own. The whole hint is still announced.
- Music (`game/audio/`, 2026-11-01): Satie on a felt piano, ported from the 12ants/satie
  repository (its synth voice and 23 scores; `scripts/import-satie-scores.mjs`
  regenerates them), scheduled ahead on the audio clock, shuffled with a breath between
  pieces, faded in and out. On for the opening film (from the first press, the browser's
  rule) and aboard any bus, off with the step down, and between rides the Music switch at
  the top of the game menu or M.
- Loading curtain with rotating original verse (`loadingPoetry.ts`), the current
  build step and a real progress bar. Streaming updates draw nothing (2026-10-31): the
  world stays playable behind them, and the step is still announced to screen readers.
- Installable web app (2026-10-31): `vendor/manifest.webmanifest` (fullscreen display),
  minimal bus icons (`favicon.ico`, 192/512 PNGs, a maskable 512, an apple-touch icon) and
  a small service worker (`vendor/sw.js`, production builds only) that caches the hashed
  build output and the page shell. Fullscreen is only ever asked for from a button; the
  first-tap-anywhere request on touch devices is gone.
- Aboard, a GET OFF button floats on the door while the rider stands level with it
  (`busExit.ts`), doing what B does, and E does the same there (hint `E · GET OFF`). It
  is green like ENTER, with a door symbol and an E key cap; both floating buttons are
  projected through an up-to-date camera after the lens is written (the stale view made
  GET OFF jump about while the bus moved) and kept whole on screen. Rides start the
  rider in the middle of the aisle.
- Asking to get off lights a red stop lamp over the doorway, seen from inside and out,
  until the rider is off (`setBusStopRequested`). The bus pulls in for it at 4.5 m/s²
  (`BUS_STOP_BRAKE`, was the 2.5 service rate) with a 1 m run-out (was 2 m), and the doors
  open on a 0.2 s time constant (was 0.35 s). Red signals are still approached at 2.5.
- The chase camera aboard is no longer clamped into the cabin: it can sit inside the bus
  or outside it, and building occlusion applies aboard too.
- `maplibre-gl` (JS and CSS) is dynamically imported by `OverMap`/`BusOverMap` rather
  than loaded from `main.tsx`, so the teleport/bus-planner map library — over a third of
  the whole gameplay bundle — only loads once one of those overlays actually opens.
- HUD regions can be hidden individually or all at once; settings persist to
  localStorage with a pagehide flush.
- The action bar (2026-10-31) is four groups of symbol buttons (`Icon.tsx`): travel
  (map, bus, random place), vehicles, tools (inspector, phone) and the game (dev tools,
  settings, fullscreen), each with a short word and its key in the corner; on a phone only
  the symbols show. The CAR button is gone (the vehicle menu's first entry), and the
  settings panel holds settings only. The key legend's single-press keys (E, B, C, N, G,
  V, Z) are buttons too; held keys stay labels.
- A Developer mode switch in the settings panel turns the developer surface on and off
  without rebuilding the runtime, and the choice is remembered. `?dev=1` still switches
  it on at load without saving it.
- The player's lens opens up on an upright screen (`fovForAspect`): landscape draws the
  dialled vertical angle, portrait keeps the angle across the screen's mean side, capped
  at 120 degrees up (95 dialled at 390×844 draws 116 up, 73 across, where it was 53
  across). It follows the screen live, so turning a phone re-frames the view.
- A faint fullscreen button sits in the top-left corner from the loading screen on, above
  the loading curtain, and never moves; the speed readout steps right to clear it. The
  top-right corner holds the game menu
  (2026-10-31, `GameMenu.tsx`). The menu is a narrow column of sections that open one at
  a time: travel, vehicles, camera, player, what is on screen, settings, and restart app.
  On a touch screen it replaces the action bar. Touch controls show only what does
  something now: the interact button only while E would, named by its prompt. The look
  pad covers the whole screen under every other piece of HUD; it was the right half, on
  top of the action bar, and swallowed its taps. See
  `docs/logs/2026-10-31-touch-layers-corner-and-menu.md`.
- Touch controls and a mobile layout; dialog focus management; live regions for status.
  A touch device boots with its controls on (zen hides only the chrome), and gets a PHONE
  button once the phone is found.
- Keys: Ctrl/Cmd/Alt chords are the browser's; only text fields count as typing (a dragged
  slider no longer swallows shortcuts); a HUD button or slider focused by a click hands
  Space, Enter and the arrows back to the game (`keyboardCommands.ts`,
  `usePointerFocusRelease.ts`). The action bar fits one row at 1280 px, and the nearby line
  names each place once and never the street you are on.
- The UI is a restrained monospace, monochrome UI language with
  square controls, visible focus, safe-area-aware mobile surfaces, and 44px coarse-pointer
  targets. Dense world settings become a bottom-anchored surface on phones.
## Story

- `src/story/` defines a versioned closed schema for manual, route-progress, near-place,
  and interaction triggers plus flag and dialogue effects. Validation rejects duplicate
  ids, unknown references, invalid progress, blank dialogue, and conflicting phone/GPS
  outcomes before imported or edited data is trusted.
- `src/story/projects/terminalvelocity-opening.json` transcribes the accepted opening premise and
  existing bonfire dialogue. Runtime story consumption is intentionally separate work.
- `src/story/storyRuntime.ts` (item 15): a minimal flag store, added because item 11's
  runtime does not exist yet (only the authoring/validation schema above does). Holds a
  `Set<string>` of set flags, applies `set-flag` effects, evaluates a beat's
  `requiredFlags`, and serializes to a plain string array for reload persistence.
  Deliberately small — not a trigger evaluator, not wired to game state — and should be
  absorbed into a real item 11 runtime once one exists rather than grown alongside it.
- `src/story/projects/stable-quest.json` (item 15): find-stable / take-tranquilizer /
  mount-horse beats, gated through `storyRuntime`'s flags. The tranquilizer is a flag
  (`stable:tranquilizer-taken`) the stable sets, per the backlog's stated fallback, since
  no inventory/carry system exists.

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

## First-load spatial indexes

- `src/world/spatialGrid.ts`: one uniform XZ grid (`createSpatialGrid`, plus a
  `memoizedSpatialGrid` keyed by source-array identity) shared by every stage that used to
  answer a local question by walking a whole snapshot. Four such scans were quadratic in
  the size of a real fetch, and each ran between two of `buildScheduler`'s yields, so the
  scheduler could not break them up: the worst was a single 14-second build slice, which
  is what the game freezing on "Assembling streets, water and rooftops" actually was.
- Migrated onto it: `findRoadCrossings` (23.4 s → 0.21 s on the opening snapshot, same
  4 020 crossings in the same order), `roadClearance`'s `isPointOnAnyRoad` /
  `isPavementClear`, and `doorstep.ts`'s neighbour and water overlap tests. The seam-copy
  dedupe in `maplibreProvider` was bucketed by source feature id instead (4.7 s → 0.65 s
  for the whole normalize pass).
- Build slice sizes cut (`ROAD_CHUNK`/`AREA_CHUNK`/`FACADE_RECORD_CHUNK` to 8,
  `BUILDING_MESH_CHUNK` to 16) now that per-item cost is known; street lights clipped to
  the building draw distance like every other placement stage. Whole geometry build
  ~19.7 s → 3.6 s, worst single slice 14.3 s → 0.25 s.
- Not done: two placement stages (lamps, neon) are still one unyielded block each,
  ~180-250 ms (trees now yield; see Procedural generation above); the first world still commits atomically rather than in layers; the
  start location and the 2 800 m terrain fetch radius are unchanged. See
  `docs/logs/2026-08-05-first-load-spatial-indexes.md`.

## Load time (2026-10-25)

- A world build in Node is timed by `pnpm perf:build` (`scripts/bench-world-build.mjs`):
  committed tiles, the curtain's pump loop, the slice histogram and a fingerprint of
  everything built, so a speed-up can be shown not to change the world.
- `roadElevationAtPoint` reads a grid of surface quads (16 m cells, one index per margin, built
  as a sliced job right after the profiles) instead of every quad of every profile near the
  point. The railings' junction test, which asks it every 20 cm along every parapet, was half
  of a central-Stockholm build: 2 981 ms → ~460 ms at Sergels Torg. Physics's ground query
  uses the same index.
- Water polygons too large to file in the grid are box-rejected before their ring test, in
  `isInAnyWater` and in the doorstep overlap test (`boundsOverlap` in `spatialGrid.ts`).
- Footpaths, junction patches and railing geometry stop at the building distance plus the
  520 m streaming drift (`ANCHOR_DRIFT`, 920 m with the PS2 look), the reach the scattered
  trees already had; roads and water still draw to 1 200 m. Sergels Torg: 3 857 → 3 094 roads.
- Facade records are cached per snapshot and terrain index, so a visibility rebuild no longer
  solves every visible building's facade again (Gamla Stan: median rebuild 17.5 → 9.5 ms).
  Doorsteps are tested against every building in the snapshot, not just the visible ones.
- Shaders: the bus hides a `bus:body` group and puts its lights out instead of hiding itself
  (`setBusShown`), so its lights never change the light count every lit program is keyed on;
  each staged layer of a build is handed to `renderer.compile` before the swap
  (`ThreeWorld.setShaderWarmup`); and a warm-up world (`shaderWarmup.ts`) is compiled while
  the tiles load and kept for the session. At the start location, programs linked after the
  curtain went from 19 of 29 to none.
- Builds measured in Node, cold run first: Sergels Torg 6.4 s → 2.6 s (warm 6.0 → 1.8 s),
  Gamla Stan 4.8 → 1.9 s, Sickla 2.5 → 1.5 s, Ryssbergen South 1.9 → 1.3 s. See
  `docs/performance/2026-10-25-load-time.md` and `docs/logs/2026-10-25-load-time.md`.

## Load time (2026-11-08)

- The precomputed start area (`nacka.json`) is built with the runtime's
  `WORLD_DATA_RADIUS`: it had shipped with 319 of the 1 661 buildings dev builds there,
  under a key that said otherwise. Written compact, 12.2 MB became 5.8 MB.
- The hashed build is cached for a year (now the `headers` in `vercel.json`). Vector tiles
  were sent as `application/x-protobuf`, which Vercel does not compress; since 2026-12-22
  they are `application/octet-stream`, which it does.
- The blob model and the Draco decoder load only when the blob form is on.
- Committed tiles load without waiting on openfreemap's TileJSON; the tile manifest is
  written from the tiles on disk and is what decides whether a tile is asked for locally.
- At Hills 0 (the default until 2026-11-28) a load fetches and resamples no elevation;
  turning Hills up reloads the place with its ground.
- react-three-fiber has its own vendor chunk (the main chunk is 748 KB, was 903 KB).
- The first load's stages are User Timing marks (`terminalvelocity:load:*`).
- A cold production load fetched 10.0 MB before the curtain lifted, against 18.1 MB
  before. See `docs/performance/2026-11-08-load-and-frame-guide.md` and
  `docs/logs/2026-11-08-load-optimisations.md`.

## Streaming at speed (2026-11-09)

- The world keeps up with the car's boost. A street-layer rebuild costs a third to a half of
  what it did (82-256 ms of CPU at Nacka, was 257-454): each way's pavement is planned once
  per snapshot (`PavementPlanCache`), the water test walks only the shoreline edges at the
  probe's level (`ringIndex.ts`), and the point-on-road test has a finer grid.
- A streamed snapshot no longer cancels the build in flight (`RebuildOptions.queue`), and
  goes in before its street layer, under the old one; a first load or a teleport builds it
  all before it goes in, as before.
- The builder's share of a frame rises from 4 ms at town speeds to 10 ms from 60 m/s
  (`worldBuildBudget.ts`), off the anchor's own speed, and the render budget does not count
  it. A fast player's street layer is built up to 240 m ahead, and starts as soon as the
  scheduler is free.
- `pnpm perf:drive` simulates a drive at a speed in Node: at 150 m/s a snapshot goes in
  1.1 s after it is asked for (was 3.3 s) and the street layer never falls out of reach
  (was 56% of frames).

## Road tunnels (2026-11-17)

- Road tunnels can be driven, walked and flown through: down an open cutting with retaining
  walls and a parapet, through a lit tube, and out of the far portal, on the flat world and
  (untested by eye) over real ground. Footpath underpasses, archways into courtyards and
  ramps into garages under buildings stay hidden (`roads/tunnelScope.ts`).
- A drivable tunnel lies 6 m under the ground over it along its whole length, with the dig
  ramped out into its approaches at 6% (`roads/roadElevationProfile.ts`); the plan of tubes,
  cuttings, walls, floors, portals and lights is `roads/tunnelPlan.ts`; the cuttings are cut
  out of every ground layer as it is built (`terrain/groundCuts.ts`); a tube is lit by its
  own light, not the sky (`roads/tunnelGeometry.ts`).
- The physics ground in a tunnel is the road for a body under the terrain and the hill for
  one over it (`roads/tunnelGround.ts`); walls and ceilings are bridge-layer colliders, which
  keep the chase camera in the tube. The bus still routes round tunnels.
- On the shipped map: 24 to 46 portals per snapshot, 1.5 to 7 km of tube.
  open items in [`todo/tunnels-and-rails.md`](todo/tunnels-and-rails.md). Rails come next.
- Looked at in a browser 2026-11-19, inside a tube and at the mouths with Hills on Real:
  - a walker in a tube stays on its road when the world restreams;
  - the tube's road is lit like an open road at noon, and its lights run along the road;
  - out of a hillside mouth the approach comes back to grade in world heights;
  - a cutting's floor lies on the shoulders only.

## Rails (2026-11-18)

- The rail lines in the tiles are kept as `WorldData.railways`, apart from the roads, and
  drawn as track: a ballast bed with sleepers and two rails at the line's gauge (Roslagsbanan
  at 891 mm), trams' rails set into the street, and any line's rails set into the road across
  a level crossing (`rails/railGeometry.ts`). Past the street's reach a line is a flat strip.
- Lines go into the road profile build shaped as roads (`rails/railStyle.ts`), so a rail
  bridge is lifted over the street it crosses and stands on a deck with piers that can be
  walked across, a road bridge clears a line, and a rail tunnel is dug and opened at its
  mouth by the tunnel planner, closed just inside by a dark wall. No lamp, post or tree
  stands on the track.
- Trains run on the lines round the player (2026-11-20): pendeltåg-like sets, tunnelbana
  sets, light rail, Roslagsbanan and trams, each on its rail heads, keeping left on the
  main lines and right on the tunnelbana and trams, placed from the game clock alone
  (`game/vehicles/train*.ts`). They stop at the mapped stations, and a standing train can be
  boarded with E and left with E at a later station, the camera on the train. The cars near
  the player are solid to cars, props and the walker.

## Places to walk into (2026-11-26)

- The map's filling stations are places to walk into, abandoned. A station is a shop
  with a door and windows (glazed, smashed out or boarded) and a canopy over pump islands
  in front of it. Inside are a till, fridges, looted gondolas (one over on its side),
  fallen ceiling tiles and litter, all seeded by the place, so it is the same mess every
  visit. So are shops and diners where their POI stands in a low building of its own. A
  café in a block's ground floor stays a facade. On the shipped tiles that is 25 of 34
  stations, 36 shops and 195 diners (`world/places/`).
- E opens and closes the door, tries the lights (most have no power; the rest stutter on
  and flicker), searches the shelves, fridge, till or kitchen, and tries a dry pump. One
  find a place refills stamina. The roof is cut away over a player inside
  (`game/places/`). Speech lines now show in zen mode, since each answers a press. How
  each place was left is saved across reloads, in save slots, and erased by NEW GAME
  (`placeSave.ts`, 2026-11-27).

## Inventory (2026-11-27)

- Twelve slots of what the player carries (`game/inventory/`), held by the runtime and
  shown by I, the game menu and a legend chip (`InventoryPanel.tsx`).
- **Finds are kept.** A place's find (an energy drink, water, cola, chocolate, glucose) is
  kept rather than drunk on the spot, and used later for stamina, health or both.
- **Guns are found.** A new game carries only the crowbar. A station's till or a diner's
  kitchen now and then holds a pistol or a shotgun, with their first rounds, and searched
  spots hold ammunition. Boxes drop it too, to be walked over.
- **Ammunition is spent.** A shot spends a round, an empty gun clicks, and the combat HUD
  shows what is left.
- The phone shows as a key item. The inventory is saved across reloads, away from home
  too, and in save slots; NEW GAME resets it.

## Combat (2026-11-27)

- Enemies and weapons, off until switched on (Settings > Game > Enemies, or K). Red boxes
  spawn 24-40 m round the walker, dry and in the open, and close in. They walk along a
  wall that stops them and turn back at a corner, and hurt the walker on contact. At no
  health it is knocked down: the boxes are cleared, health comes back, and spawning
  pauses. 1, 2 and 3 draw a crowbar, a pistol and a shotgun; the left button or R attacks
  (touch: ARM and FIRE).
- Shots aim along the walker, which a drag now turns while armed. They bend onto an enemy
  a few degrees off and dip onto something they can damage under the aim.
- Street furniture has hit points by kind and is torn loose at none, through the same
  dislodge a car crash uses, so it stays down where it fell. A spawned vehicle is wrecked:
  burnt out, thrown, and no longer boarded. A health bar, the weapon and the tally show
  while there is a fight (`game/combat/`,
  `logs/2026-11-27-enemies-and-weapons.md`).
- The fight is heard, from sounds made in the browser (`game/audio/combatSounds.ts`, with
  a Sound effects switch), and vehicles take part: a parked one blocks the boxes, and a
  car, the bus or a train going faster than a walk runs one over.

## Performance by default (2026-11-29)

- The default quality is Performance; a Balanced stored under the old default is moved onto
  it once (`RENDER_OPTIONS_REVISION` 2). Balanced and High draw as they did.
- Performance cuts the ground on a 16 m elevation grid (8 m at the others), lights the
  ground, landuse and pavements with Lambert, and sees 450 m (was 650 m). Changing the grid
  loads the place again, as Hills does.
- Nothing is drawn while a world loads under the curtain, and the programs a build compiles
  are finished a few at a time before the frame that first draws with them
  (`programPrimer.ts`).
- The boxman and the gta vehicles are meshopt and WebP (`scripts/compress-models.mjs`): 2.3 MB
  to 0.6 MB, the boxman, loaded at start, 757 KB to 318 KB.
- Headless, under SwiftShader, on the defaults: a frame went from 2.1 million triangles at 0.5-0.6 fps to 0.53 million at about 2.3 fps,
  and the curtain lifted at 8-12 s instead of 22-26 s.
- The quality tiers are presets over graphics options of their own (Settings > Graphics):
  Lighting, Lamp light, Shadows (off, baked, live) and their detail, Draw and Detail distance,
  Ground detail, Props (street furniture density) and Resolution. Changing one shows Custom.
- The landuse relief (Height differences) is off by default, over the real ground; a relief
  stored under the old default is moved off once. The grass is switched off for now
  (`GRASS_AVAILABLE`), its setting hidden.

## Distant buildings and fast driving (2026-11-29)

- The skyline draws each building with its own facade's window grid, frames, glass, lit
  window and shop band (Distant buildings: Matched, or Simple's generic grid), lit as the
  facades are. Over a 24 m band at the near tier's edge the two dissolve into each other
  by an ordered dither rather than swapping whole cells (`lodFade.ts`). How much of the
  detail distance is drawn in full is the Full facades option (Near, Medium, Far).
- Without the surface patterns (Performance's default), the landuse is a mesh per 384 m
  tile and material variant, the colour in the vertices: Nacka's first world went from
  485 landuse meshes and 477 materials to 44 meshes and one.
- The world keeps ahead of a fast driver. A fast player's roads and landuse are built
  round a point up to 650 m ahead of them. Each snapshot is fetched there and preloaded
  in time, while the last one still builds. A streamed world goes in under whatever
  street layer is up. The builder takes up to 14 ms of a frame at 150 m/s. A streamed
  world's buffers go up over the frames before it swaps in.
- On a straight drive from Nacka to Sergels torg in real time over real ground
  (`pnpm perf:stream`), the end of the roads was in sight in 5% of frames at 150 m/s
  (was 49%), 0-1% at 100 m/s (was 34%) and none at 60 m/s (was 7%). The dense city centre
  still outruns the builder at 100 m/s and over.

## Faster building rendering and lower facade LOD (2026-12-01)

- Missing visible skyline cells now build ahead of surface and street jobs in `pump()`,
  reading from the latest known snapshot (`queuedData ?? currentData`) and forcing at least
  one missing cell per pump within 200 m (covering `buildingLayer`'s 140 m collider reach),
  so newly entered areas show buildings within frames alongside their collision boxes rather
  than waiting 4-8 s behind surfaces and street builds. Per-snapshot and per-terrain caches
  use `WeakMap`s to avoid thrashing between queued and committed snapshots.
- Overlapping in-flight near-tier `rebuildBuildingsJob` builds are allowed to finish instead
  of cancelling on every 250 ms cell-boundary check. Near-tier roof and plinth materials are
  cached and shared across rebuilds (also fixing a bug where `disposeMeshesIn` disposed the
  shared `nearSkylineMaterial`).
- Overall facade LOD is reduced: `FACADE_DISTANCE_SHARE` tightened to `0.2 / 0.32 / 0.5`,
  `facadeInstances` lowered to `900 / 3,500 / 6,000`, `MAX_VISIBLE_BUILDINGS` lowered to
  `600`, Performance defaults moved to `facadeDistance: 'near'` and
  `distantBuildings: 'simple'` (`RENDER_OPTIONS_REVISION = 4`), `FACADE_FRAGMENT_SHADER`
  distance-culls fine procedural ornament past 55 m (and skips noise lookups on unlit
  windows), and 3D secondary details cap awnings at 48 within 160 m.

## OSM2World-style world richness and fast-loading pipeline (2026-12-01)

- **Persistent caching and worker pool**: `vendor/sw.js` caches `/worldcache/{tiles,elevation,areas}/`
  cache-first under `terminalvelocity-worldcache-v1` (manifests stay network-first; `404`s never cached),
  and `tileDbCache.ts` persists live OpenFreeMap `.pbf` and Mapterhorn `.webp` tiles in IndexedDB
  (`idbHits` reported in source diagnostics). Pure normalization moved to `maplibreNormalize.ts`,
  and `vectorTileDecodeClient.ts` now dispatches tile decode, normalization, and `/worldcache/areas/*.json`
  parsing across a least-busy Web Worker pool (2 workers in browsers) with main-thread fallbacks.
- **Material-grouped merged near roofs**: `buildBuildingsInto` merges near-tier roofs by cached
  material key into `world:roof:<bucket>` meshes while preserving per-triangle World Inspector
  picking and highlighting (`INSPECTION_USER_DATA_KEY`).
- **Outdoor POIs and parked cars**: `maplibreNormalize.ts` extracts outdoor OpenFreeMap POIs
  (skipping indoor ones, deduplicating across tile seams, and tagging `place_of_worship` building
  footprints as churches). `osmProps.ts` renders instanced 3D props (bollards, barriers/gates,
  recycling banks, info boards, picnic tables/BBQs, monuments, playgrounds, EV chargers, shelters)
  and deterministic low-poly parked cars on `parking`/`garages` areas with aligned physics colliders
  and `PavementOccupancy` footprints.
- **Waterways and road surfaces**: Decodes the OpenFreeMap `waterway` layer (`river`, `canal`,
  `stream`, `ditch`, `drain`, skipping tunnels) into `waterways.ts` terrain-draped ribbons sharing
  `waterMaterial` (trimmed against mapped polygon water). Preserves `transportation.surface` so
  cobbled streets render with a procedural granite sett shader (`world:road-surface:cobble`),
  wooden walkways use timber planks (`pier`), and unpaved minor roads use gravel (`path`).
- **Richer building geometry and sports pitches**: Retains valid elevated `minHeight` building
  parts with pass-under colliders (`buildingColliders.ts`) and underside soffit caps
  (`buildingSkyline.ts`); adds `skillion`, `mansard`, `pyramidal`/church spire, and `round` barrel
  vault roofs (`roofShape.ts`, `roofStyle.ts`, `roofVolumes.ts`); adds instanced `withLodFade`
  rooftop chimneys, HVAC units, skylights, and spire finials (`rooftopDetails.ts`); and adds
  terrain-draped sports pitch markings and instanced soccer goals, tennis nets, and basketball
  hoops (`sportsPitches.ts`).

## World and rendering pass (2026-12-02)

- **Knocked-over lights go dark**: knocking over a street lamp, lit "no" ad board, or traffic/pedestrian signal extinguishes every light channel (emissive lens/panel, halo, real `lampLightRig` spots, `lightShadows` decals, and `lampLightMap` baked pools via incremental subtraction that preserves coverage radius) and persists across street-layer rebuilds by stable prop ID (`extinguishProp`). "No" ad boards now register colliders and break into base and screen pieces (`noSigns.ts`, `registerWorldProps.ts`, `lampLightMap.ts`).
- **Traffic lights at zebra crossings**: mid-block zebra crossings on multi-lane and arterial roads now receive paired 3-aspect vehicle heads, kerbed 2-aspect red/green pedestrian heads, and painted stop lines (`trafficLights.ts`, `roadMarkings.ts`) running a deterministic 34 s clock cycle synchronized with `busCorridor.ts` so buses obey red crossing lights.
- **Higher-resolution nested terrain elevation**: `WorldElevation` adds a conformal nested inner patch (`elevation.ts`, `groundMesh.ts`, `latticeDrape.ts`, `terrainGeometry.ts`) stitched edge-for-edge to the outer grid with zero T-junctions. `elevationSource.ts` fetches z14/z15 Mapterhorn tiles with session-cached parent-tile fallback to z13 and consults `/worldcache/elevation/manifest.json` before probing local tiles. `Ground detail` offers Coarse (8/16 m, z13 offline default), Fine (4/8 m, z14), and Ultra (2/8 m, z15).
- **Longer roads, bridges, and train tracks**: `structureReach.ts` closes connected bridge chains (plus ground abutments, up to `BRIDGE_CHAIN_EXTENSION_METERS` 600 m past draw reach) and connected railway corridors (up to `RAIL_CHAIN_REACH_METERS` 2,200 m) with a wider profiling pad and stable bridge-chain datums (`roadDatum.ts`). Trams render full-length rails in the surface pass, bedded lines extend steel rails past sleepers (`railReach`), and `trainNetwork.ts` chains tracks across the loaded snapshot without clipping runs at `buildingDistance`.
- **Reachable building and place doors**: doorsteps now build on every quality tier (including Performance), add parallel-to-facade dog-leg flights for steep drops or tight kerbs (`doorstep.ts`), cut plinth skirts down to downhill door thresholds (`plinths.ts`), avoid shadowed high treads in `doorstepSurfaceAt` and elevated road decks in `walkableIndex.ts`, reserve doorway/stoop zones in `PavementOccupancy`, and add exterior concrete steps and walkable treads to enterable `WorldPlace` buildings on sloped ground (`placeMesh.ts`, `placeLayer.ts`).
- **Matched building LODs across the dither crossfade**: `Simple` and `Matched` skylines now share `solveBaseFacadeGrid` (`facadeRecords.ts`, `buildingSkyline.ts`) so window rows, bays, lit-window tint, doors, ground slopes, plinths, cornices, and shopfronts align across the 24 m fade band. Near-edge cells upgrade once full facade context exists, `nearLodRadius` clamps on `MAX_VISIBLE_BUILDINGS` truncation, `lodFade.ts` phase-shifts its Bayer matrix against the retro pass and supports instanced attachments (`withLodFade`), `buildingFacade.ts` subtracts `WALL_OUTWARD_STANDOFF` and fades fine ornament smoothly inside the fade band, and flat/pitched skyline roofs close wall-top slits and gable undersides.


## Verification

2052 Vitest tests across 176 files and 29 Playwright e2e specs, lint and `pnpm typecheck`
clean, after merging `ccr-c54c206e-9sc9gj` into `main` (2026-10-25; all passing). Before
that: 2019 Vitest tests across 174 files and 28 Playwright e2e specs, with `pnpm typecheck`
now in the gate (2026-10-25; all passing, see
`docs/logs/2026-10-25-play-through-bug-sweep.md`).
Before that: 1989 Vitest tests across 171 files and 28 Playwright e2e specs (2026-10-25; all
passing, see `docs/logs/2026-10-25-phone-pickup-and-opening-fixes.md`). Before that: 1979 Vitest
tests across 170 files and 25 Playwright e2e specs (2026-10-25; all passing,
see `docs/logs/2026-10-25-load-time.md`). Before that: 1759 Vitest tests across 156 files
and 19 Playwright e2e specs (2026-10-17; all passing,
see `docs/logs/2026-10-13-cinematic-world-and-camera-pass.md`). Before that: 1124 Vitest tests across 123 files in `tests/` (as of 2026-08-06; all passing), plus 16
Playwright e2e specs for the HUD, camera modes, world surfaces, the nearby panel, the
inspector, and the bus planner — all 16 passing as of 2026-08-06, after fixing two failures
the full suite surfaced (a devMode-gated test gap and a lazy-import timeout; see
`docs/logs/2026-08-06-e2e-suite-fixes.md`). `pnpm test:all` is the gate.

- The blob form (G) and the ball (hold X) are switched off by `PLAYER_FORMS` in
  `gameplayConfig.ts` (2026-11-01): the entry points no-op and their menu/legend/touch
  entries are hidden; the models, controls and tests are kept.
- (2026-11-02) The music plays from the start until the menu switch or M turns it off; the bus
  no longer switches it. Aboard, the touch bar has no action buttons: TALK floats on the
  driver (`setTalkButton`) as GET OFF floats on the door. The look drag pans the camera
  aboard the bus too.
- (2026-12-06) Restream hysteresis (`src/game/streamRestream.ts`): the world is streamed
  afresh only once the player has moved 300 m from where the last restream was decided (or
  is 700 m from its centre), so turning round or lapping a block no longer replaces it.
- (2026-12-13) Lamps and trees in cells (`src/world/props/propCells.ts`, `propCellLayer.ts`):
  the street layer places them, and they are drawn a 128 m cell a batch outside it. A cell
  whose contents are unchanged is kept from one street layer to the next; the rest are built
  nearest first, a few a frame, after the layer goes in. Placement is clipped by whole cell.
- (2026-12-13) Shorter build slices: the surface plan's tile filing, the deck sheets, road
  markings, the ramp relaxation, door paving, the walkable index and the railings yield by
  the work done rather than by a fixed count of ways; playground equipment geometry is
  merged once per kind. A 60 s drive at 120 m/s in Node: slices over 16 ms 22 → 11-13,
  worst slice 30.5 → 23-25 ms ([log](logs/2026-12-13-shorter-build-slices.md)).
- (2026-12-13) The ground plane is toned 1 500 vertices a slice and the seam pass looks up
  5 000 road vertices a slice, the two longest single slices left
  ([log](logs/2026-12-13-ground-plane-and-seam-slices.md)).
- (2026-12-13) Fewer draw calls: landuse polygons that share a pattern are drawn as one mesh a
  tile under the surface patterns too (the town's lawn share per vertex), and lamps and
  trees are in 256 m cells. A frame in the app at Nacka: 737 → 625 draw calls, 387 → 293
  geometries, 70 → 71 programs ([log](logs/2026-12-13-fewer-draw-calls.md)).
- (2026-12-13) Dense-area build slices: Sergels Torg (central Stockholm) was much worse
  than Nacka's usual benchmark spot. A sidewalk/carriageway check now caches each road's
  line segments instead of rebuilding them per call, and the road-elevation index's
  spatial-grid build is sliced instead of run whole. Worst build slice at Sergels Torg:
  57-100 ms → 47 ms ([log](logs/2026-12-13-dense-area-slices.md)).
- (2026-12-13) The skyline's own geometry build (walls, roofs) is sliced building by
  building for a stale cell being rebuilt, not just its facade records; a cell with no
  mesh at all yet still finishes in one call, so a collider is never left with nothing
  visual over it. Sergels Torg's worst skyline-pump time: 22.6-57.8 ms → 8.5-17.3 ms
  ([log](logs/2026-12-13-skyline-slicing.md)).
- (2026-12-13) Three more dense-area hotspots: a tunnel's ceiling loop now yields by
  segment rather than by ceiling (a junction's few long ceilings never tripped the old
  per-ceiling budget), `platformColliders`' caller yields between plans instead of
  running every platform in range as one block, and door paving's per-slice wall budget
  is smaller (a dense block's many small buildings used to add up before it tripped).
  Sergels/Gamla Stan sample hits in each chain: tunnel geometry 78/103 → 32/48 (worst
  30-59 ms → 21-26 ms), door paving worst 30-43 ms → 24-32 ms, worst build slice overall
  47-100 ms → 37-65 ms ([log](logs/2026-12-13-dense-area-hotspots-2.md)).
- **2026-12-13: the lamp lights' shadow passes draw only what moves, and the street-name
  lookup no longer scans every road.** three tests shadow casters' layers against the main
  camera, never the shadow camera, so the four lamp lights' "movers only" layer did nothing
  and each lamp pass drew the near city again; `render/layeredShadowPasses.ts` runs the pass
  once per shadow-camera layer mask. At Nacka by night while moving: 633 to 386 draw calls
  and 3.8 M to 1.8 M vertices a frame, the shadow pass's main-thread JS 5.6 to 2.0 ms
  (dev build). `resolveCurrentStreet` (4-12 times a second) rejects roads by a cached box:
  9.1 to 0.08 ms a call at Sergels torg, 4.8 to 0.02 ms at Nacka, the same answers
  ([log](logs/2026-12-13-deep-performance-pass.md)).
- **2026-12-13: the sun's shadow map keeps the still city's depth.** A pass where only
  bodies moved copies the city's depth back (a depth blit) and draws only them; the city is
  drawn again when it, the light or the frustum changes, when a prop moves, and at least
  every 30 passes. Main-thread time of the pass 1.8-2.3 to 0.7-0.9 ms (dev build), the same
  image; at 60 fps an estimated 80% of passes cached walking, 58% in a car at 15 m/s
  ([log](logs/2026-12-13-static-shadow-cache.md)).
- **2026-12-22: every map preset's map data is precomputed at deploy, not only Nacka's.**
  `build:release` writes six areas; each is downloaded only when its place is asked for. A
  teleport's data stage: Gamla Stan 3.3 to 2.0 s and Sergels Torg 2.9 to 1.8 s at 20 Mbit/s,
  about half at 100 Mbit/s. `dist/` grows from 27 to 87 MB raw
  ([log](logs/2026-12-22-precompute-teleport-places.md)).
- **2026-12-22: the six named places ship their graded ground.** The release build bakes it on
  the Low, Coarse and Fine grids (`scripts/prefetch-world.mjs`, `providers/precomputedGround.ts`)
  and a load there reads one 18 kB file (Low) instead of 5-10 terrain tiles (317-752 kB) it then
  decodes, resamples and grades. Nacka, cold, 20 Mbit/s: ground 139 ms after the map data to
  5 ms. Ultra, corridors and everywhere else still load live, as does any place whose lattice or
  streets do not match ([log](logs/2026-12-22-precomputed-ground.md)).
