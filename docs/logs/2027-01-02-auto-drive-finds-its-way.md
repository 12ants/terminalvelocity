# Auto drive finds its way

Date: 2027-01-02
Branch: `claude/project-thread-jzgue9`
Worktree: none (in place)

## Scope

leonel: "improve the path finding of the auto drive".

## What was wrong

Measured by planning sixty random drives of 0.4 to 2.5 km over the shipped tiles and driving
each with the sedan's own engine and steering on a bicycle model, lights on:

| | before | after |
| --- | --- | --- |
| drives that arrive, of 60 | 49 | 54 |
| no way found | 8 | 6 |
| gave up, or stood at a light for good | 3 | 0 |
| kilometres driven | 126.8 | 142.9 |
| metres with a wheel off the asphalt | 4091 | 1005 |
| metres against a one-way street | 1876 | 676 |
| metres on the oncoming side | 23105 | 146 |
| stops short of the pick by, median | 12 m | 2 m |

The six with no way lie at the edge of the shipped tiles: the roads that join them are in tiles
this sandbox cannot fetch.

## The map's streets, joined where they meet (`busRouting.ts`)

- The tiles drop a street's own point at a side street when it is straight there, so the side
  street ended on its line and shared nothing with it. Such an end is a junction now
  (`TEE_JOIN_TOLERANCE`). Islands in the town's road graph: 240 before, 151 after.
- A bridge and the street under it with points within 2 m of each other were one junction, in 43
  places. Roads that run on through a point now only meet on one level.

The bus and the GPS use the same graph, so they gain both.

## Choosing the way (`driveRouting.ts`)

A search of its own, over directed stretches of road rather than junctions, since only those know
what is a turn. It minds turns, more so across the traffic, the size of the street, one-way
streets and bus lanes, and the way the car already points. It starts and ends part way along a
street, not at the nearest point the map has. Tunnels cost 25 times a street: with tunnels off
the car drives over the top, into the houses.

A drive with no good way in the strip of map between the picks looks again 3 km to each side, and
4.5 km when there is none at all: from Djurgården to Nacka is round by the bridges in town. The
corridor's tile cap went from 48 to 96 for it.

## Driving it (`autoDrive.ts`, `busDriveLine.ts`)

- The line is laid as the bus's is, in the car's own lane (`CAR_LINE`), not down the middle.
- Corners are taken a little faster, 2.4 m/s² to the side instead of 1.9: the line bends gently now.
- It could mistake a stretch further on for where it was, where a route passes itself. It looks
  25 m ahead rather than 120, and counts a stretch running against its nose as further away.
- Stuck against something its rays do not see, it backs off and tries again; after four times in
  one place it asks for another way. It counts as lost at 30 m off the route, was 45.
- Two lights of one slanting junction could both count as the route's. They are never green
  together, so it waited for good (`findRouteSignalStops`).

## Trade-offs and things left undone

- Drives are 13% further in all, since five more of them arrive and since it goes round rather
  than against a one-way street or through a yard.
- Planning over the wide strip took 2 to 4 s here, with three running at once; about one drive in
  five asks for it.
- The automatic speed test keeps its old way down the middle of the streets (`resolveGuideRoute`),
  so its reports stay comparable. Its corners are slightly faster.

## Verification

- In the built game, in software rendering: 1.5 km through town in the sedan, with lights, from
  Kungsgatan: arrived, never more than 1.3 m off its line, 0.05 m at the median.
- Started from a spot wedged between walls it could not get out, and handed back.
- `pnpm lint` 0 errors, `pnpm typecheck` clean, Vitest 492 files: 5403 passed, 3 skipped.
- Playwright `@lean`: 13 passed.

## Follow-ups

In `docs/todo/vehicles.md`.
