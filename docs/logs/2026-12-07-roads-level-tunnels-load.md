# Streets level across on hills, tunnels kept under them, the load measured

Date: 2026-12-07
Branch: `claude/roads-level-tunnels-179662449325307` (open; continues `claude/awesome-cannon-hrbifw`)
Worktree: none (in place)

## Scope

The request: "fix all roads and bridges rendering so they are more flat and smooth and
always sits above ground and don't render weird or in a unnatural way. also try and make
the load as fast as possible." The answers to my clarifying questions:

1. What looks wrong: bumpy or wavy roads, roads under the ground, odd bridges and ramps.
2. Load speed: no visible change. Only make the build code faster.
3. Hills: reshape the ground. The road keeps a smooth line, and the ground is cut or filled
   to meet it.

Everything below was measured on real ground (Hills on Real) at Södermalm (which also
covers Västerbron and Slussen) and at Nacka, from dumps of the built world.

## 1. Streets level across (`terrain/roadGrading.ts`)

Measured first, as the share of minor-street samples whose cross-fall (the height change
across the carriageway) is over 6%:

| | before | after |
| --- | --- | --- |
| Södermalm, whole snapshot | 11.3% | 7.8% |
| Södermalm, inner 8 m grid | 15.7% (max 28%) | 1.9% (max under 10%) |
| Nacka, whole snapshot | 9.6% | 5.7% |
| Nacka, inner grid | 9.9% | 5.6% |
| Streets with no neighbour in reach | 8.9% | about 1.5% |

What caused it, and what changed:

- **Two streets a block apart fought over the nodes between them.** On the 16 m grid a
  minor street's swath reaches one or two cells either side, so a node halfway between two
  parallel streets at different heights got the weighted average of both. Each street
  then had its kerb side pulled toward the other's level, so it tilted across. The last
  tier, minor streets, now shares a node by inverse distance to the fourth power
  (`NEAREST_POWER`, with `NEAREST_SOFTEN` so a node under a road doesn't divide by zero).
  The nearer street effectively takes the node, and both stay level. Motorways and major
  roads keep the plain weights, because their wide swaths are meant to blend at a
  junction. A unit test puts streets at z=3 and z=37 on a 20% hillside; before the change
  their cross-fall was 0.45 and over.
- **The flat core was capped by the tier's shift limit.** A node right under a road could
  move only `maxShift` (4 m for a street). On a steep side street that is less than the
  ground's rise across the carriageway, so the road was left sloping sideways. A node at
  full weight (`peakWeight >= 1`) is now allowed `FLAT_MAX_SHIFT` (8 m) and is claimed
  against lower tiers. The blend band keeps the tier's limit, so the shoulder still eases
  out. The cliff test now allows 8 m inside the carriageway plus three quarters of a cell,
  and 4 m outside it.
- **One pass graded against the ungraded ground.** A tier's profile came from the natural
  ground. Where its own neighbours then moved that ground, the result no longer matched the
  profile. Each tier now runs `PASSES_PER_TIER` = 2 passes. The second pass re-profiles
  from the first pass's ground (a snapshot sampler) and grades again from the saved
  pre-tier state, so grading doesn't compound.
- Targets are interpolated along the profile, at about one sample per cell, instead of
  taken from the nearest resampled point.

Cost: grading went from 110 to 125 ms at Nacka and from 253 to 274 ms at Södermalm (Node,
one snapshot). That is about neutral against a build of several seconds.

## 2. Tunnels laid on the hill (`roads/roadElevationProfile.ts`)

A tunnel's datum is the straight line between its portals. Under a hill that rises far
above that line, the profile's dug depth was measured against the datum, not the ground.
`drapeRoadPolyline` then saw a vertex that wasn't dug relative to its baseline and draped
it onto the real ground. That ground was the hilltop. So at Södermalm, stretches of five
tubes (235383890, 9681727700, 346488010, 5861203142, 1518849802) ran at grade over the
hill. Their walls and roof stood along a street as a cream wall, with 7 to 13 m jumps
where the profile dropped back underground.

The baselines passed to the drape are now the higher of the datum and the ground for a way
that may dig. A vertex under a hill counts as dug and keeps its profile height. The test
"keeps a tube under a hill that rises far over the line between its portals" uses a 440 m
tube with a 30 m hill between the portals. The old code put the middle at 40.03, on the
hilltop; it is now under the hill by more than `TUNNEL_DEPTH`.

## 3. The load, measured, not changed

Opening load at Nacka under SwiftShader, warm cache, from the
`terminalvelocity:load:*` marks:

| mark | time |
| --- | --- |
| start | 0.8 s |
| data | 2.1 s |
| ground | 2.6 s |
| built | 7.8 s |
| curtain gone | about 11.3 s |

Node bench (`perf:build`-style, flat world): first build 4128 ms, third 2035 ms. The
fingerprint was unchanged by this work (4bc93115).

A CPU profile of the build in Node, over 15.3 s of samples:

- Inclusive time: `buildSurfacesInto` 6.4 s; `closedSurfaceJob` and `planRoadSurfaceJob`
  about 1.4 to 1.5 s each; `triangulateOnGroundJob` 1.4 s; `planDeckSheetsJob` 0.75 s;
  door paving 0.7 s.
- Self time: Clipper about 1.5 s, GC 2.9 s.

No safe quick win came out of this. The time is spread over polygon clipping and
allocation across many surface jobs, not one hot loop. Each change I could make to them
alters the geometry, and the "no visible change" answer rules that out. The ways forward
are in `docs/todo/loading-and-streaming.md`.

## Trade-offs and things left undone

- **Bridges and ramps, measured but not fixed:**
  - **The Västerbron north end** (around -8338, 22, -1402): the deck sheet looks crumpled.
    The two carriageways (282748372 and 497784952) have grade kinks of 0.06 to 0.09 at
    points that don't line up, and `bridgeDecks.ts` blends both into one sheet.
  - **The deck joint at (-8241, 13, -1087)**: two deck pieces overlap 0.5 m apart in
    height, and the parapets there are broken up.
  - The fix belongs in how deck sheets blend heights across ways. That is too large a
    change for this pass without a look on a GPU.
- **Slussen**: a steep ground triangle (about 2 to 12 m across one 16 m cell). Some portal
  headwalls stand above the ground (portal 57883492's ceiling is at 10.1 m, against ground
  at 7.9 to 9.5 m). Six portals within 50 m sit at different floor heights. Recorded in
  `docs/todo/tunnels-and-rails.md`.
- **Most of a snapshot is on the 16 m grid.** Only about 336 m around the centre is on 8 m.
  A two-lane street is narrower than one coarse cell, so the 7.8% left at Södermalm is
  mostly the grid, not the grading.
- **Nearest-wins only applies to minor streets.** For major roads it would break the
  shared swath at their junctions.
- The tunnel wall colour question from the previous session is still open, and the colour
  is unchanged.

## Verification

```
pnpm check      # lint clean, typecheck clean, 314 files, 3685 passed, 3 skipped (rebased on main with #18)
pnpm test:lean  # the same Vitest counts, then 10 @lean specs passed (10.1 min)
```

Plus dumps of the built world at Södermalm and Nacka, before and after, with the
cross-fall and tunnel figures above. I also viewed captures at the Söder tunnels and at
Västerbron under SwiftShader.

## Follow-ups

- Blend bridge deck sheets per carriageway, or smooth the kinks before blending
  (Västerbron).
- Move surface planning and Clipper work into a Web Worker, and cache per-tile surface
  outlines across snapshots (load).
- Slussen's portal headwalls and the steep cell under them.
