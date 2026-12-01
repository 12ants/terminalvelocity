# Winnebago: a spawnable, driveable motorhome you can walk inside

Date: 2026-11-11. Status: built. Two things were built differently from this design, for
reasons in [`logs/2026-11-11-winnebago.md`](../../logs/2026-11-11-winnebago.md): the
player's mode is `'vehicle'` while in the cabin, not `'foot'`, and the cabin is shown cut
away under its own camera rig, not through the bus saloon's.

## Goal

`1973_Winnebago_Chieftain_opt.glb` from `12ants/models` becomes a vehicle in the Garage
menu. The player can spawn it, step in through its side door, walk its cabin, sit in the
driver's seat and drive it, with the model's own moving parts animated by what is
happening.

## Decisions taken with the user

- **Interior:** walk the cabin on foot while it is parked. Not while it is moving.
- **Asset:** vendored into this repo. `12ants/models` is not changed.
- **Animations:** the GLB's one clip is split by track and each part is scrubbed by game
  state, not played as a whole and not re-authored in code.

## The asset

187 KB, Draco meshes, WebP textures, `KHR_materials_specular`. The shared `gltfLoader()`
already has Draco. What the file holds:

- A Z-up Sketchfab export about 44 units long. The root `Sketchfab_model` carries a
  display tilt and an offset, and `Box002` is a ground slab; neither belongs in the game.
- Four road-wheel nodes: `Cylinder001` and `Cylinder005` (front, x = +15.7) and
  `Cylinder007` and `Cylinder011` (rear, x = -7.0). Wheel diameter is 5.1 units.
- One clip, "Take 001", 1.5 s, seven tracks:

| Node | Track | What it is |
| --- | --- | --- |
| `Cylinder001`, `Cylinder005` | rotation, 0 to 43 degrees about Z | front wheels steering |
| `SteeringWheel` | rotation | steering wheel turning |
| `Object003` | rotation, 0 to about 170 degrees about Z | side entry door |
| `Cylinder009`, `Object004` | rotation | two hinged interior doors |
| `Cylinder010` | translation, 3.7 units along Y | sliding interior door |

- No Sketchbook `userData` markers (seat, wheel, collision), which the sedan's GLB has.

## Behaviour

- **Spawn.** The Garage menu lists "Winnebago" after Airplane, with the sedan's control
  hint. It parks ahead of the player, further off than the sedan because it is 7.9 m long.
  It counts toward `MAX_GTA_VEHICLES` and is removed by "Remove all" like the others.
- **Step in.** On foot within reach of the side door, E opens the door and walks the
  player up into the cabin. The door closes behind them.
- **Walk the cabin.** On foot, at the bus saloon's indoor pace, held to the cabin floor.
  Each interior door opens when the player is near it and closes when they leave.
- **Sit and drive.** In the cabin within reach of the driver's seat, E sits the player
  down. Driving uses the sedan's controls. The steering wheel turns with the steering and
  the road wheels roll, steer and ride their suspension.
- **Stand up.** While driving, E stands the player up in the cabin beside the seat, only
  when the vehicle is slower than 0.5 m/s. Faster than that the hint reads `STOP FIRST`.
  With nobody driving, the vehicle sits on its parked brake, as every spawned car does.
- **Step out.** In the cabin within reach of the side door, E opens it and walks the
  player out to the ground beside it. If that spot is blocked, the hint reads
  `EXIT BLOCKED` and nothing happens.
- **Removed while occupied.** Removing the vehicle while the player is in the cabin or
  the seat puts them on foot at a clear spot beside it, as removal does for the sedan.

## Architecture

Everything lives in `src/game/vehicles/` and the runtime; `src/world/` is untouched.

### `winnebagoModel.ts` (new)

Loads the vendored GLB once per session and returns, for each spawn, a clone and the
`GtaVehicleMetadata` the existing vehicle code expects. It:

- drops the root tilt and offset, removes `Box002`, turns Z-up into the game's frame with
  the nose along the same axis as the sedan's, and scales to `WINNEBAGO_LENGTH = 7.9` m,
  origin on the centreline;
- reports the four wheel nodes as wheels (front steered), with positions in metres;
- supplies hull colliders as boxes declared in code (lower body, upper body);
- supplies one driver seat with an entrance beside it inside the cabin and no door,
  so the existing seat interaction runs its sit-down and stand-up without a door phase;
- returns the named animated nodes and the clip for `winnebagoClipParts.ts`.

