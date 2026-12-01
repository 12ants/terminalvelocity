# The street detail follows the player instead of staying where the snapshot was built

Date: 2026-11-09
Branch: `claude/nifty-tesla-7ugf5b` (open)
Worktree: none (in place)

## Scope

"The world doesn't render fast enough when moving around, the lights and pavement
rendering etc needs to follow the player and despawn in no longer active places."

## What was wrong

A streamed snapshot was built in one piece, the street detail included, round the point
the player stood at when its build ran, and nothing of it moved until the next snapshot
replaced the whole world. The runtime restreams once the focus 420 m ahead of the player has
moved 520 m, so the player gets 520 m from that point, plus the next build's latency. The
street detail reaches the building distance (400 m with the PS2 look). So on a long drive:

- the lamps, their baked light pools, the pavements, signals, shelters, benches, post boxes,
  signs and neon stopped a few hundred metres ahead, then right ahead, and on the far side
  of 400 m from the build point there were none at all until the next world landed
  (the backlog had this as "Street detail runs out ahead of a long drive");
- everything behind stayed up, in the shadow pass, in the lamp light map, and registering
  physics props, until the same moment;
- props were only registered within 320 m of the build point, so past that a lamp post
  had no collider;
- bridge railings were drawn, and piers cast shadows, only within 400 m of it;
- the fills between a divided road's carriageways, which a pavement stops at, were planned
  only within 400 m of it, so they went missing under a player who had driven further.

## The street layer

`buildSurfacesInto` is split in two at the point where the street detail began:

- `buildSurfacesInto` still builds the ground, landuse, water, roads and their elevation
  profiles, junctions and fills, the bridge colliders, and the tree candidates, round the
  live anchor. It returns a `StreetContext`: the roads drawn, the terrain index, the
  profiles, the paved fans, the mapped and scattered trees, the railing geometries and
  piers, and the ground's fine-lattice bounds.
- `buildStreetInto` builds the street layer from that context round a point of its own,
  into a `world:street` group under the root: railings and piers, pavements, signals,
  shelters, lamps, furniture, post boxes, "no" boards, the trees (only the filter against
  the furniture and the instancing; the expensive scatter stays with the snapshot), neon,
  the lamp light map and the lamp shadows.

A full rebuild runs both and commits them together as before. Between snapshots,
`updateStreetDetail` (called by the runtime in the same four-times-a-second check as
`updateVisibleBuildings`) rebuilds the street layer alone once the player is 30% of the
street reach (120 m at 400 m) from where the committed one was asked for, and swaps it in
whole, staged like the buildings layer. The old layer and everything in it go at the swap.

It is built round a point 25% of the reach (100 m) ahead of the player, along the way they
came since the last one: the street behind someone driving on is the half nobody looks at.
A new layer reaches 500 m ahead of where it was asked for, and still 380 m ahead when the
next one is asked for, 120 m on, plus whatever that one's build takes to land.

Why these choices:

- **The trees went with the street layer.** Scattered trees are fill and give way to the
  furniture (the fix of 2026-10-18 for lamps standing in spruces). Left in the snapshot,
  a street layer built elsewhere would put its lamps inside trees planted round the old
  furniture. The scatter itself (the slow part) stays per snapshot; per street rebuild it
  is a filter, the instancing and the crown index.
- **One scheduler, one job at a time.** A street rebuild never starts while a buildings
  rebuild or a full rebuild is in flight, and `updateVisibleBuildings` lets a street rebuild
  finish rather than cancelling it. The buildings go first: their near tier has 200 m of
  reach and the street has 400.
- **Neon and the facades.** The facades leave a shop band unlettered under a neon sign, and
  are drawn against the signs of the street layer they were built with. When a street
  rebuild adds or removes a sign on a building the buildings layer draws in full, it marks
  that layer for the next check, so a band is never left blank or lettered under a sign for
  longer than one buildings rebuild. A sign on a skyline building changes nothing.
- **Railings and piers.** The railing geometry is still built once per snapshot, for its
  colliders, and kept in the context; each street layer merges the ones within its reach
  (the merge copies, so the sources are never drawn and hold nothing on the GPU). Piers are
  instanced per street layer, the near ones casting shadows.
