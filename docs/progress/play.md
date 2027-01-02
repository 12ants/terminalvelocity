# Play

Part of the [progress folder](README.md). 

- Every session starts at midnight with the time-of-day cycle running (both 2026-10-25);
  the cycle switch is remembered, the hour is not. The cycle starts when the world first
  appears, not at mount, so the loading curtain does not spend the night. The clock runs
  at half pace through night, dawn and dusk and 1.25x in full day (`timeOfDayPace`,
  2026-11-01): about 178 s of night, 157 s of twilight and 54 s of day, a 6.5 minute
  cycle where an even pace gave 89, 85 and 66 s in four minutes.
- Teleport, a random place, the car and a new bus ride work from the moment the player is
  at the kerb; a ride planned while the last bus is still pulling away retires it. A
  refused request says why (GET OFF THE BUS FIRST, NO OPEN PLACE IN REACH) in a short
  notice. See `docs/logs/2026-10-25-play-through-bug-sweep.md`.
- The phone is found, not owned: it lies glowing on Sergels torg (`phonePickup.ts`), and
  until the player walks over it there is no PHONE button, T and F do nothing, and no SMS
  toast shows, though messages still collect in its inbox. Finding it sets the saved story
  flag `phone:found`. The Sergels Torg teleport now lands beside it instead of in the
  fountain.
- An ENTER (or MOUNT) button floats over a car or horse in reach, placed by the runtime
  every frame, and does what E does.
- The forest rave invite is switched off for now (`FOREST_RAVE_ENABLED`); the bonfire camp
  still stands.
- The game opens on a bus ride across Djurgården to Rosendal, in the world the title loaded, routed behind the title
  from live road data (`OPENING_RIDE` in `config.ts`), watched on the cinematic camera
  until the first press. Press **B** to get off anywhere along it.
- Walk up the aisle to the driver and **E · TALK TO DRIVER** opens a conversation: "hey
  kid, / this is the last bus. / this is a sketchy neighborhood. / are you sure you want
  to get off here?" Yes or no, he says "ok", and on yes the bus pulls in and sets you
  down; on no you ride on. Keyboard (Y/N, 1/2, arrows, Enter), mouse and a TALK touch
  button. The rider stands still while talking, and the conversation closes if the bus
  stops driving. The front wheel housings and the cab are rider colliders. The talk, the
  answer and getting off the bus are story flags; `opening:left-bus` was required by the
  bonfire's first beat and set by nothing until now. See
  `docs/logs/2026-10-24-talk-to-the-driver.md`.
- Crouch (**X**, or BALL on touch) curls the pill or blob into a low-poly ball that rolls
  at 7.2 m/s (10.5 boosted), spins by the distance it covers, and climbs any wall it is
  pushed into at 3 m/s on stamina: 100 to start, 25/s drained climbing, 20/s back after a
  1 s rest, and a climb needs 25 to begin. Glowing crystals, in one 48 m square of
  250 since 2026-12-24 (about two to a square kilometre; hashed, deterministic, on roofs inside footprints, never in water), each add 25 to the
  maximum (cap 250) and refill it. The maximum and the collected crystals are saved across
  a reload, scoped to the origin the item ids are measured from (`staminaSave.ts`,
  `terminalvelocity.stamina.v1`, throttled, flushed on pagehide). The pill's and blob's jump-climb is
  held at the face of a marked surface and paid for in the same stamina
  (`walkerClimb.ts`). The meter shows in zen mode. Flat roofs now hold a standing pill or
  blob (`resolveCharacterSupport`). See `docs/logs/2026-10-24-ball-and-stamina.md` and
  `docs/logs/2026-10-24-open-issues-alight-climb-save.md`.
- The bus road graph joins the two copies of a road that a tile seam cuts in two
  (`joinSeamCopies` in `busRouting.ts`), which reconnects Skuru, Ektorp, Björknäs and
  Orminge to the network. See `docs/logs/2026-10-24-tile-seam-routing.md`.
- Three player modes: driving the car, riding the bus, and on foot. Boarding, alighting
  and the automatic seat-to-curb walk are a small state machine (`busLifecycle.ts`).
- The walk off the bus is routed (`alightPath.ts`, 2026-10-31): down the aisle to level
  with the door, out through it and a step along the pavement toward the front, with
  rounded corners, one ease over the whole route, a duration from its length (1.2 to 5 s
  at 1.5 m/s on average, since 2026-11-01) and a facing that follows the direction of
  travel. The rider walks the aisle at 1.5 m/s, 2.4 with Shift and no sprint, and indoors
  the boxman's stride plays down to 0.45x rather than the outdoor floor of 0.6x, with
  setting off, pulling up and turning at 0.7x (2026-11-01, a little brisker than the
  first slow walk that day). It steps down
  only through the door, and the camera that takes over comes to rest outside, behind
  the player on the kerb.
- E on foot by the game's own car walks to its driver's door first (`approachPath.ts`,
  2026-10-31), round the bonnet or the boot when the door is on the far side, and gets
  in there; a jog past 3 m, given up after 3.5 s. Any steering takes the body back. The
  gta11 vehicles are boarded from within reach of their driver's entrance instead
  (`gtaVehicleInteraction.ts`).
- The blob (**G** on foot) has two selectable input schemes, swapped with **V** or the
  touch button and persisted like the camera mode. 'direct' is this project's usual tank
  layout; 'blobby' is the camera-relative drag-to-move scheme ported from the prototype
  kept at `docs/misc/blobby/`. The blobby scheme now resolves in `blobControls.ts` as a
  pure function, tested against the prototype it came from: analog movement magnitude so a
  touch stick at 30% walks instead of running, an auto-run threshold set past the forward
  bias every held pointer carries (so a walk is reachable with a pointer at all), a clamped
  forward axis, and a camera orbit rate lowered from the prototype's ~300 deg/s, which was
  tuned for an analog mouse rather than a keyboard's instant full deflection. The scheme
  was previously unselectable on touch, which is the one platform where drag-to-move is the
  only way to move. See `docs/logs/2026-08-15-blobby-controls.md`.
