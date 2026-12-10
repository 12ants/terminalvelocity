# Default-on vehicle headlights, pooled vehicle spotlight rig, brake lights, and rear-axle handbrake

Date: 2026-12-09
Branch: `feat/vehicle-lights-handbrake` (open)
Worktree: none (in place)

## Scope

1. Enable headlights on by default day and night across all active vehicles: road vehicles (`Car`, `Bus` and its SL bus shell, `Sedan`, `Winnebago`, and all 15 library/traffic models), aircraft (`Helicopter`, `Airplane`), and `Trains`.
2. Keep ambient roadside parked cars dark until entered, turning their headlights on automatically when first boarded, and allow drivers/pilots to toggle their active vehicle's headlights off and on via `L`, the HUD control legend chip, and a mobile touch button.
3. Make the `Space` key and the touch brake button engage a rear-axle handbrake on road vehicles, and implement rear brake lights across road vehicles.

## Pooled dynamic spotlights and per-vehicle lamp fixtures

- Three.js forward rendering and `src/world/render/shaderLighting.ts` bake `NUM_SPOT_LIGHTS` into every lit material and custom road/facade/skyline program. Adding or removing a `THREE.SpotLight` when a GTA vehicle, traffic car, or train spawns or despawns would recompile every shader program in the scene.
- Added `src/game/vehicles/vehicleLightRig.ts`:
  - `attachGtaVehicleLights` measures each normalized vehicle's visible bodywork bounds (skipping hidden collision/navmesh subtrees, rotors, and detached wheel nodes, falling back to collider AABBs for meshless test skeletons) and attaches shared-geometry emissive lamp meshes: twin warm-white headlight lenses, red tail/brake lenses, and white reverse lenses on road vehicles; twin nose/wing-root landing lights plus port (red) and starboard (green) navigation lamps on aircraft.
  - `createVehicleLightRig` pre-allocates `VEHICLE_LIGHT_RIG_PAIRS = 3` shadowless `SpotLight` pairs (`6` lights) attached to the scene once before shader warm-up. Each frame `selectVehicleLightSources` assigns the first pair at weight `1` to the player's driven/piloted vehicle and the remaining pairs to the nearest active lit vehicles or approaching train heads (`car === 0`) within `110 m`, with a smooth cubic hand-off fade.
- Updated `src/game/vehicles/carModel.ts` and `src/game/vehicles/busModel.ts` to drop their dusk-only cutoffs (`0.3` and `0.35`) and run dipped beams and marker/tail lamps from a daytime floor (`0.55` beam, `0.75` lens, `0.7` tail) up to full intensity at night, while adding `setBusBraking` and cloning `headlght` and `rearlght` materials on the attached `bus_sl_red.glb` shell so the red SL exterior displays glowing headlights and rear brake lights without mutating shared template materials.
- Updated `src/game/vehicles/trainModel.ts` to render instanced front white headlights on lead cars (`car === 0`) and instanced red tail lamps on rear cars (`car === cars - 1`), and wired remote multiplayer vehicle loads in `src/game/multiplayer/remoteAvatars.ts` to attach emissive lamp fixtures.

## Rear-axle handbrake physics and brake lamps

- Previously in `src/physics/vehicle.ts`, lateral tyre grip consumed up to 100% of `gripImpulse` before longitudinal braking was evaluated, so engaging `handbrake` in a turn left the rear axle with full lateral tracking and zero longitudinal lock. Updated locked handbraked wheels (`handbrake && spec.handbraked !== false`) to freeze wheel spin (`wheel.roll`) and, above creep speed (`slipSpeed2D > 0.5 m/s`), bound lateral friction by the isotropic sliding component (`0.85 * gripImpulse * |v_lat| / |v_slip|`) with Euclidean remaining longitudinal budget, so pulling the handbrake mid-corner breaks rear lateral traction into a handbrake turn while preserving full static hold at rest on hills.
- Connected the procedural `Car`'s rear axle to the handbrake (`handbraked: !front`) in `src/game/vehicles/carPhysics.ts`, mapped `Space` (`jump || vertical > 0`) alongside touch `brake` to `carHandbrake` in `src/game/terminalVelocityRuntime.tsx`, and applied 4-wheel service `BRAKE_FORCE` on opposing throttle and `setHandbrake` on `Space` / touch `HANDBRAKE`, matching `gtaSedanPhysics.ts`.
- Updated `isCarBraking` in `src/game/vehicles/carModel.ts` (shared with `gtaVehicles.ts`) so brake lamps light at `BRAKE_EMISSIVE = 2.2` whenever a seated driver holds the handbrake (moving or stationary) or opposes rolling motion with throttle, regardless of time of day or whether headlights are toggled off. Unoccupied parked vehicles hold their parking brake without lighting brake lamps, and wrecked vehicles extinguish all lamps permanently.

## Controls and HUD

- Added `toggleHeadlights()` and `onHeadlights` to `TerminalVelocityRuntime`, bound `L` in `src/App.tsx`, added `<Key keys="SPACE" label="HANDBRAKE" />` and `<Key keys="L" label="LIGHTS · ON/OFF" />` to `src/ui/components/ControlLegend.tsx`, updated road vehicles in `src/ui/components/TouchControls.tsx` to `Handbrake` (`HAND` / `BRAKE`) plus a `LIGHTS` toggle button, and updated control descriptions in `src/ui/components/VehicleSpawnMenu.tsx`.

## Trade-offs and things left undone

- Static instanced car-park box props (`world:parked-cars` in `src/world/props/osmProps.ts`) are non-drivable scenery props and remain unlit, matching ambient roadside parked cars before a player enters them.
- Aircraft carry landing lights and port/starboard navigation lamps but no brake lamps.

## Verification

```
pnpm lint                              # clean
pnpm typecheck                         # clean
pnpm test (--shard=1/2 + --shard=2/2)  # 322 files, 3752 passed, 3 skipped
pnpm build                             # ok (2.99s)
playwright test --grep @lean           # 8 spec files, 10 passed
```
