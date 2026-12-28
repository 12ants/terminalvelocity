# Daytime enemies and the Pathetic, Huge Man Baby boss

Date: 2026-12-28

Added three procedural enemies in `src/game/combat/` drawn in the shared `nightModels.ts` batched mesh (`flatShading: true`, zero extra draw calls): the human `office_rat` (daytime `commercial`/`retail` haunts, proximity Boredom Aura draining stamina into health, staggered on hit), the `power_walker` (daytime `park`/`residential`, brisk straight-line patrol and double-pole shove), and the rare 4.8 m car-proof `man_baby` street boss (180 s respawn cooldown, telegraphed ground-shockwave stomps avoidable by jumping, Phase 2 meltdown wail and wall-stunnable crawl-charge), plus four new Web Audio synth sounds (`mumble`, `clack`, `stomp`, `wail`). See [log](../../logs/2026-12-28-daytime-enemies-and-man-baby.md).
