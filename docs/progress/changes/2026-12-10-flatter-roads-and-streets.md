# Flatten roads and streets further in elevation grading

Date: 2026-12-10

Stronger road and street flattening in `terrain/roadGrading.ts`: wider
longitudinal smoothing windows per tier (120 / 64 / 32 m minimums), 3-pass B-spline
profile smoothing, a wider flat apron (`FLAT_CELLS` 0.75 -> 1.1, `BLEND_CELLS` 1.25 ->
1.6, `FLAT_MAX_SHIFT` 8 -> 12 m), sharper nearest-street ownership (`NEAREST_POWER`
4 -> 6), and 3 passes per tier so streets lie flatter both across their width and along
their length ([log](../../logs/2026-12-10-flatter-roads-and-streets.md)).
