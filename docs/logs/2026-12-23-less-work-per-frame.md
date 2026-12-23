# Less processor work per frame, for phones

Date: 2026-12-23
Branch: `claude/project-thread-xwhsd5` (open)
Worktree: none (in place)

## Scope

The first reading from a real phone: about 10 fps at 35% quality, the lowest automatic
quality goes. The resolution is already tiny there, so pixels were not the likely limit.

## What a phone runs out of

With every WebGL draw stubbed out (no pixels, no vertices) and Chrome's processor throttle at
6x, central Stockholm ran at 9.6 fps at 35%. So the processor alone explains the phone's
figure, and most of a frame's script time was three submitting draw calls.

## Water

Each polygon was three meshes, and the shallows and foam were transparent and double-sided,
which three draws twice, looking the program up afresh each time: 80 of a frame's 351 draw
calls. Each layer is now one mesh for the build, with a record a triangle for the inspector,
and `forceSinglePass`.

## Lights that are out

The four lamp lights stay in the scene by day, since their number is compiled into every
program. Each still cleared its shadow map and walked the scene whenever anything moved.
`installLayeredShadowPasses` leaves them out, and redraws their maps when they come on.
Not before a light has a map at all: without one WebGL refuses every lit draw. The first
version of this did that and drew no city by day; only looking at the picture showed it.

## Draw order

`render/drawOrder.ts` sorts opaque surfaces by program before material. Every change of
program sends it all eighteen lights again; 77 changes a frame became 50.

## Game step

- Trains: a run, then a train, that is wholly out of reach is skipped before its cars are placed.
- `PhysicsWorld.raycast` rules bodies out by the ray's own box first (the camera's boom casts
  three rays a frame past everything loaded), and the walker by where a body stands.
- Parked traffic: a map's roads are filed by cell once, not read through every 250 ms.

## Trade-offs and things left undone

- Water is culled as a whole now. It is some 2 000 triangles a layer.
- While the camera moves, half of all WebGL calls (1 150 of 2 300) are the positions of
  lights that are out. Taking the fourteen night lights out by day would save them and the
  light loop in every pixel, but changes every lit program, so they must be compiled ahead of dusk.
- Drawing only to 450 m at the lowest quality saved about another tenth. Left out:
  the budget deliberately never shortens the view.

## Verification

Central Stockholm (18.0649, 59.3326), noon, iPhone 13 upright, draws stubbed, no throttle.
Script time a frame, fastest tenth, one run each:

| | Before | After |
| --- | --- | --- |
| Draw calls, standing | 351 | 264 |
| Whole frame, standing | 6.4 ms | 5.5 ms |
| Whole frame, walking | 7.2 ms | 5.8 ms |

Throttled 6x, the frame rate went from 7-14 to 12-18 fps over two or three runs each; that
figure is noisy. Those throttled runs were made before the shadow map fix, which changes
nothing about the script's work after the first frame. Not measured on a phone.

Pictures before and after match at Skeppsholmen by day, by night and over the water.

```
eslint .                       # 0 errors, 308 warnings
tsc --noEmit -p .              # clean
vitest run                     # 360 files, 4214 passed, 3 skipped
playwright test --grep @lean   # 11 passed, in two shards side by side
```

## Follow-ups

In [`docs/todo/performance.md`](../todo/performance.md).
