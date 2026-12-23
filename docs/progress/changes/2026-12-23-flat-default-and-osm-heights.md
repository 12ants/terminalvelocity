# Flat by default; Hills can raise only OpenStreetMap's tagged peaks

Date: 2026-12-23

The world is flat unless Hills says otherwise, and a stored Real from before is moved to Flat
once. Hills has a new choice, OSM peaks, that raises only the `ele`-tagged peaks in the tiles
(`src/world/terrain/taggedHeights.ts`). The flat ground no longer shows through open water.
([log](../../logs/2026-12-23-flat-default-and-osm-heights.md))
