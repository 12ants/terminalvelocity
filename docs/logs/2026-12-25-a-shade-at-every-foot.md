# A shade at every foot

Date: 2026-12-25
Branch: `claude/project-thread-ps4q5f` (open)
Worktree: none (in place)

## Scope

"add some very subtle visual enhancements to the world to make it feel more realistic, like a
small darker area beneath light poles and other objects to simulate a shadow or some dirt ...
without decreasing performance very much". Only trees had one. In a house's shade, at noon or
under a lamp, everything else ended at the ground as if cut off and set on top.

## One mesh, worked out once

`src/world/props/footShade.ts`. Nothing it lies under moves, so it is planned with the street
layer: a quad round each foot of each prop (read off its collision boxes, so a new kind of prop
gets one by itself) and a strip along every house wall, mitred at the corners. All of it is one
mesh, one draw and one small shader. Darkening corners on screen instead (ambient occlusion)
costs every pixel several depth reads on every frame.

- It is black at a varying strength. A first try in a dirt brown glowed in the shade of houses.
- Its edge is ragged by a noise fixed to the ground, so the dirt does not move when the street
  layer is built again.
- A corner of it over a kerb's edge stays at the pavement's height, or the rest tipped into it.
- It is gone by the distance the props themselves are gone by, 110 m at most.

## Trade-offs and things left undone

- What is knocked over leaves its patch behind, as dirt.
- Swimming pools, goals on pitches and doorsteps have none.
- Not seen or timed on a phone.

## Verification

Photographed by day and at 23:00 at Hornstull, Medborgarplatsen, Sodermalm and Nacka.

Software WebGL on Medborgarplatsen, old and new in turn: 79.7 and 65.9 ms before, 74.5, 69.7 and
63.8 after, which is within what one build varies by; 182 draws before, 180 to 184 after; 216 to
219 thousand triangles. Loading 14.0 and 12.5 s before, 14.4, 14.5 and 10.6 after.

```
eslint          # 0 errors, 384 warnings
tsc --noEmit    # clean
vitest run      # 432 files, 4834 passed, 3 skipped (with main merged)
@lean           # 12 passed, one of them only on a repeat, see below
```

`e2e/places.spec.ts` failed twice and then passed seven times running with this change, and
passed eight times of eight on main without it. It failed on the line the player says at the
fridge after a reload, which never came up. Nothing here is near that, and it could not be
made to happen again, so the cause is not known.

## Follow-ups

- That test, if it fails again.

- `docs/todo/rendering.md`: patches under goals and doorsteps.
