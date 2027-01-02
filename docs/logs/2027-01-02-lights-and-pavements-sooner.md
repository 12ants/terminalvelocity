# Lights and pavements load with the roads, and keep up with a drive

Date: 2027-01-02
Branch: `claude/project-thread-w4llro` (merges itself)
Worktree: none (in place)

## Scope

"Make lights and pavements load in faster." Read as both: when a place loads, and when the
player drives into a new part of town.

## On a load: right after the roads

The street layer was the last thing built, behind the road paint, the landuse, the water and
every house near the player. It is now built in two goes. As soon as the roads are in
(`roadsIn` in `rebuildAllJob`), it is built as far as its lamps (`kerbsLaid`): railings,
pavements, traffic lights, shelters, lamps and the pools of light under them. Those go on
screen, the surfaces and the houses follow, and the same generator then goes on with the
benches, boards, trees and the rest. Nothing is built twice but the light map, which the ad
boards still have to go into.

- `buildSurfacesInto` hands over its `StreetContext` early and fills in what it did not know
  yet (rails, pitches, grass ground, cutting lights) on the same object at the end. The rails'
  detail is therefore built after the lamps.
- The doorways are reserved a second time when the build goes on: how far a door's steps come
  out is only known from the facades, which are built in between.

## On a drive: not behind the next world

A streamed world's surfaces are seconds of work, and the street layer could not be rebuilt
while they were under way, so a driver left the last pavement and lamp behind.
`streetKeptUpJob` runs the surfaces and, between two of their slices, builds a street layer on
the world still on screen when one is due. Same scheduler, same budget a frame, so no frame
does more than before. Due at half the layer's reach rather than 0.3 of it
(`STREET_REBUILD_FRACTION_BUSY`): at 0.3 a streamed world was 2.5 to 5 s later, at 0.5 1 to 2 s.

## Measured

Node, no browser, real ground and default settings, old and new side by side.

| | Before | After |
| --- | --- | --- |
| Sergels torg load: pavements and lamps in | 3.8 s | 2.7 s |
| Djurgården load: the same | 1.2 s | 0.7 s |
| The whole load | 3.8 / 1.2 s | 3.8 / 1.2 s |
| Drive, 30 m/s: frames past the street layer's reach | 9% | 0% |
| Drive, 50 m/s: the same | 38% | 0% |
| Boost, 120 m/s round Nacka: the same | 7% | 0% |
| Drive, 30 / 50 m/s: a new world asked for to on screen | 14.1 / 16.7 s | 16.1 / 17.4 s |

Loads are CPU time of a warm second build; the drive is `perf:drive --location Sergels`, one 45 s
run each. At Sergels torg the finished load is mesh for mesh the one built before, lamps
compared by count (88).

## Trade-offs and things left undone

- While driving in town a new world's roads and houses go in one or two seconds later.
- The landuse and the houses of a load come after the lamps: some 0.35 s later at Sergels torg.
- Not timed on a phone.

## Verification

```
pnpm lint       # 0 errors, 490 warnings
pnpm typecheck  # clean
pnpm test       # 493 files, 5,408 passed, 3 skipped, 1 failed: it expected the old order on a drive
                # rewritten, 2 more added; tests/world/threeWorld.test.ts passes since
@lean           # 13 passed
```
