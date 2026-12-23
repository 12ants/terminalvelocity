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
- World generation settings (`world/worldGeneration.ts`, Settings > World, 2026-11-06):
  how many buildings stand (none to all, smallest first), their height, which roads are
  laid (main, all but paths, all), road width, tree density, and the street furniture
  switch. Applied to each map snapshot before anything is built from it, so colliders,
  props and street names agree with what is drawn; stable per feature id; the snapshot
  passes through untouched at the defaults. See
  `docs/logs/2026-11-06-physics-world-options-colliders.md`.
