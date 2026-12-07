# Underground junctions: one tube inside, one roof, no railing in the road

Date: 2026-12-07
Branch: `claude/underground-junctions-179661205916141` (open)
Worktree: none (in place)

## Scope

Continued from the structure seams work
([log](2026-12-07-tunnel-portal-seams.md)), whose one gap left was the underground
junctions in `todo/tunnels-and-rails.md`:

1. walls inside an underground junction that read differently from the tube round them;
2. two tubes' ceilings overlapping at one height, which can flicker;
3. a railing standing in the road inside one junction (Slussen, -6160, -1235).

## What the junction turned out to be

I captured the junction at Slussen again in the browser, with a throwaway dev hook that
named the mesh each ray from the camera hit, and dumped the browser's tunnel plan (real
ground; the Node build is flat and plans this junction differently).

- Four ways mapped as `bridge` run down into cuttings (`57883492`, `2337610642`,
  `231612972`, `80496060`). Just past their portals, their cuttings run on under the
  ceiling of the curved tube `231612842`, which crosses in front of the two long tubes.
- **The earlier note had the colours the wrong way round.** The light walls in the old
  captures are the tube's own walls: 216, 213, 208 RGB, which is their cream
  (`0xd9d4c4`) at the tube's light, not overexposure. The cutting walls under the curved
  tube's ceiling were the dark panels between them, at 44, 50, 48 in its shadow. They are
  sunlit concrete, shaded only where the shadow map reaches, so the junction was a patchwork
  of the two.
- The railing was the parapet of one of those bridge-tagged ways: a tagged bridge is
  railed along its whole span (`railsWholeSpan`), and nothing stopped it where its road
  dips into a cutting.
- The "island" with a slab edge in the middle of the junction is road surface: the
  bridge-tagged ways meet the junction 1.8 to 2.5 m higher than the curved tube's floor.
  That is the road profiles disagreeing (left undone, below).

## 1. A cutting's wall under another tube is a tube wall

`tunnelPlan.ts` builds a grid of every tube run's centreline (`TubeSegment`, at the
footprint's 8 m step), and a cutting's wall point asks `tubeCeilingOver` whether another
way's tube roofs it. That means it lies inside that tube's walls, and the two roads are
within a headroom of each other in height: a tube a storey over or under does not count.
Such a point's wall is `kind: 'tube'`, so it is drawn in the tube's own light and gets no
parapet. Its top is that tube's ceiling rather than the ground, which was above the
ceiling. A wall line now splits where its kind changes, and the two lines share the point
where they meet, so no slit opens between them.

A tube's segments are butt-ended, a few centimetres in from each end, so a cutting that
runs on from a tube's own portal starts outside the tube.

## 2. One roof over a junction

`tunnelGeometry.ts` gives way where two ceilings overlap: a vertex of a ceiling that lies
under an earlier ceiling of another road at the same height (`CEILING_JOIN_BAND`, 1 m) is
drawn `CEILING_YIELD` (8 cm) lower. Lowered, it only covers the top of its own walls;
raised, it would have opened a slit over them. Of any two, only the later one moves, so
the depth test always picks the same surface. Points within 25 cm of a ceiling's end do
not count, so two ways meeting end to end share their line across the roof without a step.
This is drawing only: the plan's heights, and the colliders built from them, are
unchanged.

## 3. No railing down in a tunnel

`roadRailingSections` takes a `dug(x, y, z)` test, and drops a section with either foot in
a tunnel's footprint (`TunnelFootprints.at`) within `RAILING_DUG_BAND` (1.5 m) of that
tunnel's floor. A deck crossing over a cutting stands a headroom higher and keeps its
railing.

## Trade-offs and things left undone

- **The tube's walls are a light cream**, and inside a junction lit by several portals'
  entrance zones they read almost white against the dark ceiling and road. That is the
  wall colour, not a lighting fault. Darkening it changes every tunnel, so it is not done
  here.
- **The bridge-tagged ways at Slussen meet the junction 1.8 to 2.5 m above the tube
  floor**, so a slab edge stands in the junction, and their walls cross the curved tube's
  carriageway (they are not opened: `JOIN_HEIGHT` is 0.5 m, so that a ramp splitting off
  keeps a wall between the two levels). This is the profile builder's to fix.
- **A cutting's floor under another tube stays a cutting floor** (lit by the scene). It is
  dark asphalt either way, and floors are planned per run.
- The ceiling flicker was not seen in a still frame; the yield is checked by a unit test.

## Verification

```
pnpm check      # lint and tsc clean; Vitest 313 files, 3674 passed, 3 skipped
pnpm test:lean  # check as above, then the @lean Playwright slice: 10 passed (8.7m)
pnpm perf:build -- --location "Gamla Stan" --runs 3
                # before: builds 4890/4454/3555 ms, 6363/6361/6361 slices, worst 78/73/44 ms
                # after:  builds 5165/4136/4371 ms, 6366/6365/6365 slices, worst 63/64/46 ms
                # within this machine's run-to-run noise; 2 to 4 more slices from the yields
```

Browser, Slussen (-6152, -1235), the view inside the long tubes toward the junction:
before, the two panels either side of the island were 44, 50, 48 RGB; after, they are
217, 214, 209 like the tube walls round them. The railing on the island in the seams
session's capture is gone in both of today's, which loaded after the railing change. Rays from the camera hit `world:tunnel-walls` where they hit
`world:tunnel-cutting-walls` before.

## Follow-ups

- Road profiles at an underground junction: bridge-tagged ways that dip into a tunnel
  meet it at their own height, metres off the tube's floor.
- Whether the tube walls should be darker than the cream they are.
