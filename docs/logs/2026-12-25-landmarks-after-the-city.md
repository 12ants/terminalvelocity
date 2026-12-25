# Landmarks after the city

Date: 2026-12-25
Branch: `claude/project-thread-xwhsd5` (open)
Worktree: none (in place)

## Scope

"Improve initial load time (don't load in landmarks so early)." Landmarks read as Mapbox's 3D
models (`src/world/landmarks/`).

## What they cost a load

Their tiles were asked for the moment the map data was in, behind the loading curtain. Up to 16
were downloaded and parsed on the thread the ground and roads were being built on, and each one
that arrived had the buildings under it suppressed, the colliders made again and the skyline
thrown away.

## Now

- `LandmarkLayer.setHeld`: the runtime holds the layer from the start of a first load, a new
  game or a teleport until the world has stood finished for 1.5 s (`LANDMARK_SETTLE_MS`), or for
  20 s after it became playable if it never rests. A plain building stands there until then.
- An area's landmarks go in together once the last of its tiles is in: one rebuild, not one a
  tile. The same goes for the ones that stream in on the way.
- `landmarkTilesWithin` asks only for the tiles that reach into the area, 8 or 9 rather than 16.

## A saved place was loaded second

A resume (LOAD GAME, a far jump) started at the origin: Nacka was fetched and built in full
behind the curtain, then the player was teleported and the saved place's world built after it.
`startPlace` is now the resume's place, so its world is the first one. The teleport that
follows stays: it sets the player and any vehicle down, and streams nothing as the world is
already there. The intro's surface bake is no longer downloaded for a place it does not cover.

## Trade-offs and things left undone

- A landmark in view at the start takes the place of a plain building some seconds after the
  game opens.
- One tile that is slow to answer holds back the rest of its area's.
- The rest of a first load is the ground, the roads and the shader warm-up, which the opening
  view needs. Unchanged.

## Verification

First load of the release build, processor slowed four times, drawing stubbed, two runs each.
Mapbox cannot be reached from here: every tile was answered after 250 ms with the same 1.8 MB
stand-in model of five buildings, so real tiles will cost more or less than this.

| | Before | After | Landmarks off |
| --- | --- | --- | --- |
| Title: ground shown | 8.6, 8.1 s | 5.7, 5.7 s | 6.3 s |
| Title: world built | 14.8, 14.4 s | 11.8, 12.4 s | 12.1 s |
| Origin (Nacka): ground shown | 8.6, 9.5 s | 5.4, 6.0 s | 5.8 s |
| Origin (Nacka): world built | 19.3, 20.6 s | 16.4, 18.4 s | 17.2 s |

A saved place (18.0686, 59.3293), time until its own world stood built,
one run each: 46.4 to 30.2 s slowed four times, 25.8 to 17.0 s at full speed. Its
ground came in at 30.2 before and 14.9 s after. The player ends at the same point and height
as before, on foot, and a resume with a vehicle still ends at the wheel.

Afterwards all 40 and 45 stand-ins came in, with one rebuild of the buildings.

```
pnpm lint       # 0 errors, 372 warnings
pnpm typecheck  # clean
pnpm test       # 414 files, 4,703 passed, 3 skipped
@lean           # 11 passed
```

The full Playwright suite was not run. Of the specs outside `@lean` that resume at a place,
`far-start`, `trafficRiderFit` and the tunnels' "gets off a ridden train" fail here, and fail
the same way on `main` without this change: the first cannot reach its tiles from the sandbox,
the rider's feet sit 5 cm too low, and the train stops again at the station it left (it passed
once in three runs on `main`).

## Follow-ups

- The rider's seat and the train that stops twice at one station, both above.
