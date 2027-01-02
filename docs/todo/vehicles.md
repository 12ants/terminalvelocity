# Vehicles

The spawnable gta11 vehicles: seats, water, saving, pointer lock. Part of the
[backlog](README.md); anything finished moves to [`progress/`](../progress/README.md) and gets
a `logs/` entry.

- Re-run the full browser gate with live map-route access. Cloud validation passed the four
  vehicle playtests, but the opening cinematic cannot start when route fetching is denied.

- Passenger seats and seat switching remain unimplemented; the animated interaction is driver-only.

- Spawned vehicles ignore water: the sedan drives on it and the aircraft land on it.
- Optional pointer lock on desktop, as gta11 has, behind a setting (the HUD sits over the
  canvas, so it cannot simply be on).
- Spawned vehicles are not saved across a reload.

## Gas (2026-12-24)

- The rates and tank sizes (`fuel.ts`) are worked out, not played: tune them on a phone.
- Tanks are not saved across a reload, as the vehicles are not, and are not shared in
  multiplayer. A can taken from a parked car is remembered only until the page reloads.
- Gas already searched for in an older save's stations is not there: their pumps read tried.
- A parked car that streams out and back has its first tank again.
- Auto drive does not look at the gauge before it sets off.

## Tire tracks (2026-12-25)

- Over a pavement they lie on its top since 2026-12-27; not yet looked at in a picture.
- None from the bus or from other players' vehicles, which have no simulated wheels here.
- How dark, how long (90 s) and what they cost want a look on a phone.

## Ambient parked cars

- **The car-park box cars are not drivable.** The `world:parked-cars` instances
  (`osmProps.ts`) are static props; swapping one for a GLB traffic car on E would make
  them so. Open whether that is wanted (2026-12-05).
- The parked-car models' front and back are still guessed from the bounding box.
- The cost of the twelve 90s cars on a phone is unmeasured (2026-12-24): about 3,500 triangles
  each, and a painted 256 px sheet per model and livery, 24 kept at most.
- The still cars in the car parks are one shape in 18 colours, without the odd panels.
- Ambient cars are seeded deterministically per 80 m cell, so no persistence is needed; a
  street refills with the same cars after a reload.

## RV

- Walking the cabin or the roof while it moves. Needs someone, or something, at the wheel.
- The bed, the sofa and the roof's chairs are furniture: nothing can be sat or slept on but
  the driver's seat.
- Weapons are not drawn aboard, so nothing can be shot from the roof.
- The locker is one for all RVs, and is not shared between players.
- The starting stock, the recipes and how often scrap and cloth turn up are first guesses.
- A spawn does not look for street furniture under where it lands, so a long vehicle can
  be parked onto a lamp post and tipped by it. True of all four; worst for this one.
- The bus's lifecycle puts the player back on foot as it reaches `waiting`, which takes
  them out of any spawned vehicle entered in the seconds before.

## Auto drive (2026-12-12)

`U`, the game menu's Travel → Auto drive, or the touch `AUTO` button opens the map; pick a
destination, and the vehicle follows the road network obeying signals (car, horse) or flies a straight line
(helicopter, airplane).

- Playtest horse, helicopter and airplane in the browser; the tests drive a model,
  not the real physics. The sedan was driven through town on 2027-01-02. Aircraft take-off from rest is unverified.
- The airplane circles over the destination; it does not land.
- Going round only passes something standing (parked, broken down, a person), one lane to
  the left or else the right, judged by three short rays; moving traffic is followed, never
  overtaken. It does not look behind or for oncoming traffic beyond 32 m, and it gives up
  after 5 s stuck mid-pass. Props and buildings are not sensed along its own line, only
  beside it (see `autoDriveSensor.ts`). Aircraft do not look. Signals are honoured on
  ground routes only. Tuned on a bicycle model: the standoffs want a playtest on real
  steering.
- It does not look behind when it backs off something.
- Planning a drive that goes a long way round takes seconds on the main thread; a worker would
  keep the map smooth meanwhile.
- Lost (30 m off the route, or stuck for good), it stands braked while the map's planner finds a new route to
  the same destination, up to three times a drive. The wait is the planner's road-data
  fetch, seconds on a slow link, and the vehicle stops for it rather than driving on.
- A HUD indicator beyond the legend chip and the touch button, and a Playwright spec.
- Bus and truck GtaVehicles are untested with it.

## Boats (2026-12-27)

- Speeds, turning and how many lie where (`boatCatalog.ts`, `boatField.ts`) are worked out,
  not played, and their cost on a phone is unmeasured.
- They make no sound: no engine, no water along the hull.
- Moored boats are each player's own; only the one driven or just left is shared.
- Nobody can walk about on one under way: it slides from under their feet.
- No sailing boats, and none of the city's ferries running to a timetable.
- The ships come in three shapes, none under sail: af Chapman is a steamer.
- Streets by the water lean up to a tenth more since the shores were laid down
  (`terrain/shoreGround.ts`); grading them level again raises the quays to 3 m.
