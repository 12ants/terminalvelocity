# Procedural generation

Part of the [progress folder](README.md). 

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
