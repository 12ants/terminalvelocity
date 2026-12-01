# Walk into abandoned filling stations, shops and diners off the map

Date: 2026-11-26
Branch: `ccr-bf796e99-bhr39y` (open)
Worktree: none (in place)

## Scope

The request: "implement interactive gas stations with interior (but abandoned) sourced from
osm. and a few more where possible (no prompt)". "No prompt" was read as: decide, do not
ask. The choices below were mine:

1. **Filling stations** from OpenMapTiles' `poi` layer (`subclass=fuel`, not the charging
   stations filed under the same class). Each is a shop to walk into and, where there is
   room, a canopy over pump islands in front of it.
2. **"A few more where possible"**: two more kinds of place.
   - A **shop**: convenience, kiosk, supermarket, pharmacy, chemist, bakery, alcohol,
     newsagent, variety, general, deli.
   - A **diner**: fast food, café, restaurant.
   "Where possible" is read literally. A shop or a diner becomes a place only where its POI
   stands in a building that is all of it: low, roughly rectangular, on its own. A café on
   the ground floor of a block of flats stays a facade.
3. **Abandoned**, like the rest of the deserted city.
   - Looted shelves and gondolas, one over on its side, goods on the floor.
   - Fridges with doors gone or swung open. A till with its drawer out.
   - Ceiling tiles down on the floor, litter everywhere.
   - Windows glazed, smashed out (shards in the frame and on both sides) or boarded up.
   - Doors shut, stuck ajar, or smashed in.
   - Tubes mostly dead. The pumps dry, one sometimes knocked off its island.
   - The name on the fascia: grimy, a letter faded or hanging.
4. **Interactive**, with E, through the HUD's existing press prompts.
   - Open and close the door.
   - Try the lights: most places have no power; where there is, the tubes stutter and
     catch.
   - Search the shelves, the fridge, the till, the kitchen; try a pump.
   - Each place has one thing worth having, which refills stamina. Everything else is a
     line the player says to themselves.

## Where the places come from (`world/places/placeSites.ts`)

- **Planned in the provider**, after normalizing and before the buildings are clipped to
  the building radius (`maplibreProvider.ts`). It is a generator run between the
  normalize slices, so precomputed areas carry places too. `WorldData.places` is new and
  optional.
- **Host building.**
  - Shop or diner: the building round the POI, or within 3 m of it.
  - Filling station: the nearest within 25 m, because a station's POI is often its
    forecourt's.
  - Every host: at most 8.5 m tall and two levels, no courtyard, and inside the kind's area
    and side limits.
  - It must fill its minimum-area rectangle: 0.8 for a shop or diner. For a station it is
    0.6, since stations are often mapped as one outline with their canopy or car wash.
    Such a rectangle is taken only where it is clear of the buildings round it and off the
    streets.
- **A station inside a tall building is skipped**, like a café in a block: the place would
  be that block's ground floor. A station POI inside a *low* odd building (its own canopy,
  mapped as a building) is not blocked; the next building in reach is tried.
- **A station with no building** gets a 10 x 7 m shop of its own. The canopy goes over
  the POI with the shop behind it, or the shop on the POI with the canopy in front, among
  eight spots tried. Each must keep off every road but a forecourt's own drives and paths,
  out of other buildings and out of water.
- **The front** is the rectangle's side facing the nearest street. For a station that is a
  bus-drivable road; a kiosk in a park may face a path. The door is in the front, and the
  ground in front of it must be free.
- **The canopy** goes in front of the shop: 16 x 9 m with two islands, else 11 x 8 m with
  one, at a 3 or 5.5 m gap. It must keep 1 m off every carriageway that is not a forecourt
  way, out of every building, out of water and clear of other places.
- **The host building stays in `WorldData.buildings`**, marked `place` and with its outline
  replaced by the shell's rectangle. A lamp, a shelter, a post box, door paving or a spawn
  still keep out of it, now out of all of the shell. It is left out where it would be
  drawn or made solid twice:
  - the skyline cells, and so the near tier and the facades (`threeWorld.skylineCellsFor`);
  - the building colliders (`buildingLayer.setWorld`);
  - the world generation settings' thinning and height scale (`applyWorldGeneration`).
  The door paving lays its walk to the place's own door (`placeDoorway`), not to a facade
  door that is not drawn.
