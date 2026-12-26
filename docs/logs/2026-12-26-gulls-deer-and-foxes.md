# Gulls, deer and foxes

Date: 2026-12-26
Branch: `claude/project-thread-qpyc87` (merged to `main`)
Worktree: none (in place)

## Scope

leonel picked number 14 of a list of ideas: "Animals: gulls, deer at the wood's edge and a fox at
night".

## Where they live

A pure function of the map, square by square, as the horses' fields are, so a place keeps its
animals. The map near the player is gathered a slice a frame, and the squares gone through one a
frame. Areas are kept as edges by bands of z: testing a point against a bay of thousands of
corners, dozens of times for one deer choosing its way, took milliseconds.

None comes up within 75 m of a player who is travelling. After a jump they are there already.

## What they do

Deer and foxes notice somebody (42 and 26 m), stand and look, and run when they come closer than
15 and 10 m plus a second of their speed, so walking gets nearer than running. A fleeing one
prefers trees to run to. Each gets used to somebody who stands still. Gulls go up at 7 m, the
rest of the flock a moment after the first, and do not land beside whoever put them up. A shot
within 90 m moves everything.

## One mesh

The shapes are lofted in code: no files to download. All the animals are written into one mesh
each frame, at most 4,100 corners, so they are one draw. A skinned mesh each, as the horses are,
would have been up to 24. No custom shader either: it is the plain lit material, so street lamps
and headlights land on them.

They cast no real shadow. A moving caster has the shadow map drawn again every frame, which is
the dearest part of the picture on a phone. A soft dark patch is a second draw.

## Trade-offs and things left undone

See [`todo/wildlife.md`](../todo/wildlife.md).

## Verification

Photographed on Djurgården by day and dusk and in Gamla Stan at 23:00. Stood 9 m from each: two
deer were 52 m off after four seconds, a fox 48 m, and the gulls went up.

In Node over the shipped tiles, moving 12 m/s: 0.1 ms a frame on average, about 2 ms at worst
once warm (7 ms while the code was still cold). Not timed on a phone.

```
eslint          # 0 errors, 392 warnings (one in the new files, since removed)
tsc --noEmit    # clean
vitest run      # 445 files, 4951 passed, 3 skipped
@lean           # 12 passed
```
