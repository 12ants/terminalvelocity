# World richness

Part of the [progress folder](README.md). 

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

- **Knocked-over lights go dark**: knocking over a street lamp, lit "no" ad board, or traffic/pedestrian signal extinguishes every light channel (emissive lens/panel, halo, real `lampLightRig` spots, `lightShadows` decals, and `lampLightMap` baked pools via incremental subtraction that preserves coverage radius) and persists across street-layer rebuilds by stable prop ID (`propKnockedOver`, which also takes the dark patch from under any prop knocked over). "No" ad boards now register colliders and break into base and screen pieces (`noSigns.ts`, `registerWorldProps.ts`, `lampLightMap.ts`).
- **Traffic lights at zebra crossings** (since 2026-12-24 on the islands alone, see [roads](rendering-roads.md)): mid-block zebra crossings on multi-lane and arterial roads now receive paired 3-aspect vehicle heads, kerbed 2-aspect red/green pedestrian heads, and painted stop lines (`trafficLights.ts`, `roadMarkings.ts`) running a deterministic 34 s clock cycle synchronized with `busCorridor.ts` so buses obey red crossing lights.
- **Higher-resolution nested terrain elevation**: `WorldElevation` adds a conformal nested inner patch (`elevation.ts`, `groundMesh.ts`, `latticeDrape.ts`, `terrainGeometry.ts`) stitched edge-for-edge to the outer grid with zero T-junctions. `elevationSource.ts` fetches z14/z15 Mapterhorn tiles with session-cached parent-tile fallback to z13, and to z12 where a country has no survey of its own, and consults `/worldcache/elevation/manifest.json` before probing local tiles. `Ground detail` offers Coarse (8/16 m, z13 offline default), Fine (4/8 m, z14), and Ultra (2/8 m, z15).
- **Longer roads, bridges, and train tracks**: `structureReach.ts` closes connected bridge chains (plus ground abutments, up to `BRIDGE_CHAIN_EXTENSION_METERS` 600 m past draw reach) and connected railway corridors (up to `RAIL_CHAIN_REACH_METERS` 2,200 m) with a wider profiling pad and stable bridge-chain datums (`roadDatum.ts`). Trams render full-length rails in the surface pass, bedded lines extend steel rails past sleepers (`railReach`), and `trainNetwork.ts` chains tracks across the loaded snapshot without clipping runs at `buildingDistance`.
- **Reachable building and place doors**: doorsteps now build on every quality tier (including Performance), add parallel-to-facade dog-leg flights for steep drops or tight kerbs (`doorstep.ts`), cut plinth skirts down to downhill door thresholds (`plinths.ts`), avoid shadowed high treads in `doorstepSurfaceAt` and elevated road decks in `walkableIndex.ts`, reserve doorway/stoop zones in `PavementOccupancy`, and add exterior concrete steps and walkable treads to enterable `WorldPlace` buildings on sloped ground (`placeMesh.ts`, `placeLayer.ts`).
- **Matched building LODs across the dither crossfade**: `Simple` and `Matched` skylines now share `solveBaseFacadeGrid` (`facadeRecords.ts`, `buildingSkyline.ts`) so window rows, bays, lit-window tint, doors, ground slopes, plinths, cornices, and shopfronts align across the 24 m fade band. Near-edge cells upgrade once full facade context exists, `nearLodRadius` clamps on `MAX_VISIBLE_BUILDINGS` truncation, `lodFade.ts` phase-shifts its Bayer matrix against the retro pass and supports instanced attachments (`withLodFade`), `buildingFacade.ts` subtracts `WALL_OUTWARD_STANDOFF` and fades fine ornament smoothly inside the fade band, and flat/pitched skyline roofs close wall-top slits and gable undersides.
