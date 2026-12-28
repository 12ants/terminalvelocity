# Small fences round the parks

Date: 2026-12-28
Branch: `claude/project-thread-o3hbqn` (open)
Worktree: none (in place)

## Scope

leonel: "put a small fence around parks". (The football pitch lines in the same message are
another change.)

Read as: what the map calls a park, not every lawn, garden or meadow, and not the national park,
whose border runs through the city. "Small" as knee high: 60 cm, two dark green rails on thin
posts, as the city's own parks have.

## Where it runs (`src/world/props/parkFences.ts`)

The map draws a park to whatever lies beside it, often under the pavements, which this world lays
wider than the real ones. So the streets and their pavements are cut out of the park first, and
the fence runs half a metre inside what is left. Then, a 2.4 m section at a time, it is open:

- where any way crosses the line. Footpaths count though they are not drawn by default: it is
  still where people go in. One that runs *along* the edge does not open it;
- between two parks that touch, which is also what a park cut at a tile's seam looks like;
- every 48 m regardless, for a park the map gives no paths.

It gives way to lamps, benches, doors, water, houses and tracks, and the scattered trees give way
to it. No park under 400 m², nor a green strip under 8 m wide between two carriageways, where two
fences three metres apart looked like a cattle run (Karlavägen).

## Going through it

A section is a prop. On foot it is stepped over (it is under `mantleHeight`); a car takes it
along at walking pace and it is gone after ten seconds, as everything knocked over is.

## Cost

One instanced batch, so one draw call, 28 triangles a section, drawn to 60 m as benches are. At
most 500 sections. It casts no shadow: its rails are thinner than a texel of the shadow map.

A park's fence is planned the first time a street layer comes near it and kept for the snapshot.
The longest stretch without a yield, over all parks at seven places in town, went from 33 ms to
10 ms by slicing the grid of ways and by widening each street as one strip, not one a segment.

## Trade-offs and things left undone

- Not measured on a phone.
- Holes in a park (a school yard inside it) get no fence.
- A horse is stopped by a section it does not jump or break; not tried.

## Verification

```
pnpm lint                           # 0 errors
pnpm typecheck                      # clean
pnpm test                           # 480 files; 5293 passed, 3 skipped, 1 failed: the new world
                                    # test called a method that does not exist. Fixed, re-run
                                    # alone: passed
playwright test --grep @lean        # 13 passed
```

Looked at in the running game at Vitabergsparken (18.0890, 59.3127) and Humlegården
(18.0745, 59.3386).