- **The pavements are draped within the ground's own fine bounds**, saved in the context,
  not round the street layer's anchor: the ground's fine tier is where the snapshot laid it.

## Fills as far as the junctions

`planRoadCorridorsJob`'s focus was the building distance round the build point; it is now
the junction focus (the footpath reach, building distance plus the 520 m drift). A street
layer built 400 m from the snapshot's anchor would otherwise plan its pavements across a
divided road's median. At Nacka this is 2326 to 2524 slices for a full rebuild (+8%), with
the same mesh, prop and lamp counts.

## Prop ids

Generated props (lamps, signals, shelters, post boxes, trees) were named
`kind:index:x:z`, the index being the item's place in a batch kept nearest-first from the
build point. The prop layer remembers a knocked-over prop's pose by id, so a rebuild round
another point renamed the lamp and stood it back up. That happened every restream; it
would now have happened every 120 m. They are named by kind and position only, with a
suffix for a second item on the same spot.

## Trade-offs and things left undone

- A street rebuild costs about a third of a full one. Measured at Nacka with `pnpm
  perf:build` (now extended to drive three 150 m legs after each build): 222-402 ms over
  699-817 slices, worst slice 4.8-10.8 ms. At the 4 ms play budget that is about 1.5 s of
  frames, 30 m at 20 m/s. At 80 m/s (the plane) a build's latency is a whole step, so the
  layer is rebuilt back to back and by the same arithmetic is about 260 m ahead at worst;
  on a machine slower than this container's Node, less. Faster than that it lags.
- While a street rebuild runs, a near-tier change waits for it (up to that 1.5 s), and the
  skyline, which only builds when nothing else is, gets less of the frame while driving.
  Neither has been seen to matter; neither has been measured in a browser.
- The scattered trees are planted round the snapshot's anchor, so the restream that moves
  them still swaps which trees stand at a tile seam; and a tree cleared for a lamp comes
  back when that lamp is dropped behind, at most 100 m or so behind the player.
- The full rebuild still builds its street layer before swapping in, so a new snapshot's
  first frame has its lamps; carrying the old street layer over the swap would have made
  the snapshot land sooner, but against roads of another snapshot (and another elevation
  grid with Hills up).

## Verification

```
pnpm perf:build (scratch copy with an order-independent fingerprint, before and after)
  before:  2326 slices, fingerprint eb8bfc37, 798 meshes, 637 props, 366 lamps
  split:   2326 slices, fingerprint eb8bfc37 (identical: same content, same order)
  + fills: 2524 slices, fingerprint 4a3b3106, 798 meshes, 637 props, 366 lamps
  street rebuilds: 222-402 ms, 699-817 slices, worst 4.8-10.8 ms
pnpm check     # lint clean, typecheck clean, 212 files, 2570 passed, 3 skipped
pnpm test:e2e  # stopped by a 50-minute timeout after 24 of 36 tests: 18 passed (the bus
               # rides, alighting, the opening film, vehicles, load path, phone, PS2 look),
               # 1 skipped (ball form off), 5 failed in hud-mobile.spec.ts, 12 not run
```

The five `hud-mobile` failures are not this change: "1024x768 keeps desktop actions
reachable" fails the same way on `00d56c6`, the commit before it (the start menu hides the
Menu button they wait for; see `todo/testing.md`).

New tests: `threeWorld.test.ts` "the street layer follows the player" (six cases: rebuilds
ahead and drops what is behind; stays put near where it was built; keeps the old layer on
screen until the new one is finished; waits for a full rebuild; draws a far bridge's
railings once the player comes near; letters a shop band again when its sign is left
behind, checked to fail with the buildings-layer refresh switched off), and two in
`registerWorldProps.test.ts` for the prop ids.

## Follow-ups

- Measure the street rebuild's frames in a browser (`pnpm perf:baseline`, the
  `opening-bus-stream` scenario) and on a real GPU.
- Find which stages its slowest slices (up to 11 ms) are, and slice them finer if a
  capture shows them.
- The skyline could take a share of the frame during a street rebuild if a capture shows
  distant cells waiting while driving.
