# Water lies half a metre down, peaks are steep, no shores at sea

Date: 2026-12-23

Lakes and the sea lie 0.5 m below the ground, which is cut open over them and has a bank down
to a bed (`src/world/terrain/waterOpening.ts`, `waterBasin.ts`). The OSM peaks are steepest
just under their tops. Tile borders across open water no longer draw a shore or a step
(`waterLevels.ts`).
([log](../../logs/2026-12-23-lower-water-and-steep-peaks.md))