- The bus routes over drawn roads and with one-way traffic: ends snap to junctions a drawn
  road touches, hidden (tunnel) links cost 6x, and driving against a one-way way costs 2x
  rather than being forbidden, so the graph connects what it always did. The opening ride
  used to spend 895 m off any drawn road and 79 m inside buildings. See
  `docs/logs/2026-10-21-bus-routes-over-drawn-roads.md`.
- Bus routing is `ngraph.path` NBA* over a snapped road graph, with a precomputed
  accelerate/brake speed profile so corners are eased into and the quoted ETA matches the
  ride actually delivered. The bus drives a line laid in its lane along the street
  (`busDriveLine.ts`), all wheels on the asphalt; auto drive steers
  along one laid the same way for a car, over a way of its own choosing (`driveRouting.ts`).
- The saloon sign shows the street the bus is currently on plus distance remaining, and
  faces back down the bus at the seats; the front blind shows where the service
  terminates and faces the street from outside the windscreen. Both hold their last
  resolved value between label points rather than blanking.
- Vehicle lighting and handbrake: all active vehicles (the procedural car, the bus, spawned GTA sedans, Winnebago, all 15 library/traffic models, helicopters, airplanes,
  and trains) run headlights on by default day and night, toggleable while driving or piloting
  with `L` (plus the legend chip and touch `LIGHTS` button); ambient roadside parked cars
  start dark and switch their headlights on once entered. Road vehicles carry rear tail,
  brake, and reverse lamps (aircraft carry landing and port/starboard navigation lamps;
  trains carry instanced front headlights on lead cars and red tail lamps on rear cars), and
  `vehicleLightRig.ts` pools three fixed shadowless `SpotLight` pairs across dynamic vehicles
  and train heads so spawning or streaming never recompiles city shaders. `Space` and the
  touch `HANDBRAKE` button lock the rear axle with isotropic sliding friction so road vehicles
  kick the tail out in handbrake turns and light their brake lamps. The bus saloon remains
  dim and warm, from one lamp. See
  `docs/logs/2026-12-09-vehicle-lights-and-handbrake.md`.
- Auto drive (2026-12-12): in the car, on the horse, or in any spawned vehicle, `U`, the
  game menu's Travel → `Auto drive…` (`Autopilot…` in an aircraft) or the touch `AUTO`
  button opens the route planner; the picked destination is driven along the road network
  at corner and signal speeds (car, horse, road vehicles) or flown in a straight line at
  cruise altitude (helicopter hovers low over it, the airplane circles). Any drive control
  hands back; the same key, row or button stops it. Ground autopilot brakes for a car, bus,
  train or person dead ahead (`autoDriveSensor.ts`), and steers a lane round one that is
  standing when the side is clear, though never round a red-light queue. Lost, it stops and
  asks the planner for a way back to the same destination (`autoDriveReroute.ts`).
  `game/vehicles/autoDrive.ts`; see
  `docs/logs/2026-12-12-auto-drive.md`.
- The bus is drawn and driven 1.12x its dimension sheet (`BUS_SCALE`, 2026-11-01), as the
  bus group's scale: everything in its own frame (saloon, seats, door, the rider's place)
  stays in the sheet's metres, and whatever crosses into the world (where the rider is
  drawn, the corner probes and wheel travel, the wheelbase along the route, the door
  button, the physics box) goes through the scale. The rider's aisle pace is divided by it,
  so the walk is the same speed on screen.
- The bus is one model, `bus_sl_red.glb`, inside and out: the ride, the garage's SL bus and
  other players' buses all draw it. Since 2026-12-27 it is a plain one of flat panels and
  boxes that `scripts/build-sl-bus.mjs` builds from scratch, after the downloaded model it
  replaced. The floor is level, so the rider can walk to the back row. The doors, wheels and
  steering wheel are parts that `busModel.ts` hangs on pivots; only the signs' text, the
  lights and the driver, a dark silhouette, are made in code. The saloon sign reads STOPPING
  in red once a stop is asked for. See `docs/logs/2026-12-27-a-simpler-bus.md`.
- The bus's wheels roll about their own axle proportional to distance travelled
  (`BUS_WHEEL_RADIUS`), front ones included even at full steering lock — the roll axle
  nests inside the steer group, so the two rotations never fight.
- Seven camera modes including a free-flying camera, each shown by name in the control
  hint and the touch camera button whenever it changes; a world inspector that names
  what the view is aimed at; a teleport overmap; a live bus route planner.
- Camera placement per rig/mode (`cameraRig.ts`) and the bus strip's nearby-places ranking
  (`nearbyPlaces.ts`) are pure, tested functions extracted out of `terminalVelocityRuntime.tsx`'s
  frame loop — the rest of that loop (bus autopilot, on-foot movement, car physics, the
  inspector raycast, the render budget, the streaming state machine) is still one file.
- Bus/car/person movement and bus-lifecycle timing (`advanceBusLifecycle`) run on a fixed
  60Hz tick (`fixedTimestep.ts`'s `accumulateFixedSteps`), decoupled from render rate: a
  slow frame runs several bounded catch-up ticks instead of one dt-clamped step, so a
  frame-rate drop no longer runs the world in slow motion. Catch-up is capped at 8 ticks
  per real frame (~133ms), past which the remainder is dropped rather than owed forward.
  Camera easing, fog, the flashlight and HUD throttling are unaffected — they still key
  off the real per-frame delta.
