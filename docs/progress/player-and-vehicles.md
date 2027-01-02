# Player and vehicles

Part of the [progress folder](README.md). 

- **Old vehicles and bodies removed** (2026-12-28): the GTA sedan, the fourteen older library
  cars and motorhomes, and the eight bodies before the four main characters. The garage's library
  is the twelve 90s cars and the SL bus; entries below that name the others are history
  ([log](../logs/2026-12-28-old-vehicles-and-bodies-out.md)).

- **New vehicles, rigged Dude, and Bearman enemy** (2026-12-07): replaced the three removed
  traffic library vehicles with Muscle car, Peugeot 504 (stripping `KHR_materials_transmission`
  in `fixTrafficMaterial` so glass stays single-pass), and Volkswagen Golf II, and updated
  moved asset paths (`animals/horse.glb`, `vehicles/rv.glb`). Baked
  `src/assets/models/player/dude.glb` onto the boxman's 14-bone skeleton with all 34 clips
  (`rigged/dude.glb`) and added Dude to `characterCatalog.ts`. Added Bearman
  (`src/assets/models/npc/bearman.glb`) as a heavy bruiser enemy type mixed into normal
  spawns (30% share, cap 2 live, 150 HP, 24 dmg, walks from afar and sprints with axe raised
  inside 14 m), drawn with pooled `SkeletonUtils.clone` instances driven purely from the
  clock ([log](../logs/2026-12-07-vehicles-dude-bearman.md)).
- **Four main characters** (2026-12-26): Maja (the default), Elias, Signe and Amir, built by
  `scripts/build-main-characters.mjs`, chosen before a new game and seen by the others in a room
  ([log](../logs/2026-12-26-main-characters.md)).
- **The diver was the default body** (2026-12-05 to 2026-12-26). The ambient parked cars seat the walker
  under their roof (the seat was 0.42 m too high in a hatchback, measured) and draw their
  unlit, see-through and spec-gloss bodies as lit solid paint
  (`logs/2026-12-05-reveal-fade-balanced-default-diver.md`).
- **Vehicles run on gas** (2026-12-24, `game/vehicles/fuel.ts`): a tank per vehicle, burnt by
  the throttle, a gauge with a button (or G) that pours a carried can in, and an engine that
  stops when it is empty. A full car goes about ten minutes flat out; a parked one is found
  with 15 to 65 per cent. DRIVE hands out one of the street cars, a different one each time.
  Their wheels meet the ground as 0.8 m spheres and their hulls are clear of it, so they
  cross rough ground that used to beach them ([log](../logs/2026-12-24-gas-and-bigger-wheels.md)).
- Library models in `assets/models/vehicles` appear as ambient parked cars, sparsely streamed
  along the roads (2026-12-03); since 2026-12-24 only the twelve 90s cars do, in worn and
  patched-up liveries ([log](../logs/2026-12-24-saabs-ladas-and-rust.md)). The plain ones carry no Sketchbook markers, so
  `trafficVehicles.ts` synthesizes a box hull, a four-wheel layout and a driver's seat from
  each model's bounding box, normalized to metres; a `'traffic'` kind reuses the gta11
  rigid body, sedan transmission and seat interaction, so they are drivable like any other
  car. They live apart from the hand-spawned vehicles and stream in and out within 240 m of
  the player (target 7), seeded deterministically per 80 m cell so a street keeps the same
  cars, each stood only where its footprint is clear of buildings, lamps and other bodies;
  the two models that carry their own wheel nodes (DeLorean, Shenmue) spin and steer them.

- Imported sedan, helicopter and airplane now use authored driver entrances and timed
  entry/exit clips, visible seated drivers, swinging doors and safe exits that inherit
  vehicle momentum. The sedan has five automatic gears, spring steering and a rear-wheel
  handbrake.

- A road trip RV is in the garage (2026-12-28, in place of the 1973 Winnebago), built from
  nothing by `scripts/build-rv.mjs`. E at its side door steps the player in on foot, and
  the cabin is drawn cut away so the camera sees in. Inside:
  - a locker of 24 slots, shared by every RV and saved with the game
  - a stove and a workbench (`inventory/recipes.ts`): meals, ammunition, first aid, a crowbar
  - the CRT television, on while someone is aboard; E switches it
  - a ladder and a hatch to a roof deck that is walked like the cabin
  - the driver's seat; E at the wheel, at a stand, gets up again

- A small low-poly CRT television stands beside the newest sedan (2026-11-29), on its
  passenger side, playing a clip muted on repeat behind a scanline screen shader. One TV,
  moved to each sedan spawned (the vehicle menu), removed with it. A dynamic
  body a shot knocks about; the sedan and the walker pass over a set this small.

- The boxman (gta11's character) is the default on-foot body, animated from its own clips
  over this game's walk physics. Since 2026-10-29 (later the same day) A/D turn it and W/S
  walk it along its facing, so the chase camera behind it looks where it goes; a drag
  (mouse or the touch look pad) swings the view and, walking forward, turns the walker
  toward it (`lookControls.ts`). gta11's own camera-relative walk is retired. gta11's sedan, helicopter and airplane can be
  spawned (N, VEHICLES, touch SPAWN) as real bodies in the physics world, built from the
  collision and wheel metadata in their GLBs; the aircraft fly by `gtaFlight.ts`. The
  touch controls are gta11's layout.
- The boxman plays the rest of its 34 clips the way gta1111's Sketchbook states do
  (2026-10-31, `stepBoxmanAnimator`):
  - setting off (`start_forward`) and pulling up (`stop`)
  - turning on the spot (`rotate_left`/`rotate_right`)
  - landings: `drop_idle` standing; `drop_running` moving; `drop_running_roll` for a
    hard landing (under -8 m/s, about a 1.6 m drop)
  - walking backwards, as the stride played in reverse; the GLB has no back-walk loop

  Getting into the game's own car opens the door and sits down after the walk to it. Getting
  out stands up and shuts the door, or rolls clear (`drop_running_roll`) above 3 m/s
  (`vehicleMoves.ts`). The gta11 vehicles board through their own interaction instead
  (entry above); its clips play through the same animator.
- Six more bodies for the walker, chosen under Game menu › Player › Character and kept in
  user settings (2026-12-05): Diver, Hoodie, Old man, Leather jacket, Janitor, T-shirt,
  from `src/assets/models/player`. Each is baked onto the boxman's own fourteen-bone
  skeleton with all 34 of its clips (`scripts/rig-characters.mjs`, tuned per model in
  `scripts/lib/characterRigs.mjs`), so the boxman's loader and animator drive all of them
  unchanged. The swap is live, keeps the stride, and the old body stays on until the new
  one has loaded.
- Boats (2026-12-27): six kinds, half of them rowing boats, moored along the map's quays and jetties and at anchor, a
  function of the map as the parked cars are (`boatField.ts`), built in code
  (`boatModel.ts`) and driven through the same seats, camera and gas as the spawned
  vehicles. `boatMotion.ts` floats them and stops them at the shore.
  Where the map has a ship as a footprint on the water (`world/mappedShips.ts`), one of 50 to
  155 m is moored (`shipField.ts`), driven like the rest.
