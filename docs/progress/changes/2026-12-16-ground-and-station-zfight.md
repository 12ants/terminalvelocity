# Landuse drawn over itself by level; no coplanar faces at kiosks and filling stations

Date: 2026-12-16

Landuse no longer flickers against landuse. Each polygon is drawn over the
larger ones it overlaps by a level of its own (`terrain/landuseLevels.ts`), and the pull
that keeps it there is in metres, under the roads' at every distance; in Nacka the
overlapping pairs under 5 depth units apart went from 366 to none. Places have no two
faces in one plane any more (floor slab, wall linings, roof, pump band, kick plate), and
the forecourt's stains, hoses and light pools lie along its slope
([log](../../logs/2026-12-16-ground-and-station-zfight.md)).
