# Architecture suggestions

The codebase has clean layering (`world/` never depends on `game/`, `ui/` talks through the
runtime's imperative API, one provider normalized into `WorldData`). The debt is
concentration: two files hold most of the orchestration.

## P0 — Decompose `src/game/terminalVelocityRuntime.tsx` (7,295 lines)

**Evidence.** The frame loop mixes bus autopilot, on-foot movement, car physics, camera rig
selection, the inspector raycast, the render budget and the streaming state machine
(`src/game/terminalVelocityRuntime.tsx`, the `useFrame` body around lines 5600–6750). Pure pieces are
already extracted (`cameraRig.ts`, `nearbyPlaces.ts`, `blobControls.ts`, `freecamFlight.ts`,
`followCamera.ts`, `cameraBlend.ts`); what remains inline is the imperative orchestration.

**Suggestion.** Introduce a `src/game/frame/` directory of phase objects, each with a pure
`step(state, input, dt)` and a thin imperative wrapper, and have the runtime call them in
order. Start with the phases that are already pure but called inline (camera selection, bus
seat placement, streaming tick). The active-body/rig selection and bus-cockpit-seat
placement are the non-pure residue; give them a small explicit `RuntimeFrameState` object
instead of scattered `useRef`s.

**Effort.** L. **Risk.** High if done in one pass; do it per phase behind the existing
behaviour, with the e2e `@lean` gate as the guard. Write a spec/plan first (working
agreement).

## P0 — Decompose `src/world/threeWorld.ts` (6,003 lines)

**Evidence.** The file holds the `ThreeWorld` interface (line 1965), `createThreeWorld`
(line 2619), and dozens of exported geometry builders (roads, buildings, roofs, shoreline,
skyline). The builders are already separable; the file is the coordinator plus the builders.

**Suggestion.** Split into `world/build/` coordinators per layer (buildings, roads, terrain,
street detail), each owning its slice of the build generator, with `threeWorld.ts` reduced to
the interface and the top-level `replace`/`pump` orchestration. The exported helpers
(`buildRoadGeometry`, `buildBuildingGeometry`, `repavePaths`, …) move with their layer.

**Effort.** L. **Risk.** Medium; the build scheduler and per-snapshot caches are
correctness-sensitive. A spec/plan first, and keep the `perf:build` fingerprint as the
regression guard.

## P1 — Move the vehicle/traffic tuning out of the runtime

**Evidence.** `GTA_VEHICLE_LAYOUT` (line 725) and the `TRAFFIC_*` constants (lines 744–748)
sit in the runtime; the traffic logic itself is already in
`src/game/vehicles/trafficVehicles.ts`.

**Suggestion.** Move these into a `src/game/vehicles/vehicleConfig.ts` (or extend
`gtaVehicleCatalog.ts`) so the runtime imports numbers rather than defining them. This is a
small, safe step toward the larger decomposition above.

**Effort.** S. **Risk.** Low.

## P1 — Give mode transitions an explicit state object

**Evidence.** Mode changes are spread across `control.mode`, `activeVehicleRef`,
`vehicleInteractionRef`, `openingSeatRef`, and the `setMode` path.

**Suggestion.** A single `RuntimeMode` discriminated union with a reducer would make the
legal transitions testable in isolation (the same shape the repo already uses for the story
engine). This is a prerequisite for safely decomposing the frame loop.

**Effort.** M. **Risk.** Medium (touches every mode change); land behind tests.

## P2 — Keep the good boundaries

The `world/` independence rule, the single provider normalization, and the imperative
runtime API are working well and worth preserving through any refactor. Do not move
styling rules (facades, roofs, roads, signals) out of `world/`, and keep `ui/` off the
scene graph.