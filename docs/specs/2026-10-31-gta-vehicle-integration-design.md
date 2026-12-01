# gta1111 vehicle entry, exit and physics in Onana

Status: approved by the user’s “continue”; implemented on `feat/gta-vehicle-transitions`.

## Intent

The user requested a deeper gta1111 integration, specifically entry/exit animations and physics. Make the imported sedan, helicopter and airplane feel like occupied vehicles: the boxman opens a door, climbs into a real seat, remains seated while driving, and climbs or jumps out with the vehicle's momentum.

## Current behavior and available source

Onana already imports all four GLBs and runs the vehicles in its physics world. `gtaVehicleModel.ts` reads hulls, wheels and flight surfaces, but ignores seat and entrance metadata. `nackaRuntime.tsx` hides the person immediately when boarding and uses hard-coded offsets with zero vertical velocity when leaving. The sedan shares `applyCarControls` with Onana's original car.

The boxman GLB contains door-opening/closing, sit-down, stand-up, airplane-entry, driving and sitting clips. The car and helicopter contain seat-to-door and seat-to-entrance references. The airplane has one seat, two entrance references and no door. gta1111's corresponding implementations are `VehicleSeat.ts`, `VehicleDoor.ts`, the `characters/character_states/vehicles/` states, and `Car.ts`.

## Approaches

- Adapt the original behavior to Onana's runtime and cannon-es-backed physics world. This is the recommendation: retain one simulation and the existing world collision and player movement contracts. Source animation timing and handling behavior are portable; source masses and force magnitudes require conversion because Onana uses metres and kilogram-scale masses.
- Import the original Sketchbook character/vehicle runtime wholesale. This brings its state machine directly, but couples it to its World, InputManager, legacy Cannon implementation and renderer lifecycle. It would duplicate existing simulation responsibilities and endanger swimming, climbing, buses and terrain integration.

The user selected animations and physics over the earlier customization proposal. The adaptation approach and the specific scope below are the assistant's recommendations for approval.

## First integration scope

### Entry, occupancy and exit

- Apply to the three imported vehicle kinds. Preserve E and touch ENTER as the action and keep the original Onana car, horse and scheduled-bus interactions outside this change.
- Parse driver-seat transforms, linked entrances and optional doors from the real GLB metadata, converting consistently with the existing 1.7 vehicle scale. Inspect passenger references for validation, but passenger selection and seat switching are a follow-up.
- Select a reachable driver entrance using three-dimensional distance. Do not board an aircraft overhead or traverse the vehicle interior to reach an unrelated passenger entrance.
- Add an explicit transition controller: aligning at entrance, opening door, entering, closing door inside, driving, exiting and closing door outside. Doorless airplane entry skips door phases and uses its authored airplane clips; airplane exit uses the original jump-out behavior.
- Keep the character visible through transitions and in the driver seat in exterior views. Preserve cockpit visibility rules to avoid rendering the head in front of the camera.
- Anchor the transition and seated pose to the vehicle's full transform, including pitch and roll, with offsets calibrated against the real assets. Advance phases from actual animation durations with one-shot playback and crossfades. Normal walking animation must not overwrite vehicle clips.
- Suspend walking and vehicle controls during transitions; reject repeated enter/exit input. Make vehicle deletion, reset, teleport and teardown cancel or finish the transition safely without leaving input locked or references to removed objects.

### Physics

- Keep the current fixed simulation step, terrain collision integration and aircraft handling. Their existing lift, landing and parking tests remain regression requirements. Replacing aircraft attitude controls is outside this first integration.
- On exit, transfer vehicle point velocity (linear velocity plus angular velocity crossed with the seat/exit offset) to the walker. Preserve altitude on airborne exit and resume gravity. On supported ground, settle onto the correct surface; avoid an exit inside the hull or an adjacent obstacle. If the normal exit is obstructed, use a validated alternative or refuse a grounded exit with a clear hint.
- Add deterministic door motion inspired by gta1111: animation-driven open/close targets and limited, damped response to vehicle acceleration while open. Preserve each node's authored hinge transform. This is visual hinge dynamics, not a new collision body for each door.
- Give the imported sedan its own gta1111-derived handling: five forward gears with a short shift interruption, reverse, speed-sensitive steering with spring smoothing, and a rear-wheel handbrake. Use a dedicated module so the original Onana car retains its tuning. Preserve existing throttle/turn/boost inputs; calibrate the imported behavior to Onana's scale and existing minimum driving capabilities rather than copying incompatible force constants.
- Keep suspension stable at rest, traction and braking bounded, and abandoned vehicles dynamic with parking behavior. Wheel/steering visuals should follow the simulation. Water/sinking and vehicle persistence remain separate follow-ups.

## Structure and implementation constraints

- Extend metadata extraction in `src/game/vehicles/gtaVehicleModel.ts` with validated seat/entrance/door records. Missing optional doors are normal; missing required seat/entrance data disables animated boarding with an explicit hint.
- Put pure phase selection, timing, transforms and exit-velocity calculations in focused vehicle modules with tests. Keep the large runtime limited to ownership, input routing, frame ordering and callbacks.
- Extend the boxman animation API to expose actual clip duration and controlled one-shot playback. Use asset-authored timings; avoid timer-based assumptions that diverge from mixer playback.
- Keep simulation attachment calculations based on fixed-step poses, then present the character with the same interpolation as the vehicle. Never apply interpolation twice or use the displayed pose as the next simulation input.
- No dependency on a sibling checkout at runtime. gta1111 is source/reference; Onana remains independently buildable.

## Acceptance and validation

1. Sedan and helicopter entry visibly open the appropriate door, seat the player, close it and hand over controls. Exit visibly unseats the player and restores walking.
2. Airplane entry uses the correct left/right clip. Exit works without dereferencing a nonexistent door and becomes a fall when airborne.
3. The seated character follows a turning, pitched or rolling vehicle without sliding, disappearing in exterior view or flickering between walk and drive clips.
4. Repeated E, held movement, overlay use, vehicle removal and reset cannot duplicate transitions or strand player input.
5. Exiting a moving/rotating vehicle inherits its velocity; an airborne exit does not teleport to the ground. Ground exits respect collision and surface height.
6. Real-GLB tests validate seat references, transforms and animation availability. Deterministic tests cover phases, cancellation, door bounds, frame-rate independence, gearing, handbrake, suspension, and exit velocity.
7. Existing sedan driving/parking and aircraft takeoff/hover/landing tests continue to pass on the supported physics engines.
8. Run `pnpm test:all` and `pnpm build`, report actual counts, and inspect browser captures of each vehicle's entry/exit. Live world validation currently requires the pending `tiles.openfreemap.org` network permission; report that limitation if it remains unapplied rather than claiming those checks passed.

## Approval requested

Approve this bounded integration: animated driver entry/exit for all three imported vehicles, visible seated drivers, door dynamics, inherited exit momentum and gta1111-derived sedan handling. Full passenger/seat switching, wholesale aircraft physics replacement, water behavior and persistence are subsequent work.
