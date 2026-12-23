# Lights that are out are not sent, and other work nobody sees

Date: 2026-12-23
Branch: `claude/project-thread-xwhsd5` (open)
Worktree: none (in place)

## Scope

"Do more optimizations", after [the last pass](2026-12-23-nearby-only-and-tunnels-out-of-sight.md).
No reading from the phone. That pass had not measured night or driving, and the game follows
the real clock, so in December a player in Stockholm sees night from mid-afternoon.

## Lights

A night frame cost about an eighth more script than a day one. The fifteen spotlights are all in
the scene, and three sends a light's place as the camera sees it, so each of some fifty programs
got every one again whenever the camera moved: about 1,400 of 2,900 WebGL calls a frame. Most
of the lights are out, with a street's four lamps lit and no headlights near.

`render/lightUniforms.ts` wraps the light uniforms of each program as the primer first asks for
them. A light sent black is left alone until it is lit, since a black light adds nothing
wherever it is. The rest are sent once a render, not at each change of material. Shadow maps are
not among them: a texture is bound to a unit counted out afresh for each material.

## Physics

- Trains' bodies were solved against the ground and each other every tick, though the timetable
  places them. They no longer are. What walks or drives into one still meets it.
- Trains are asked for near the player at every tick. The frame's own placements now say when
  none is.
- A train wholly under the hill is skipped before its cars are placed. Each piece of line is
  walked along once to find out, one piece a frame.

## Materials

The three classes of asphalt looked the same and had a material each. They share one now, and so
do the cells of railings and the bridge piers.

## Trade-offs and things left undone

- `lightUniforms.ts` reaches into three's `WebGLUniforms` (`map`, `seq`), which is not public.
  Were it to change, the lights would be sent as three sends them.
- The skyline is still some 36 draws of one material.

## Verification

Central Stockholm (18.0649, 59.3326), iPhone 13 upright, 35% quality, draws stubbed, no
throttle, 60 ms of game time added to each frame. The two builds took turns; 330 frames a figure
on foot and 590 driving. Median script time a frame:

| | Before | After |
| --- | --- | --- |
| Night, standing | 8.2 ms | 6.3 ms |
| Night, walking | 8.1 ms | 6.2 ms |
| Night, driving | 10.9 ms | 8.8 ms |
| Day, standing | 7.4 ms | 6.1 ms |
| Day, walking | 7.1 ms | 5.7 ms |

WebGL calls a frame walking at night: 2,932 to 1,982, one run each, draws among them. Driving at
night, 23 frames took over 16 ms before and 6 after. Not measured on a phone.

Pictures before and after match in central Stockholm by night (seven views) and behind the wheel
at night, and at Skeppsholmen by day (ten views) but for clouds
and a train further along.

```
eslint .                       # 0 errors, 318 warnings
tsc --noEmit -p .              # clean
vitest run                     # 366 files, 4246 passed, 3 skipped
playwright test --grep @lean   # 11 passed, in two shards side by side
```

## Follow-ups

In [`docs/todo/performance.md`](../todo/performance.md).
