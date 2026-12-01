# Spawn and play anywhere in the world, from an origin of its own

Date: 2026-11-17
Branch: `ccr-bab3c959-fxzdmw` (open)
Worktree: none (in place)

## Scope

"Make it possible to spawn and play anywhere in the world." Asked what the player wants
to do once far from Stockholm, the answer was to go ahead, so the calls below are mine:

1. Start anywhere on the globe from the title screen's MAP, and teleport anywhere from the
   map in play.
2. Keep greater Stockholm exactly as it was.
3. Do it by choosing the coordinate origin once per page and reloading for a far jump,
   rather than moving the origin under a running world.

## What was wrong

The maps already took a click anywhere, and both data sources (openfreemap's planet
vector tiles, Mapterhorn's elevation) cover the planet. But every LocalPoint was measured
from `START_LOCATION` in Nacka, and the flat frame (`world/geo.ts`) is only good near its
origin:

- East-west distances are scaled by the origin's cosine of latitude, so a far place at
  another latitude is squeezed or stretched: Tokyo, measured from Nacka, came out over a
  third too narrow.
- Coordinates in the millions of metres leave a float32 vertex half a metre to land on.

Checked on the old code before changing it: from the title, MAP to Nacka, then the dev
bridge's teleport to Shibuya. The walker stood at (6,904,692; 2,632,693), its body torn
into loose triangles, and after 30 seconds no world had loaded round it.

## The origin, per page (`game/worldOrigin.ts`)

`WORLD_ORIGIN` is read once, when the module is first evaluated, from the resume a load or
a far jump leaves in localStorage (`nacka.resume.v1`). `originFor(place)` is
`START_LOCATION` itself when the place is within `ORIGIN_REACH_METERS` (50 km) of it, and
the place otherwise. Reading it at module evaluation is deliberate: `PHONE_PICKUP_POINT`
and the story's places are converted at module scope, and nothing can ask for a LocalPoint
before the module that defines the frame has been evaluated.

Why 50 km: north or south of home at Stockholm's latitude the squeeze there is about 1.3%,
and a float32 vertex still lands within 4 mm. It takes in all of greater Stockholm from
Nacka, Arlanda (41 km) included, so the shipped precomputed area, the opening ride, the
stamina save and every existing test keep the frame they were made in, to the bit.

`isFarFrom` and `originFor` measure on the great circle (`geo.greatCircleMeters`, new),
not the flat frame, which is the thing being judged.

Every frame conversion in `src/` now uses `WORLD_ORIGIN` (the runtime's loads, streaming,
teleport and `getPlayerLngLat`; the bus corridor; the bus planner's line; random spawns;
the story's places and phone). `START_LOCATION` is left only where it means Nacka: the
opening ride and the stamina save's scope. `ORIGIN_NAME` replaces `START_LOCATION_NAME`
as the HUD's name for a spot no street names: Nacka at home, coordinates anywhere else.

## The far jump (App.tsx)

`jumpFar` writes a resume (place, the hour now, and the vehicle to arrive in) and reloads.
The resume already did the rest of a load's arrival: it skips the title and sets the
player down once the world is up. It gained an optional `vehicle`, boarded with
`boardNewVehicle` right after that teleport, the same order MAP's DRIVE and FLY use, so the
vehicle is parked where the player lands. The title map passes the vehicle of the start
picked (`START_MODE_VEHICLE`); the map in play passes the one the player is in, if any.

A far jump is refused on the bus, like a teleport: the ride holds the player for exactly
the stretch the mode reads 'bus', and a reload would end it as surely. Nothing else is
checked, because the reload throws the running world away whatever state it was in. The
story is written as it changes and the settings and stamina flush on pagehide, so nothing
of progress is left behind.

Also, the map in play now opens where the player is. It used to open on `START_LOCATION`,
which was a few kilometres off at worst and is now possibly a continent.

## The stamina save stays home's

Item ids are squares of the origin's frame, so the save is scoped to its origin and one
from another scope is dropped whole. With one save and many origins, the first pickup
abroad would have overwritten the collection at home. So the save is always home's:
away, a session starts with the save's maximum and an empty collection
(`staminaForSession`), the running throttle writes nothing, and a slot saved away stores
home's save as it stands rather than the session's.

## The date line

`lngLatToLocal` and `localToLngLat` bring a longitude difference into -180..180, so a tile
just over the line from an origin in Fiji lands a few kilometres east rather than on the
far side of the planet. Values already inside the range are returned untouched rather than
run through a modulo, so frames that never come near the line keep their coordinates to
the last bit (a test pins the Stockholm frame to the old formula with `toEqual`).

## Trade-offs and things left undone

All in `docs/todo/play.md`, "Playing away from Stockholm". The ones a player will notice:
no place search on the map; open sea gets the preview grid's made-up city; a long drive or
flight away from the origin is not re-origined until the next far teleport; the stamina
picked up abroad is not kept; reloading away from home goes back to the title in Nacka,
as any reload always did.

Not changed: the opening ride, the story and the phone are Stockholm's and stay there. The
runtime's own `teleportTo` still takes a far place in the old way (the dev bridge reaches
it); App never sends it one.

## Verification

```
pnpm check                         # lint, tsc clean; Vitest 222 files, 2609 passed, 3 skipped
pnpm exec playwright test e2e/far-start.spec.ts --trace off   # 1 passed (52s)
pnpm test:lean                     # check as above, then @lean: 4 passed (2.7m)
```

New unit tests: `tests/game/worldOrigin.test.ts` (17: origin choice, reach, boot, name),
`tests/world/geo.test.ts` (+8: great-circle distance, date line, the Stockholm frame
unchanged), `tests/game/saveGame.test.ts` (+3: resume with a vehicle),
`tests/game/player/staminaSave.test.ts` (+2), `tests/App.test.tsx` (+7: far picks from the
title and from play reload with the right resume, a near pick still teleports, the bus
refuses, the map opens on the player, a resume boards its vehicle).

`e2e/far-start.spec.ts` boots with a far jump's resume for Place de la Concorde with a
sedan, checks the page plays from Paris at the wheel beside the origin, then takes the map
in play's Gamla Stan preset home: a reload onto the home origin, the player 6 km west of
it. Not `@lean`, since it fetches Paris over the network.

Browser (dev server, SwiftShader), booted with a far jump's resume: Paris in a sedan, world
up in 10 s, 13 openfreemap tiles; Shibuya on foot among the towers in 12 s; Rio in a
helicopter, named `22.971°S 43.182°W`; the mid-Atlantic (40N 30W), the preview grid city.

## Follow-ups

- Place search on the map.
- Water rather than the preview grid where the sea is.
- Re-origin during play, if long flights abroad turn out to matter.
