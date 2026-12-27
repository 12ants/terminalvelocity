# Shade right up to the wall

Date: 2026-12-27
Branch: `claude/project-thread-8y80xg`
Worktree: none (in place)

## Scope

leonel: "sometimes there is a tiny area around a building that doesn't receive a shadow. fix these
issues." The rest of that message is other threads'.

## What it was

A sunlit line along the foot of shaded walls, a few pixels wide, clearest in the PS2 look and
Performance, whose shadow map is coarsest (0.2 m a texel). The buildings' shadow volumes
(`buildings/buildingShadows.ts`) had walls and no floor, so light landing on the ground inside a
house met nothing. The soft edge of the shadow samples a texel and a half to each side, and next
to a wall half of those samples were inside. The shadow bias, some 17 cm along the ray, passed
over the rest: just outside the wall, only that much of it stands in the light's way.

## What was done

Each volume has a floor, 0.8 m over the ground at each corner, so it follows a slope. It keeps
0.25 m inside the walls: right behind a sunlit wall it would draw itself there as a dark stripe.
Open yards are cut out of it. Two triangles for a plain house, built in the same slices as before.

## Trade-offs and things left undone

- A camera inside a building's outline now sees shaded ground there, where it was sunlit.
- Not measured on a phone.

## Verification

Photographed at Hornstull at 11:00 and 13:00, PS2 look and sharp: the line is gone from the shaded
walls, and the feet of the sunlit walls look as they did.

```
pnpm lint        0 errors, 391 warnings
pnpm typecheck   clean
pnpm test        448 files, 4992 passed, 3 skipped
@lean slice      12 of 12 passed
```
