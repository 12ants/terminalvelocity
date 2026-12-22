# The six named places ship their graded ground

Date: 2026-12-22

**The six named places ship their graded ground.** The release build bakes it on
the Low, Coarse and Fine grids (`scripts/prefetch-world.mjs`, `providers/precomputedGround.ts`)
and a load there reads one 18 kB file (Low) instead of 5-10 terrain tiles (317-752 kB) it then
decodes, resamples and grades. Nacka, cold, 20 Mbit/s: ground 139 ms after the map data to
5 ms. Ultra, corridors and everywhere else still load live, as does any place whose lattice or
streets do not match ([log](../../logs/2026-12-22-precomputed-ground.md)).
