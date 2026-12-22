# Three more dense-area build hotspots: tunnel ceilings, platform colliders, door paving

Date: 2026-12-13

Three more dense-area hotspots: a tunnel's ceiling loop now yields by
segment rather than by ceiling (a junction's few long ceilings never tripped the old
per-ceiling budget), `platformColliders`' caller yields between plans instead of
running every platform in range as one block, and door paving's per-slice wall budget
is smaller (a dense block's many small buildings used to add up before it tripped).
Sergels/Gamla Stan sample hits in each chain: tunnel geometry 78/103 → 32/48 (worst
30-59 ms → 21-26 ms), door paving worst 30-43 ms → 24-32 ms, worst build slice overall
47-100 ms → 37-65 ms ([log](../../logs/2026-12-13-dense-area-hotspots-2.md)).
