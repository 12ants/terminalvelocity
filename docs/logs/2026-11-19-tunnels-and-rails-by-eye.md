# Tunnels and rails looked at in a browser, and what that turned up

Date: 2026-11-19
Branch: `ccr-ae5208e5-937kw2` (open, PR #27)
Worktree: none (in place)

## Scope

The user's "continue" after the tunnels-and-rails PR. Three things left open by the PR had
never been looked at by eye:

1. the inside of a road tube;
2. any tunnel mouth with Hills set to Real (the design asked for the depth at real portals to
   be measured, and the cap relaxed near a portal if it read more than about 2 m too deep);
3. what the rails look like.

Each was screenshotted with headless Chromium on the shipped tiles, and what was wrong was
fixed.

## How the screenshots were taken

The free camera cannot be steered into a tube, so the dev-only tunnel bridge
(`game/tunnelDebugBridge.ts`, `?dev=1` only) gained what a script needs to put the walker
somewhere and look:

- `standIn(x, y, z, heading)` sets the walker down on the ground under `y`;
- `tubes()` now gives each tube's heading;
- `ends()` lists portals and end walls;
- `terrainAt(x, z)` is the terrain model alone, with no road dug into it.

The scratch script resumed on foot at the start, stood the walker in a tube or in a cutting,
and captured the chase camera.

## A walker in a tube was lifted onto the hill over it

The first shot inside a tube found the walker at y −6, and 7 s later at y 0, on the ground
over the tube. Moving the walker 600 m restreamed the world. `regroundAfter` then
re-settled it with `settleOnSurface(x, z)`, which asks from infinitely high and gets the
highest surface there: the hill over a tube, or the deck of a road bridge over a street.

`game/player/reground.ts` (`regroundFeetY`) now asks from the walker's own height over the
new terrain. The same move carries a walker on the ground onto new ground when the hills
change, as before. The `@lean` tunnel spec now stands the walker in a real tube and checks it
is still on the road 12 s later. With the old line put back, the spec fails with the walker
6 m up.

## The inside of a tube

It reads as a tunnel: pale walls, a dark ceiling, a row of lights. Three things were wrong.

- **The road was black** (RGB 16 against walls at 214). The tube's road tint, written as the
  sRGB colour `0xc9c1ad`, is about 0.55 in linear light. The sun and sky light an open road
  at noon at about 0.85 of its colour (`shadeSurface`: sky 1.1 plus sun 2.6 × 0.74, over π).
  So the tube's road was about two thirds as bright as an open road, and tone mapping
  pushed it to near black. It is now `[0.9, 0.86, 0.74]` in linear light, and a test holds
  it within 0.9 to 1.2 of the noon value.
- **The dirt band at the foot of the walls did not show.** The band was meant to be 1.2 m
  tall (`DIRT_BAND`), but one quad ran from the foot to the top of the wall, so the shade
  faded over 5 m. The band is now a quad of its own.
- **The lights crossed the road.** Each fitting was a box along world z. The planner now
  gives each light the road's heading.

## Tunnel mouths with Hills on Real

Measured at all 26 portals round the start: how far the road lies under the terrain model at
0, 10, 20, 40 and 60 m out from the mouth.

At a hillside mouth (portals 2 and 3, an unnamed minor road under a hill about 13 m high),
the land falls 5 m in the 20 m in front of the mouth, then runs level at 42.4 m. The road
stayed 3.5 m under that level ground for 60 m, and fell away from the mouth instead of
rising.

The terrain model was not the cause, as the design had guessed. The profile builder limits
a ramp to 6% over the ground, not in world heights. So the street out of the mouth could
only climb 6% more than the ground, and on falling ground it carried the full dig out under
the plain. With real elevation, an approach (a street the dig spread into, not the tunnel
itself) may now also climb at 6% in world heights, whichever gets it out sooner
(`erodedCap` in `roadElevationProfile.ts`).

- **Can only get shallower.** The approach is never dug deeper than before.
- **Flat world unchanged.** Without elevation nothing changes, byte for byte.
- **Rising ground.** Where the land rises away from the mouth, the over-the-ground ramp still
  wins. A test holds this: the world-heights ramp alone would cut deeper all the way up.

After the change, portal 2's approach is 1.9 m under at 10 m out, 0.4 m at 20 m, and at grade
beyond. Portal 3's is 1.4 m under at 10 m and at grade from 20 m. Mouths on level ground keep
their full 6% ramp. Four of the 26 portals went: shallow covered stretches on those approaches
that are no longer dug.

The first fixture had two-vertex streets and passed before the fix. The slope limit only acts
at vertices, and a 150 m street with no vertex between its ends has nowhere to act. The
fixture now has a vertex every 5 m, as a mapped street does, and fails without the fix.

### The cutting floor covered the road

The same shot showed a jagged dark strip down the road in the cutting. Tinted red for one
shot, the floor covered most of the road. The floor runs straight between stations 2 m apart,
3 cm under the profile. With real elevation the road surface is cut onto the elevation grid,
and at the concave foot of a hill it sags under that line. The floor is now laid on the
shoulders only, from 0.3 m inside the road's edge to the wall. Under the road there is none.

## Rails

Beside the mainline about 400 m from the start, the track reads as track: sleepers evenly
spaced, two rails with a light running edge, a ballast bed, and a second track beyond. One
track's rails and sleepers stop about 15 m ahead of the walker. That is the mapped line
ending: a yard siding (OSM feature 2014243130) whose way ends at (32, 403).

## Trade-offs and things left undone

- **On real ground, a body stands 5 to 16 cm over the drawn road in a dug approach.** Physics
  takes the profile straight between its points, while the drawn road follows the elevation
  grid's bends (measured at portal 2's approach). This comes from how any raised or dug road
  is drawn over real ground, not from tunnels, and is in the todo.
- **The approach rule only ever relaxes.** It does not dig a cutting the terrain model shows
  and the old rule did not.
- **The screenshots are not in the repo.** They are in the session.

## Verification

```
pnpm check      # lint and typecheck clean; 232 files, 2720 tests passed, 3 skipped
pnpm test:lean  # check again, then all 6 @lean specs passed (4.3 min); the tube spec
                # (47.8 s) now includes the 12 s stand in a real tube
playwright test e2e/tunnels.spec.ts --grep "stands a body"
                # with the old reground line put back: failed, the walker 6 m up
```

The full browser suite (`pnpm test:e2e`) was not run.

## Follow-ups

- The physics and drawn-road gap on real ground: in `todo/tunnels-and-rails.md`.
- Trains, still left for later as the user asked.
