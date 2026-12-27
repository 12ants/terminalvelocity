# Props only up close, and simple artworks

Date: 2026-12-27
Branch: `claude/project-thread-np5vja` (open)
Worktree: none (in place)

## Scope

leonel: "don't render props very far out" and "artwork should be simple by default". (The
sidewalks in the same message are another change.) Props are read as what stands along the
street. Trees, which leonel wants far out, are left alone, and so are parked cars.

## Two shorter distances

Everything along the street shared the near trees' distance: 120 m by default. Now:

- **60 m**: benches, bins, post boxes, bicycle stands, playgrounds, goals and nets, artworks
  (`furnitureDistance`, half of the trees'). Playgrounds had no fade and reached 375 m.
- **90 m**: lamp posts, traffic lights, bus shelters and the "no" boards (`postDistance`,
  three quarters). They are taller and lit; at 60 m a lamp post is still some forty of the PS2
  look's lines high, and would be seen to dissolve.

Neither goes under 50 m unless the trees' distance does: the fade takes the last 24 m.

Only what is *drawn* stops sooner. The layer is built and laid out as far as before, because
what stands where decides what gives way to it: with the benches planned less far, a tree would
have stood in a bench's place until the player came near.

## Left out, not only faded

The fade is a dither in the fragment shader: every corner of a prop past the edge was still
worked out, and its draw call made. `applyPropFade` marks the meshes with their edge, and
`viewRuns.ts` leaves out the instances past it, and the whole draw where none is left. They
throw no shadow either, or a bench's would lie there without the bench. No shader changed.

## Artworks

Balanced, the default tier, models them Simple rather than Detailed. A Balanced stored with
Detailed is moved once (render options revision 13). High keeps Intricate.

## Trade-offs

- A lamp's glow and its pool of light still show down the whole street, so from 90 m (120 m
  before) there is a light with no post under it.
- What is up to 4 m past the edge may still throw a shadow (`EDGE_MOVE`).

## Verification

Draws a frame, before and after, standing still under software WebGL: Medborgarplatsen by day
52 and 38, Hornstull at 22:00 67 and 59. Triangles went from 24.8 to 20.0 thousand at the first
and were about level at the second (39.6 and 40.8). Frame time on a phone is not measured.

```
pnpm check                          # 0 errors, 448 files, 4993 tests passed, 3 skipped
playwright test --grep @lean        # 12 passed
```