`readGtaVehicleMetadata` is not changed; this module is the code-authored equivalent of
it for a GLB with no markers. `createGtaVehicle` takes the metadata as an argument where
today it reads it itself, so both sources go through one constructor.

### `gtaVehicleCatalog.ts`, `gtaVehicles.ts` (changed)

- New kind `winnebago`: label "Winnebago", `handling: 'car'`, mass 5000 kg.
- Its own gear set-up (wheel radius from the model, longer suspension travel) and its own
  drive tune: lower top speed and slower steering than the sedan, by parameters passed to
  the existing sedan step, not a second physics path.
- `GtaVehicle` gains an optional `camper` field holding the clip parts and the cabin
  state. `syncGtaVehicle` updates the parts when it is present.

### `winnebagoClipParts.ts` (new, pure)

Splits "Take 001" into parts and poses a part at a fraction from 0 to 1 by sampling its
tracks at that fraction of their own key range.

- `steering`: the `SteeringWheel` track. Fraction is |steer| over the maximum steer; a
  turn the other way applies the inverse of the sampled rotation relative to rest, since
  the clip only turns one way.
- `entryDoor`: `Object003`. Driven by a door spring like `stepDoor`, with a target of 0
  or 1.
- `interiorDoors`: `Cylinder009`, `Object004`, `Cylinder010`, each with its own eased
  opening.

The front road wheels do not use their clip tracks. They go through the existing
suspension pivots at the physics steering angle, so they stay on their springs and match
the vehicle's real steering. Roll comes from the raycast wheels as it does for the sedan.

### `winnebagoCabin.ts` (new, pure)

The cabin in the vehicle's body frame, in metres:

- the floor height, the walkable outline and the furniture rectangles cut out of it, and
  `resolveCabinPosition(x, z, radius)`, modelled on `resolveAgainstBusInterior`;
- the door stand point outside, the threshold point inside, and the spot beside the
  driver's seat;
- the trigger points and radius for each interior door;
- `cabinAction(local)`, which says what E does where the player stands: `exit`, `sit` or
  nothing.

### Runtime (`nackaRuntime.tsx`, changed)

- A `camperCabinRef` naming the vehicle whose cabin the player is in, with their position
  and heading in its frame. Mode stays `'foot'`, as it does inside the parked bus.
- On foot inside: movement is integrated in the vehicle's frame, resolved with
  `resolveCabinPosition`, and the person is placed from the body's pose every tick, so a
  camper parked on a slope or shoved by something carries the player with it. The
  person's physics body is out of the world while inside, as it is in the driver's seat.
- E outside near the door, and E inside, are routed through `cabinAction`. Stepping in
  and out are short scripted walks between the stand point and the threshold with the
  door target set, in the style of the existing vehicle interaction phases.
- Sitting and standing reuse `VehicleInteraction` with the code-authored seat.
- The camera uses the bus saloon's cabin look while the player is in the cabin.
- `VehicleSpawnMenu`, `ControlLegend` and `TouchControls` get the new kind's entries.

## Error handling

- GLB fails to load: the spawn returns false and logs, as the other kinds do.
- A named node missing from the GLB: `winnebagoModel` throws at load with the node's
  name, so a swapped asset fails loudly at spawn and not as a door that never moves.
- Boxman clips not loaded yet: the existing `CHARACTER LOADING` and
  `VEHICLE ANIMATIONS UNAVAILABLE` hints apply.

## Risks, checked first in the plan

- **Camera indoors.** If the bus's cabin look does not carry over cleanly, the roof
  hides the player. This is the first thing verified in the running game.
- **Floor outline.** The walkable area and cut-outs are measured from the mesh and need a
  visual pass in the game, with screenshots.
- **Handling.** A 5 t body on the sedan's step may need its forces scaled, not just its
  limits. Tuned by driving it.

## Testing

- Vitest: model normalisation (length, wheel positions, slab gone, named nodes found),
  clip part sampling at 0, 0.5 and 1 and mirrored steering, `resolveCabinPosition` and
  `cabinAction`, the catalogue entry, and `createGtaVehicle` with authored metadata.
- Playwright, one new spec: spawn, step in, walk forward, sit, drive, stop, stand, step
  out, read through the existing dev bridge.
- `pnpm check` and `pnpm test:lean` before it is called done.

## Out of scope

- Walking the cabin while the vehicle moves.
- Passenger seats, sitting on the furniture, or using anything in the cabin.
- Saving spawned vehicles, water, and the other open items in `docs/todo/vehicles.md`.
- The second model, `1974WinnebagoChieftainRV2.glb`.
