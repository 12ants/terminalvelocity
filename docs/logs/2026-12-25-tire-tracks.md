# Tire tracks

Date: 2026-12-25
Branch: `claude/project-thread-k44r0e` (open)
Worktree: none (in place)

## Scope

"implement tire tracks from vehicles". Read as both kinds: prints wherever a wheel rolls over
grass or dirt, and rubber on a paved road only where a tyre slides. Every wheeled vehicle leaves
them: the parked 90s cars, the garage's, the game's own car, the airplane on the ground.

## What counts as sliding

`Wheel.skid` (`src/physics/vehicle.ts`), 0 to 1: a wheel locked by the handbrake, one pushed past
its side grip, or one braked or driven harder than it can hold. The last is measured against the
whole grip and not what cornering left of it, or lifting off in a bend read as locked brakes. A
mark starts at 0.25, and counts for less on a wheel with little weight on it: at 0.08 a brisk corner
and every pulling away drew lines all over town. Nothing about how a car drives has changed.

## What the ground is

The physics ground does not know a street from a lawn, so `trackSurface.ts` reads the map: paved
on streets, squares and decks; soft on planted ground, gravel and paths; between those, as paved as
the city is built up, by the share that greys the ground there. What is near is gathered once per
patch, as a scan of every way for every wheel is too much for a phone.

## How it is drawn

`tireTracks.ts`: one pooled mesh of 2048 quads, so one draw call however many cars, and none with
no tracks. A track lasts 90 s. It multiplies what is under it, so light, shade and lamps are right
on it with no lighting of its own. On a straight the front wheels lay nothing, as the rear ones
roll over their line.

A new snapshot can move the ground (25 cm at the Nacka start). The wheels go over to it at once and
the picture only when the build swaps in, so the tracks are moved at the swap. Moved with the
wheels, they were gone under the old ground until then.

## Trade-offs and things left undone

- A pavement's raised slab hides a track across it: the physics ground does not have the kerb.
- The bus and the other players' vehicles leave none: they have no simulated wheels here.
- No setting to turn them off, and the cost on a phone is not measured.

## Verification

```
pnpm lint       # 0 errors
pnpm typecheck  # clean
vitest          # 413 files, 4692 passed, 3 skipped
@lean           # 11 passed (two shards)
```

Driven and photographed at the Nacka start: by day, and at night in the PS2 look.

## Follow-ups

- In `docs/todo/vehicles.md`.