- **Measured on all 91 shipped tiles** (38,500 buildings, 3,166 candidate POIs after
  dedupe): 25 of 34 stations, 36 shops, 195 diners. The 9 stations left out are 2 in tall
  buildings and 7 with no room for a forecourt. Planning took 170 ms in Node for the whole
  cache. A first version took 600 ms: an O(n²) duplicate check, and a sin/cos per segment
  tested.

## What a place is built of (`world/places/placeLayout.ts`, `placeMesh.ts`)

- **The layout is pure and seeded by the place's id**: the same mess every time it streams
  in. It is boxes, solids, E spots and tubes, in the shop's own frame, each measured from
  the floor, the ground under it, or the canopy's footing.
  - The walls and the plinth reach down to the lowest ground under the building.
  - The canopy's pillars reach up to its underside, whatever the ground does.
- **The shell** has a door and a glazed shopfront in the front wall, a window in each side
  where there is room, and a blank back wall with a back door. Inside are dado tiles, a
  ceiling with tiles missing and the roof over it.
- **Fittings by kind.**
  - A station's shop, or any shop: the till beside the door along a side wall, fridges at
    the back, gondolas between. A station adds a coffee and grill counter.
  - A kiosk too small for aisles: a counter across the room, shelving behind it.
  - A diner: a counter and kitchen across the back, tables and chairs in front.
- **Drawn as one vertex-coloured mesh per layer**: shell, roof, inside, glass, forecourt.
  The opaque materials are shared for the world's lifetime, like the facades', so no place
  compiles a shader. A station is about 9 draw calls.
  - The tubes and their light pools are instances whose colour is set each frame.
  - The door's leaves are objects of their own, to slide.
  - The name is a canvas texture.
- **Built in slices** (`buildPlaceModelJob`, 250 boxes a slice), at most 1.5 ms of each
  frame. A supermarket is 1,600 boxes: 15 ms cold or 3 ms warm all at once. The per-vertex
  `Matrix4` it was first written with was replaced by plain arithmetic.

## Playing in one (`game/places/placeLayer.ts`, `placeState.ts`)

- **Distances.** Places are built within 420 m and dropped past 500 m. The fittings are
  drawn within 80 m. Physics bodies exist within 160 m and go past 200 m.
- **A new snapshot** keeps a built place that moved less than 25 cm. One that moved further
  is built again and swapped in when ready.
- **Collision categories.** Walls, the floor and the door's leaves are
  `CATEGORY_BUILDINGS`, so the camera's boom stops at them. The roof, the canopy and the
  fittings are `CATEGORY_PROPS`: the walker and the cars still meet them, and the walker
  can stand on them (`resolveCharacterSupport` asks both).
- **The roof is cut away while the player is inside**: its material stops writing colour
  and depth. It is not hidden, because a hidden roof stops casting its shadow and the sun
  pours in.
- **The door and the tubes are pure functions of the animation clock** and of when the
  player last pressed E, as the signals and the neon are.
  - A door stuck ajar stands 0.55 open: about a metre, wide enough for the 0.84 m walker.
  - The door's solids follow where it is going, not where it is on the way.
- **Power.** 65% of places have none. Of the rest, 40% are lit already, flickering, which
  is what draws a player across a road at night.
- **E's order on foot**: the bonfire's listener first, then a place spot, then a train,
  the horse, the car. The prompt is one of the HUD's 'E · ...' presses, so touch gets a
  button for it.
- **The one find**: the fridge in a station or shop, the kitchen in a diner; else the
  shelves, else the till (a diner too small for a kitchen). It refills stamina to its
  maximum without raising it; crystals still do that.
- **Tube colours are uploaded only while a place has power**, or once more as it goes dark:
  a street of unlit places costs nothing a frame.
- **Speech is no longer hidden in zen mode** (`App.tsx`). Every line answers the player's
  own press, and zen mode is the default, so a search answered with nothing. The bonfire's
  lines were hidden the same way. The driver's dialogue was already ungated, for the same
  reason.

