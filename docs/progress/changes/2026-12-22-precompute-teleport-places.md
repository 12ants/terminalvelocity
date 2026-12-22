# Map data precomputed for every map preset, not only the start

Date: 2026-12-22

**Every map preset's map data is precomputed at deploy, not only Nacka's.**
`build:release` writes six areas; each is downloaded only when its place is asked for. A
teleport's data stage: Gamla Stan 3.3 to 2.0 s and Sergels Torg 2.9 to 1.8 s at 20 Mbit/s,
about half at 100 Mbit/s. `dist/` grows from 27 to 87 MB raw
([log](../../logs/2026-12-22-precompute-teleport-places.md)).
