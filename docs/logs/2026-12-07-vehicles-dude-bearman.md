# New drivable vehicles, rigged Dude character, and Bearman enemy type

Date: 2026-12-07
Branch: `feat/new-vehicles-dude-bearman` (merged to `main`)
Worktree: none (in place)

## Scope

1. Make the new vehicle GLB models from commit `b95571f` drivable (`car_muscle.glb`, `car_peugeot_504.glb`, `car_volkswagen_golf2.glb`), remove the three deleted ones from the catalog, and fix moved asset paths (`animals/horse.glb`, `vehicles/winnebago.glb`).
2. Rig `src/assets/models/player/dude.glb` onto the boxman skeleton and make it playable in the character menu.
3. Add `src/assets/models/npc/bearman.glb` as a new enemy type (heavy bruiser mixed into normal enemy spawns).

## 1. New drivable vehicles and moved model paths

- Replaced `car_peugeot_106_1996.glb`, `car_volkswagen_sharan_2000.glb`, and `bus_sl_2.glb` in `TRAFFIC_MODELS` (`src/game/vehicles/trafficVehicles.ts`) with `car_volkswagen_golf2.glb` ("Volkswagen Golf II", 4.0 m), `car_peugeot_504.glb` ("Peugeot 504", 4.5 m), and `car_muscle.glb` ("Muscle car", 4.7 m), keeping `bus_sl_red.glb` ("SL bus", 11.0 m).
- Geometry inspection confirmed all three new models and the updated `bus_sl_red.glb` already face `+z`, so `prepareTrafficScene` needed no facing flip.
- `car_peugeot_504.glb`'s window material uses `KHR_materials_transmission` (`transmission: 0.81`). In three.js, any visible `MeshPhysicalMaterial` with `transmission > 0` triggers a second full-scene render pass every frame; `fixTrafficMaterial` now zeros `transmission` and keeps plain alpha-blended transparency (`opacity <= 0.35`, `depthWrite: false`), matching `instanceMeshes.ts`'s rule.
- Fixed moved asset paths from `b95571f` in `src/game/vehicles/horseModel.ts` (`animals/horse.glb`), `src/game/vehicles/gtaVehicleModel.ts` (`vehicles/winnebago.glb`), and `tests/game/vehicles/winnebagoAsset.ts`.

## 2. Rigged and playable Dude

- `src/assets/models/player/dude.glb` is an unrigged low-poly A-posed mesh (plus separate sunglasses) already facing `+z`. Added a `dude` rig definition in `scripts/lib/characterRigs.mjs` with joint landmarks measured from normalized 1.75 m vertex slices.
- Initial bake with `armRadius: 0.095` left 28 vertices on the back edge of the blocky hands (`z ~ -0.11`) uncaptured by the arm capsule and weighted to torso/legs. Widening `armRadius` to `0.14` with `armInner: 0.85` brought stray arm and torso vertices to 0 with symmetrical L/R arm weights (`62` upper, `236` lower per side).
- Baked `src/assets/models/player/rigged/dude.glb` (290 KB, meshopt + WebP, 14 boxman bones, all 34 clips) via `scripts/rig-characters.mjs` and added `'dude'` (`label: 'Dude'`) to `src/game/player/characterCatalog.ts` (keeping `'diver'` as `DEFAULT_CHARACTER`).

## 3. Bearman enemy type

- `src/assets/models/npc/bearman.glb` ships with a 39-bone rig and 7 in-place animation clips (`Idle01/02`, `WalkAxeDown/Up`, `SprintAxeDown/Up`, `T-Pose`) already facing `+z` with feet on `y = 0`.
- Added `EnemyKind = 'box' | 'bearman'`, `ENEMY_SPECS`, `Enemy.kind`, `Enemy.maxHp`, `Enemy.moveState`, and `pickSpawnKind` in `src/game/combat/enemies.ts` (keeping `ENEMY` backward-compatible). Bearman is tuned as a heavy bruiser: 2.2 m tall, 0.55 m radius, 150 HP, 24 contact damage every 1.15 s, 0.4x knockback resistance, stalking at 2.6 m/s (`walk`) beyond 14 m and raising its axe to charge at 4.2 m/s (`sprint`) within 14 m. Normal spawns mix Bearman at 30% chance up to 2 alive at once.
- Updated `src/game/combat/combatSystem.ts` to use per-kind collider radius, hit sphere centre/radius, roof clearance, and run-over probes. Moved `runOver(now)` ahead of `stepEnemies(...)` in `tick`: previously, `resolveCharacterMovement` (with `movingSolids = CATEGORY_CAR`) pushed an enemy clear of a fast car's bumper before `runOver` tested for overlap, making run-over hits on Bearman miss instead of killing it.
- Updated `src/game/combat/combatModels.ts` to lazy-load `bearman.glb` on first Bearman enemy, convert its `KHR_materials_unlit` `MeshBasicMaterial`s to lit `MeshStandardMaterial` with a subtle warm emissive lift (`0x241914`) for night readability and per-slot cloned materials for hit flash, pool clones via `SkeletonUtils.clone`, and drive animations purely from the monotonic clock `now` (`Idle01`, `WalkAxeDown`, `SprintAxeUp`, plus topple/shrink on death).
- Exposed `kind` on `combatDebugBridge`'s `enemyList` and optional `kind` parameter on `spawnAhead(distance, kind?)`.

## Trade-offs and things left undone

- Bearman shares the existing `ENEMY.dyingSeconds` (0.7 s) topple-and-shrink exit rather than a dedicated death clip (`bearman.glb` ships no death or swing clip; `SprintAxeUp` / `WalkAxeDown` cover the chase).
- Visual verification confirmed Dude, Bearman, Muscle car, and Peugeot 504 in headless Chromium; Volkswagen Golf II was verified via the full drive-and-brake physics test in `tests/game/vehicles/trafficVehicles.test.ts` and geometry inspection.

## Verification

```
NODE_OPTIONS=--max-old-space-size=4096 pnpm run lint   # clean (0 errors, 0 warnings; default 2 GB heap OOMs on 8043-line terminalVelocityRuntime.tsx)
pnpm typecheck                                         # clean
pnpm test                                              # 315 files, 3699 passed, 3 skipped (3702)
pnpm build                                             # ok (3.76 s; bundles all new GLBs)
pnpm exec playwright test --grep @lean                 # 8/10 passed (app-smoke, combat, load-path, performance-capture, places, traffic, tunnels[1,3]); 2 unrelated street-layer build timeouts on low-end CPU software WebGL (street-follow, tunnels[2])
```

## Follow-ups

- None for this slice.
