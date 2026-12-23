# Fewer draw calls: landuse drawn together under the patterns, lamps and trees in 256 m cells

Date: 2026-12-13

Fewer draw calls: landuse polygons that share a pattern are drawn as one mesh a
tile under the surface patterns too (the town's lawn share per vertex), and lamps and
trees are in 256 m cells. A frame in the app at Nacka: 737 → 625 draw calls, 387 → 293
geometries, 70 → 71 programs ([log](../../logs/2026-12-13-fewer-draw-calls.md)).
