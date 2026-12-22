# The start area's surfaces are planned at deploy

Date: 2026-12-22

The start area's surfaces are planned at deploy. `build:release` builds the
world the game would, on its real ground (sharp decodes the elevation tiles in Node), and
ships what the build planned: road surface tiles, sidewalks, kerb drops, door paving and
landuse levels (`roads/surfaceBake.ts`, 0.30 MB brotli). The first build takes what matches its own
inputs and plans the rest live, so the world is the same to the fingerprint
(`pnpm perf:build -- --shipped`). In Node a build goes from 2.1 to 1.4 s; in the browser,
where workers already plan the tiles, the main thread saves about 0.3 s of 2.6 s
([log](../../logs/2026-12-22-surfaces-planned-at-deploy.md)).
