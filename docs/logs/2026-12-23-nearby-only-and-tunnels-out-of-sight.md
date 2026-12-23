# Fewer things looked at each frame, for phones

Date: 2026-12-23
Branch: `claude/project-thread-xwhsd5` (open)
Worktree: none (in place)

## Scope

"The game can be smoother", from a phone that had read about 10 fps at 35% quality. No newer
reading. As in the [last pass](2026-12-23-less-work-per-frame.md), the processor is taken to be
the limit.

## Game step

A slow phone runs up to eight physics ticks a frame, so whatever a tick does counts that often.

- `PhysicsWorld.bodiesWithin` finds bodies by the broadphase's cells. The walker, the floor
  under them and every ray went through each wall, lamp and tree loaded. Between a body being
  added or removed and the next step it still does: indexing there could happen in the middle of
  a step, under the lists it is going through.
- Trains are placed out to where the fog hides them, not 2.1 km. Whether a stretch of track is
  under the hill is remembered to the metre, and so is each run's place in its timetable.

## Matrices

three composed about a thousand matrices a frame. The world's layers never move, so they are
fixed as they go into the scene (`render/stillTransforms.ts`), except the planes that follow the
player. The bus and the car are left alone while hidden, and caught up when shown.

## Drawing

- **Tunnels.** The inside of a tunnel is left out unless a mouth is on screen or the camera is
  in it. When it comes back the sun's shadows are drawn again: it shades its own road, and a
  shadow map drawn meanwhile has the sun shining down there.
- **At the lowest qualities only** (`fineReach`, 0.55 and under), tunnels' insides and the lines
  on decks stop at 300 m.
- **Bridges and ramps** are cut into tiles like the streets. Uncut, all of the city's were in
  every frame: 90 000 triangles.
- **Street lamps** share one set of materials across their cells: twelve fewer changes of
  material a frame.
- **Empty batches** (shots, puffs, debris) are hidden. three switched to each one's program and
  sent it the lights to draw nothing.

## Trade-offs and things left undone

- Where a tunnel mouth is in view, as at the measured spot, the draw calls are about as many as
  before; the tiles add a few and the rest take them away.
- The sun's shadow is one frame late on a tunnel's road when its mouth comes into view.
- The road families are still fourteen or fifteen materials, the largest group in a frame.

## Verification

Central Stockholm (18.0649, 59.3326), noon, iPhone 13 upright, 35% quality, draws stubbed, no
throttle, 60 ms of game time added to each frame so that it has a slow phone's ticks. The two
builds took turns, five windows of about a second each, 330 frames a figure:

| Script time a frame | Before | After |
| --- | --- | --- |
| Standing, median | 7.4 ms | 6.0 ms |
| Standing, slowest tenth | 9.6 ms | 8.0 ms |
| Walking, median | 8.6 ms | 6.8 ms |
| Walking, slowest tenth | 10.6 ms | 8.5 ms |

Runs under a processor throttle differed by more than the change did, so none is quoted. Not
measured on a phone. Driving was not measured.

Pictures before and after match at 26 views: beside tunnel mouths by day, on the streets by
night, and inside tunnels. Only the clouds differ.

```
eslint .                       # 0 errors, 310 warnings
tsc --noEmit -p .              # clean
vitest run                     # 363 files, 4230 passed, 3 skipped
playwright test --grep @lean   # 11 passed, in two shards side by side
```

## Follow-ups

In [`docs/todo/performance.md`](../todo/performance.md).
