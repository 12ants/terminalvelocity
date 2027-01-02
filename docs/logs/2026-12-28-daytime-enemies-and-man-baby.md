# Daytime enemies and the Pathetic, Huge Man Baby boss

Date: 2026-12-28
Branch: `feat/daytime-enemies-and-man-baby` (open)
Worktree: none (in place)

## Scope

Implement the three developed enemy profiles in `src/game/combat/`:
1. **Office Rat (`office_rat`)**: human office worker in daytime `commercial`/`retail` haunts with a proximity Boredom Aura (stamina drain, speed slow, health drain at zero stamina, staggered on hit).
2. **Power Walker (`power_walker`)**: daytime `park`/`residential` Nordic walker marching in straight lines, charging into its lane, and delivering a strong double-pole horizontal shove.
3. **Pathetic, Huge Man Baby (`man_baby`)**: rare 4.8 m car-proof street boss (`maxAlive: 1`, 180 s respawn cooldown) with Phase 1 bollard slams and telegraphed ground-shockwave stomps (avoidable by jumping) and Phase 2 meltdown wails + all-fours crawl-charges that stun on wall slam.

## Implementation

- `src/game/combat/enemies.ts`: extended `EnemyKind` and `ENEMY_SPECS` (including `boss: true` and `bossCooldown: 180`), added `EnemyStepEffects` (`staminaDrain`, `boredomSlow`, `auraDamage`, `stompDamage`, `shoveX`, `shoveZ`, `stompAt`, sound flags), `nextBossAt` on `EnemyDirector`, `nextSpecialAt` on `Enemy`, and `endDay(director)` so commuters head home at dusk while the Man Baby stays out.
- `src/game/combat/dayMinds.ts`: pure tick state machines (`thinkByDay`, `afterHittingDay`, `afterHurtDay`, `onBlockedDay`) for all three enemies.
- `src/game/combat/haunts.ts`: added `DayHaunt` (`commercial`, `park`, `residential`), `DAY_MOST`, `dayHauntOf`, `Haunts.dayAt`, `pickDayKind` (honouring `nextBossAt`), and `isBatchedEnemyKind`.
- `src/game/combat/dayShapes.ts` and `src/game/combat/nightModels.ts`: built procedural jointed `AnimalShape` lofted figures (5-6 radial sides + `flatShading: true`) for all three kinds, rendered inside `nightModels.ts`'s single shared dynamic mesh for zero extra draw calls.
- `src/game/combat/combatSystem.ts`, `src/game/audio/combatSounds.ts`, and `src/game/terminalVelocityRuntime.tsx`: wired daytime haunt spawning, boss car-run-over immunity, stamina/grounded inputs, stamina drain and shove impulse application, and four new Web Audio synth recipes (`mumble`, `clack`, `stomp`, `wail`).
- `tests/game/combat/dayEnemies.test.ts`: unit tests covering boredom aura drain and stagger, power-walker lane charge and shove, Man Baby stomp ground/air check, Phase 2 wail/crawl/wall-stun, boss cooldown, daytime haunts, and batched shape rendering.

## Verification

```
pnpm check                             # lint clean, typecheck clean, 486 test files, 5337 passed, 3 skipped
pnpm exec playwright test --grep @lean # 13 passed (6.6m)
```
