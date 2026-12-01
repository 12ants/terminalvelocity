# Rails you can see

Status: built 2026-11-18 on the user's "continue" (log: `logs/2026-11-18-rails.md`). The second half of "tunnels and
railroads"; tunnels are `2026-11-17-drivable-road-tunnels-design.md`.

## Intent

The user asked to **see rails; trains later**. Today every rail way in the tiles is dropped
at the provider (`NON_PHYSICAL_KINDS` in `roads/roadStyle.ts`), so the world has no
railways at all. The shipped tiles hold about 400 of them: mainline rail, the tunnelbana,
Saltsjöbanan and Lidingöbanan as light rail, trams, Roslagsbanan as narrow gauge, and one
funicular. About a third are tunnels and a seventh bridges.

## Goals

- Rail lines are drawn as track: a ballast bed, sleepers and two rails at the line's
  gauge. Tram lines are rails set into the street, with no bed.
- Where a line crosses a street at grade, the rails are set into the road; the bed and
  sleepers stop at the kerb.
- A rail bridge stands on a deck with piers, lifted over what it crosses. A road bridge
  clears the line under it.
- Where a line goes underground, it does so down a cutting to a portal, as a road tunnel
  does, and the portal's opening is dark.
- Rails are kept as a network of their own (`WorldData.railways`), separate from roads, so
  a train can run on it later.

## Non-goals

- Trains, stations, platforms, overhead wires, signals, level-crossing barriers.
- The inside of a rail tunnel. Its mouth is drawn and closed by a dark wall a body cannot
  pass, and the ground over the tunnel stays solid.
- Changes to the bus or to any road behaviour.

## Approaches considered

- **A. Rails as a collection of their own, sharing the road profile builder.** Chosen.
  `WorldData.railways` holds them. For grade separation alone, each rail way is handed to
  `buildRoadElevationProfilesJob` shaped as a road, so a rail bridge is lifted, a road
  bridge clears a line, and a rail tunnel is dug and gets its cutting and portal from the
  tunnel planner. No road consumer (routing, pavements, lamps, markings, junction patches)
  ever sees a rail way.
- **B. Rails as roads of a new kind.** Bridges, decks and profiles would come for free, but
  every road consumer would have to learn to skip them, and a train would have to pick its
  track out of the road graph. Ruled out.
- **C. Rails with heights of their own.** A second grade-separation solver that has to
  agree with the roads' at every crossing. Ruled out.

## Design

1. **Data.** `WorldRailway { id, kind, points, structure?, layer?, service? }`. The kind is
   OpenMapTiles' `subclass` (rail, subway, light_rail, tram, narrow_gauge, funicular,
   monorail, preserved), else its class. `WorldData.railways` is optional, so every
   existing fixture and the preview grid stay valid. The provider reads class `rail` and
   `transit`. The prefetch transform rounds rail points like road points.
2. **Style** (`world/rails/railStyle.ts`): gauge per kind (narrow gauge 0.891 m, otherwise
   1.435 m); a bed for every kind but tram; the corridor width the profile builder and
   the clearance tests use.
3. **Heights.** Rails join the profile build as road-shaped ways (`railAsRoad`, ids kept).
   Drivable tunnels include rail tunnels, marked `mouthOnly` for the tunnel planner: it
   plans their cuttings and portals but no tube, and closes each portal with an end wall.
4. **Geometry** (`world/rails/railGeometry.ts`):
   - the bed as a strip on the ground, or on the profile where the line leaves grade;
   - two rails per line;
   - sleepers as one instanced mesh, every 0.65 m, within the street layer's reach only;
   - bed and sleepers left out on a carriageway (a level crossing);
   - on a bridge, a deck slab under the bed, with piers (`placeBridgePiers`) and deck
     colliders (`bridgeDeckColliders`), so it can be walked across.
5. **Clearance.** The track's corridor joins the cuttings' keep-out, so no lamp, post or
   tree stands on the track.

## Testing

Unit tests for each of these:

- the provider keeping rail ways;
- style values;
- geometry: bed width, sleeper spacing, a tram without a bed, the bed stopped at a
  carriageway, and a deck on a bridge;
- the planner's mouth-only ways.

Then world tests: a rail bridge lifted over a street with its colliders, a rail tunnel's
portal and its end wall, and the track drawn. `pnpm perf:build` is measured before and
after.

## Left to the builder

Colours, sleeper size, bed thickness, and how far sleepers are drawn.
