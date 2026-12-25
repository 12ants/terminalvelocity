# Interface

Boarding the car, the boxman's clips, shadow redraws and the HUD notice. Part of the
[backlog](README.md); anything finished moves to [`progress/`](../progress/README.md) and gets
a `logs/` entry.

- The walk to the game's own car's door (`approachPath.ts`) knows only the car's own box. A
  lamp post, a bollard or a parked second car in the way is walked into until the 3.5 s
  give-up puts the player in anyway. The walk to the horse's stirrup is the same walk.
- Two boarding systems: the game's own car's (`vehicleMoves.ts`, with the walk to the door and
  the bail-out roll) and the gta11 vehicles' (`gtaVehicleInteraction.ts`, from their GLB
  markers, with doors that swing and the driver seen in the seat). They grew up in
  parallel on 2026-10-31. The car could move onto the second once it has seat and
  entrance markers of its own, and the walk to the door and the roll could be offered to
  the gta11 vehicles.
- Bailing out of the game's own car at speed rolls the boxman clear, but the car stops dead
  where it was left: a car nobody drives is pinned to its model (`syncCarBodyFromGroup`).
  It should coast on and come to rest on its own.
- The boxman's passenger clips (`sitting`, `sitting_shift_*`, `close_door_sitting_*`) are
  unused: there is no passenger seat, and the bus rider stands.
- The shadow map is now redrawn on every frame something moves (`shadowCasterMotion.ts`),
  which is most frames of play. Under the PS2 look it is the smallest map, but the pass
  still draws every caster within about 100 m. Measure it on a weak machine with
  `?perfCapture=1`.
- The HUD notice's reasons are App's reading of its mode mirror, not the runtime's own: a new
  refusal reason in the runtime has to be taught to `refuse` in `App.tsx`.
- **The title screen has no camera of its own.** Since 2026-12-05 its backdrop is sheer once
  the world's ground is in, so the city shows behind the menu; the camera there is the
  player's at the start, pitched down at the meadow, so what shows is mostly patterned
  ground. A framed view (the skyline, the water) would make it worth seeing.
- The garage (`VehicleSpawnMenu.tsx`) tells a touch screen which keyboard keys drive each
  vehicle. It should name the touch buttons there.
