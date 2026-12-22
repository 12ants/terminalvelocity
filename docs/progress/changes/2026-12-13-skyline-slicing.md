# Slice the skyline's own geometry build, not just its records

Date: 2026-12-13

The skyline's own geometry build (walls, roofs) is sliced building by
building for a stale cell being rebuilt, not just its facade records; a cell with no
mesh at all yet still finishes in one call, so a collider is never left with nothing
visual over it. Sergels Torg's worst skyline-pump time: 22.6-57.8 ms → 8.5-17.3 ms
([log](../../logs/2026-12-13-skyline-slicing.md)).