## Remembered across reloads (2026-11-27, `game/places/placeSave.ts`)

- **Added the day after, on "continue".** As first merged, a reload put every find back.
- **What is kept, per place the player changed:** where its door was left, whether its
  lights were on, which spots were searched, and whether the find was taken.
  - Under `nacka.places.v1`, written through the same throttle and pagehide flush as the
    stamina save.
  - Erased by NEW GAME and by Reset (`resetGame.ts`).
  - Copied into and out of a save slot. A slot saved before this loads with every place as
    found.
- **Scoped to the origin**, because a place's id is its rounded centre in local metres.
  App neither reads nor writes it away from home, as with the stamina collection.
- **The layer reads a place's memory when it first meets it, and writes it on each press
  of E** (`PlaceMemoryStore`). A smashed door stays open whatever was saved. Lights stay
  off where there is no power, however they were saved.
- **Checked by `e2e/places.spec.ts`**, which now reloads the page after taking the find,
  finds the door as it was left, and gets "Nothing else here." from the fridge. Verified
  on 2026-11-27: `pnpm check` (lint and typecheck clean; Vitest 249 files, 2972 passed,
  3 skipped) and `pnpm test:lean` (8 @lean specs passed, 7.0 min; the places spec alone
  52s).
- **Power was the wrong way round.** The first version gave 65% of places power, against
  the comment beside it and this log, which say most have none. Now 35% have power, 40% of
  those lit already.

## Trade-offs and things left undone

- **What was saved follows the place's id.** A place whose id changes between sessions (a
  tile seam's copy of its building, a metre off) is met as found.
- **No inventory**, as the story notes say there is none. A find is a stamina refill and a
  line, not an item.
- **The PS2 look and the night**: interiors have no real light, only emissive tubes and
  additive pools on the floor, as the bus saloon fakes its light. At night a place without
  power is lit only by the ambient light and the player's torch.
- **The place layer builds round the player, not with the world build.** A place 420 m out
  appears a few frames after the snapshot that brings it. The skyline does not draw place
  buildings, so a station past 500 m is not drawn at all. A low shop that far out is under
  the fog in most light.
- **The windows of a broken pane can be climbed through**: there is no glass to stop the
  walker, only the sill, which is a step. Intended; a boarded or glazed one is solid.
- **Ceiling tubes and the fittings vanish with the cutaway or past 80 m.** Seen from the
  street through a window at 100 m, a shop is empty.
- **`perf:build`'s fingerprint changed**, as it must: place buildings are no longer drawn
  by facades, and door paving reaches the places' doors. The build and street times are
  unchanged within run-to-run noise. The snapshot load went from 264 to 360 ms in one run
  each: the planner's tenth of a second, in the provider's slices.

## Verification

```
pnpm check      # lint and typecheck clean; Vitest 248 files, 2966 passed, 3 skipped
pnpm test:lean  # check, then 8 @lean Playwright specs passed (6.4 min), places.spec.ts 27.8s
pnpm perf:build # build 1 2988ms (2810 before), streamed 1146ms (1282); fingerprint d71fdcf5 (d218e3a3)
```

The places' own tests: `tests/world/places/` (the planner, the rectangles, the layouts of
three kinds at six sizes, the meshes) and `tests/game/places/` (the door, the tubes, the
searches and the find; the layer built in slices, kept across a snapshot, walled in and
walked into against the real physics, and cut away over a player inside).

By eye in the browser against `pnpm dev`, with screenshots at noon, at night and of a diner:

- the Ingo station in Nacka from the road, its canopy, pumps and fascia;
- its door opened with E, and the lights tried and coming on;
- the Preem on Vattenverksvägen at night;
- Kronans Kebab in Ektorp, inside.

`e2e/places.spec.ts` (`@lean`) plays the station: resumed on foot by Ingo, it opens the
door, stands inside at the fridge, opens it, and finds the line said and stamina full.

## Follow-ups

- An inventory for the finds, and the story's errands (groceries) pointing at a shop.
- Places for kinds with no building of their own: a shop in a block's ground floor needs
  the facade hollowed, which this does not attempt.
- Fuel for the vehicles, if driving ever needs any: the pumps are dry by design for now.
