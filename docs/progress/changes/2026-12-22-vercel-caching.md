# World data that updates after a deploy, and map tiles Vercel compresses

Date: 2026-12-22

Precomputed areas are written under content-hashed names and cached for good,
and the service worker drops cached areas and tiles their manifest has retired, so a
returning player no longer keeps the first start area they ever loaded. Vercel compresses
the map tiles, and stores the answer for an empty landmark tile
([log](../../logs/2026-12-22-vercel-caching.md)).
