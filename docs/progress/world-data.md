# World data

Part of the [progress folder](README.md). 

- Real ground elevation (2026-11-07): every snapshot carries a grid resampled from
  Mapterhorn's terrain tiles (z13, or z12 with its buildings taken off where the world has no finer survey; Terrarium
  WebP, Lantmäteriet's 1m model over Sweden) onto
  8m lattice nodes in the local frame (`terrain/elevation.ts`, `providers/elevationSource.ts`),
  loaded beside the vector tiles and shipped for the teleport areas under
  `vendor/worldcache/elevation/`. The `TerrainIndex` adds it under the landuse relief, so
  physics, trees, props and buildings stand on the hills; the ground is a mesh on the grid
  itself (`terrain/groundMesh.ts`), opened over the water (`terrain/waterOpening.ts`); roads, pavements and landuse are cut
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
