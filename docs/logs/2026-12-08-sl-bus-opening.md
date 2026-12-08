# Red SL bus for opening ride and front-cab driving seat

Date: 2026-12-08
Branch: `feat/sl-bus-opening` (merged to `main`)
Worktree: none (in place)

## Scope

1. Make the red SL bus (`bus_sl_red.glb`) the bus the player starts on in New Game mode, keeping the wake-up, aisle walk, stop bell, and alighting flow.
2. Make the drivable SL bus function better by putting the player in the front driving seat instead of the middle of the bus.

## Drivable SL bus seat and glazing

`prepareTrafficScene` in `src/game/vehicles/trafficVehicles.ts` previously placed every traffic vehicle's driver seat and entrance at `_center.z + length * 0.02` and `width * 0.16`. For an 11 m bus, `0.02` put the driver in the middle of the saloon.

- Added optional `seatForward` and `seatSide` to `TrafficModel` and `TrafficSceneOptions` (with `prepareTrafficModel` passing them from the model entry). Set `bus_sl_red.glb` to `seatForward: 0.37` (~4.07 m ahead of centre, in the front cab behind the windshield) and `seatSide: 0.24` (left-hand drive cab).
- Updated `fixTrafficMaterial` to cap dark-tinted semi-transparent glazing (`opacity > 0.35 && opacity < 0.99`, such as `bus_sl_red.glb`'s `0.77`-alpha `glass`) to `0.35` with `depthWrite: false` so the seated driver is visible from outside and the cab view stays clear.

## Opening ride SL bus shell

`busModel.ts` builds the walkable saloon, interior signs (`interiorSign`, `proximitySign`, `display`), driver cab, and lights aligned to `BUS_DIMENSIONS`, which `openingSeat.ts`, `alightPath.ts`, `busExit.ts`, and `cameraRig.ts` all depend on.

- Added `attachSlBusShell(model, slScene)` in `src/game/vehicles/busModel.ts` and kicked off `instantiateTrafficScene` for `bus_sl_red.glb` inside `createBusModel()`.
- When the GLB resolves, `attachSlBusShell` scales it to `BUS_DIMENSIONS.length`, rests it at `y = 0`, hides the GLB's static `interior` mesh so it does not overlap the walkable saloon, makes `glass` double-sided at `<= 0.35` opacity, and hides the procedural exterior shell meshes while keeping the walkable saloon, signs, cab, and lights visible.
- `BusModel.dispose()` detaches the shared SL shell before `disposeBus` runs so `trafficVehicles`'s template cache is not disposed.

## Trade-offs and things left undone

- `bus_sl_red.glb` has a single combined wheel mesh and body-integrated doors, so the opening SL bus keeps the alighting walk-off path without animated swinging door leaves or spinning GLB wheels.
- `pnpm exec playwright test --grep @lean` was started and cancelled after 1h+ without completing; e2e was not verified in this session.

## Verification

```
NODE_OPTIONS=--max-old-space-size=4096 pnpm check  # eslint clean, tsc clean; vitest 315/316 files (3707/3711 passed, 3 skipped; 1 timing-sensitive assertion in tests/App.test.tsx)
pnpm test tests/App.test.tsx                       # 1/1 file, 134 passed, 1 skipped
```
