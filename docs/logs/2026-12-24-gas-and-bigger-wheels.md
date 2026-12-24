# Gas, and wheels for rough ground

Date: 2026-12-24
Branch: `claude/project-thread-m2fjxy` (merged to `main`)
Worktree: none (in place)

## Scope

"only spawn these cars around the map and make their wheel collision spheres bigger so they can
traverse uneven terrain easier. implement a gas system for vehicles. gas can be looted at gas
stations or found on rare occasions."

## 1. Only these cars

The streets have parked nothing else since the morning (`STREET_MODELS`). What was left was DRIVE
on the start map, which gave the gta11 sedan: it gives one of the twelve, at random. The garage
keeps its whole library, since the player asks for those by name. The small television stands by
sedans only, so DRIVE no longer brings one. A saved resume accepts a street car too: without that,
DRIVE at a place far away reloads the page and arrives on foot.

## 2. Bigger wheels

A wheel was one ray under its hub: it felt nothing of a step until it was on top of it. Drawing
larger tyres, or lengthening the ray, would have lifted the car. `WheelSpec.rollRadius` instead
stands a larger sphere on the spot where the tyre stands: two more rays, 0.6 of the radius ahead
and behind, find what the sphere would touch first. At rest it is the single ray, so a parked car
costs what it did. A hit nearer than the strut can fold is a wall and left to the hull, or the
wheel would be thrown up it.

What stopped the cars, though, was more the hull. Its box is modelled to the sills, and beached on
humps the wheels had not begun to climb. `SILL_LIFT` raises its floor 0.2 m, for collision only.

All twelve cars, three starting lines each, ten seconds at 0.6 throttle; mean metres covered:

| course | before | hull only | radius 0.62 | radius 0.8 | radius 1.0 |
| --- | --- | --- | --- | --- | --- |
| crossed humps to 0.44 m | 15 | 28 | 30 | 32 | 34 |
| gentler humps to 0.28 m | 47 | 55 | 56 | 57 | 57 |
| 0.3 m steps, every 3 m | 53 | 71 | 58 | 60 | 64 |
| 0.3 m blocks, every 5 m | 44 | 69 | 55 | 55 | 58 |

(Those columns lift the hull 0.16 m.) On square steps the sphere is slower than a bare ray: the
ray jumps the wheel to the top for nothing, and the sphere climbs. It is still ahead of before on
every course. 0.8 m was picked with 0.28 m of travel (was 0.22) and the hull at 0.2 m.

## 3. Gas

- `fuel.ts` holds all of it as pure functions: tanks, burn per control, what a dry engine still
  answers to, pouring. Horses, the bus and trains have no tank.
- Dry, a car keeps steering and brakes, a helicopter is brought down with its lean kept, and an
  airplane glides without boost. Auto drive stops.
- Every station is certain to hold two cans, at its first pump: a player who limps in on a dry
  tank must not leave as they came. Its other pumps have one in 45 of 100.
- Rare finds: one can on 3 of 100 shop and diner shelves, and in one parked car of 15. That
  car's can is remembered as taken for the session, as the street refills with the same cars.
- Parked cars have 15 to 65 per cent in the tank. Those from the garage and DRIVE are full.
- A can is ten litres, and will not pour into a tank with under half a can of room.
- G pours at a wheel; on foot it still changes form. Beside a vehicle, the inventory's POUR.

The gauge stands where the stamina meter does. On a phone held upright it is over the stick
instead: centred, its button lay under the touch buttons. Spoken lines move up while it shows.
Played in the built game at the Ingo station in Nacka: cans from three of four pumps, a parked
Lada at 31 per cent, one can poured by key and by touch to 54.

## Trade-offs and things left undone

See Gas in [`todo/vehicles.md`](../todo/vehicles.md). The feel and the rates are unplayed on a
phone, and the two extra rays a wheel are for the driven car only while it moves (0.02 ms a step
against 0.015 on open ground here).

## Verification

```
eslint, tsc                     # clean
vitest                          # 404 files, 4622 passed, 3 skipped, before the resume fix;
                                # saveGame and App tests again after it
                                # (tests/ui again after moving the gauge: 152 passed)
playwright --grep @lean         # 11 passed
start-screen.spec.ts -g DRIVE   # 1 passed
```
