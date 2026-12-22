# Landuse no longer drawn twice along the tile seams

Date: 2026-12-18

Landuse no longer flickers along the tile seams. Every landuse polygon
crossing a seam came twice, one copy a tile, lying flush over each other for the ~20 m of
the tile buffer, and the sampled overlap test missed most of them, so they shared a level
of the landuse order and fought for the whole strip (at a grazing view in Nacka, most of
the ground beside one seam). Copies of one feature are now joined into one polygon, and a
copy only one tile carries (the tiles merge landuse under ids of their own) is cut to its
tile, as water is (`joinLandusePiecesJob` in `maplibreNormalize.ts`). The overlap test
steps its samples 5 cm in rather than 50, which finds the 10-25 cm slivers two
neighbours' borders overlap in. Overlap left within 5 depth units: Nacka 8277 m² to
17 m², Djurgården 66 739 to 38, Sergels Torg 99 249 to 42
([log](../../logs/2026-12-18-landuse-tile-seams.md)).
