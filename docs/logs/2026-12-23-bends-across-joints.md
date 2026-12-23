# Bends rounded across joints

Date: 2026-12-23
Branch: `claude/project-thread-pmav01` (open)
Worktree: none (in place)

## Scope

Two leftovers from `2026-12-23-road-edges-and-asphalt.md`: the kink in kerb and edge line on
the slip road at Vikdal, put down then to a change of width, and the straight pieces in the
kerb round a wide bend.

## What the kink was

Not the width. `smoothPolyline` rounds a way's bends and leaves its two ends where they are,
so that ways still meet, and the map starts a new way wherever anything about a street
changes. A bend on such a node stayed a sharp corner.

`roads/roadCurves.ts` now rounds the roads of a snapshot together, once every tile is in:

- Two ends that carry on into each other are cut like any corner, and the node moves onto the
  curve, 2 m at most and 0.6 m where a bridge or a tunnel is one of the two. Every other way
  that ends there moves with it.
- At a fork the widest pair is the bend, then the straightest. By the turn alone, a yard's
  drive took the bend from the slip road at Vikdal.
- A side street that ends part way along another is moved onto a vertex of both. Before, it
  was only near one, and the bus routes joined the two by luck: one route broke on the finer
  bends until this was in.
- One more cut where a piece lies over 10 cm off its arc.
- No two vertices nearer than 1.1 m. The road profiles take a 0.75 m square for one node, and
  two vertices of one way in it read as a crossing.

Counted over all roads loaded round five places:

| Place | Joints over 10 degrees | Bends over 10 cm off their arc | Carriageway vertices |
|---|---|---|---|
| Vikdal | 204 to 40 | 3517 to 1024 | 35946 to 39038 |
| Sickla | 406 to 103 | 4761 to 1659 | 48883 to 53802 |
| Slussen | 619 to 138 | 5511 to 2103 | 59722 to 65972 |
| Norrtull | 417 to 79 | 3609 to 1349 | 37458 to 41861 |
| Fridhemsplan | 553 to 122 | 5278 to 1974 | 53731 to 59656 |

## Bridges with a gap between them

Moving vertices changed deck heights by a few decimetres, and two bridges by the start came
level enough to be one sheet: the closing then paved a patch across the gap between them. Two
decks that never come nearer than 3.5 m, kerb to kerb, are now two bridges (`OPEN_GAP` in
`bridgeDecks.ts`).

## Trade-offs and things left undone

- A joint between two very short pieces is still a corner: there is no room for a curve.
- The road survey counts more junctions than before (378 to 505 at 8 interchanges), since side
  streets now share a vertex with the street they meet. Its faults are about level: 9 to 12
  steep, 7 to 8 short of clearance, 4 to 3 off the ground, the rest within two.
- The seam test's boarding point in Skuru moved to the motorway's nearest vertex, since the one
  it named is no longer a vertex.

## Verification

```
eslint src/world tests/world/roads tests/game/vehicles  # 0 errors
tsc --noEmit                                            # clean
vitest run                                              # 370 files: 4308 passed, 3 skipped
playwright @lean                                        # 11 passed, with main merged in
road-survey, 16 places                                  # no more build time than before
```

Photographed at nine places, before and after. Not measured on a phone.
