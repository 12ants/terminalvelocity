# Compound junctions as one, tight forks, slip roads a lane wide, merges faded, roads tightened

Date: 2026-10-29
Branch: `claude/amazing-pasteur-0ijyiy` (open)
Worktree: none (in place)

## Scope

"Fix the road generation", following
[`2026-10-29-roads-merge-side-by-side.md`](2026-10-29-roads-merge-side-by-side.md).
I took it to mean what was still visibly wrong with the generated roads, starting at the
start of the opening ride under Värmdöleden, the first junction the player sees.
Measured with the same standalone viewer, with its shadows now set like the game's:

1. **The junction under Värmdöleden was a patchwork.** The map draws its signalled box as
   four nodes a few metres apart, joined by short one-way links. Each node got a patch in
   the style of its own highest road, so there were two shades of grey. Every link and
   approach was a square-ended ribbon with its own edge lines, and two motorway ramps ran
   in at full carriageway width.
2. **Forks paved wedges.** Two service roads parting at 25 degrees beside Värmdöleden were
   joined by a 37x20m wedge of tarmac: the junction patch's kerb curve ran 16m past the
   corner, and the side-by-side fill ran on until the kerbs were 3m apart.
3. **Every patch and fill was a pale square**, about 5% lighter than the ribbons around it.
4. **Slip roads were drawn at their class's width**, so every ramp of an interchange was a
   14m motorway carriageway. They overlapped each other and the main line for tens of
   metres where they part and meet, with their lanes and edge lines crossing.
5. **A slip road merging into a carriageway painted its lines across the carriageway's.**
6. **A median ran across a street crossing the divided road.**

Then, before any of it was committed: "tighten the roads a bit". I took that as narrowing
every drivable class, the way the major classes were narrowed on 2026-10-25 (section 8).

## 1. Compound junctions drawn as one (`joinCompoundJunctions`, `roadJunctions.ts`)

After the junctions are planned, two junction patches (three or more arms, no taper)
belong to one compound junction when a link joins them. A link is:

- one-way and at most 40m long, the box of a signalled interchange or a roundabout's
  ring; or
- two-way and at most 12m long, the offset of a staggered crossroads. A longer two-way
  link is a block of a street of its own.

Its ends must be flat, it must be drawn on the ground, and it must be neither a path nor
motorway or trunk. The motorway exclusion is from the interchange south of the start:
there, slip roads part and meet at nodes tens of metres apart all along the main line.
Covered as links, they blanked the motorway's lanes between them.

Within a cluster, chained by union-find:

- **Every patch takes one style: that of the links, the most of them by length.** The
  highest class present, the first try, painted the box motorway grey against secondary
  approaches.
- **Every road ending at any of its nodes goes under it.** That includes a pair a node took
  to carry straight on through it, which had stayed over it and drawn its markings across.
- **Each link gets a cover** 0.15m past its kerbs and 0.5m past its ends.
- **No kerb grime** (`aRoadUV.y` = 0). Inside the cluster, the pieces' edges lie over each
  other, and grime along them outlined every piece.
- **The cluster draws in a layer of its own** (`roadMeshRenderOrder(..., junction)`, at
  43.5): after every ground road and before every deck. The roads ending in it draw in
  their own classes' slots. A motorway ramp, drawn last of the ground roads, painted over
  a patch of a lower class whatever the order inside each draw call.

The box under Värmdöleden is now one paved area. Its markings stop at the mouths.

## 2. Tight noses at shallow forks (`filletRadius`)

A fillet's tangent points stand radius / tan(gap / 2) out from where the two kerb lines
meet, so at 25 degrees the usual 5.6m radius ran 25m on. The radius is now capped so that
reach is at most 6m (`MAX_FILLET_TAIL`):

- at 25 degrees between two 8m streets, the radius drops to 1.33m;
- a square corner keeps the radius it had (6 tan 45° = 6m against 5.6m).

The fork beside Värmdöleden went from 37x20m to 23.8x14.2m. The smaller curves uncover
a few mapped traffic islands that the old radius paved over: the green triangle at the
start junction is one.

## 3. Fills stop at a fork's nose (`steady`, `roadCorridors.ts`)

A station of a side-by-side fill is kept if either:

- the gap there is at most 1.2m (`GORE_GAP`), which is the paved nose of a fork; or
- the gap changes along the way by at most 0.06m per metre (`PARTING`, about 3.5
  degrees).

Two ways side by side keep their fill as before. Where two ways part or meet, the fill
now stops at the nose. Before, it ran on as a long wedge of tarmac with a notch in its end.

## 4. Medians stop at a cross street (`crossed`, `roadCorridors.ts`)

A station is dropped if the middle of its gap lies on a third way at about the same
level. On the ground that means the third way's lift is within 0.6m; between decks, its
height is within 0.6m of the slab's. So a street crossing a divided road now goes through
a gap in the median and its double line. A deck's slab still runs on over a street
passing under the bridge.

## 5. Unpainted surfaces wear like ribbons (`UNPAINTED_WEAR`, `roadStyle.ts`)

A ribbon is darkened by its wheel tracks (0.08 at their crest, about 0.3 of that on
average across it) and by kerb grime (a quarter darker over the outer 13%). Across its
width the two take about 0.055 off it on average. A patch or a fill has neither, so it was
about 5% lighter. They are now darkened evenly by that 0.055, in proportion to how little
paint they carry. A ribbon whose paint fades out (section 7) darkens the same way.

## 6. Slip roads a lane wide (`rampWidth`)

A slip road (OpenMapTiles `ramp=1`, OSM `*_link`) is one lane and its shoulders,
whatever class it links:

- 6.5m for a motorway or trunk ramp, 6m for any other (7m and 6.5m before section 8);
- never wider than its class;
- not a path: a path's ramps are the slopes up to footbridges, already a lane wide.

`WorldRoad.ramp` records it. Overpass `*_link` ways, which fell through to the 6m default,
get the same widths. Ramps are drawn on their mapped centrelines as before, so physics and
the bus route stand where they did.

## 7. A merging way's paint fades (`RoadMerge`, `roadCorridors.ts`, `threeWorld.ts`)

The corridor walk now also finds pairs of one-way ways that:

- go the same way and overlap by more than 0.8m;
- are both at grade, neither a slab;
- overlap for 6m or more. A shorter overlap is two ways brushing past at a junction,
  which the junction's patch covers.

The narrower way yields (then the shorter, then the lower id), over the stretch along it
where they overlap:

- its paint fades out over 8m entering the merge and back in over 8m leaving it, with a
  vertex of its own at each break so the fade does not stretch across a whole segment;
- it draws before the other way in their draw call (`orderRoadDrawing`'s `ribbonOrder`).

Only a ribbon on the ground fades, never a deck or a profiled road. There, physics stands
on the ribbon's own vertices, and one more would part what is drawn from what is stood on.

Of the ten merges near the start, nine have a motorway ramp yielding to Värmdöleden, to
another ramp or to a secondary road. They now read as lanes joining the main line, not as
two roads' markings drawn over each other.

## 8. Every class about a metre narrower

Each drivable class lost about a metre, in both width tables (`maplibreProvider.ts`,
`normalize.ts`). Paths (2m) and piers (3m) are as they were.

```
          motorway  trunk  primary  secondary  tertiary  residential  service  slip road
before    14        12     11       10         9.5       9            5        7 / 6.5
after     13.6      11     10       9          8.5       8            4.5      6.5 / 6
```

Residential is the Overpass table's. The tiles call most streets `minor`, a class neither
table lists, so they keep the 6m default. That is 3112 of the 23 099 ways loaded around
Sergels Torg, the most common class after paths (15 051). The tiles' own table has a
`street: 9` entry that no tile class matches; it goes to 8m with the rest, to stay in step
with residential.

- **A motorway carriageway is still three lanes.** The shader counts lanes as
  floor(width / 4.5) of an interpolated width. At exactly 13.5m the count, and every
  divider with it, would flip between two and three from one pixel to the next. A test
  keeps every marked class, one-way and two-way, at least 1% of a lane clear of a whole
  number of lanes.
- **A one-way primary or secondary paints two lanes where it painted three** (10m and 9m
  at the major paint's 3.5m spacing). Two-way, every major road still paints one lane a
  side.
- **Ways stand half a metre further apart at each kerb.** Where two overlapped by less
  than that, they now leave a gap, and the side-by-side fills join it. Within 500m of the
  start there are 89 ground fills against 86, and 15 deck fills against 13. At Sergels
  Torg it is 80 against 75 and 62 against 60.
- **One of the new gaps is inside the start junction.** It lies between a link of the
  compound junction and the opposite carriageway running into the box beside it.
  Painted as a median, its double line ran out across the box. A fill beside a link is now
  left unpainted (`RoadJunctionPlan.links`).

## Trade-offs and things left undone

- **Across draw calls, a merge cannot put the yielding way under.** A motorway ramp merging
  into a secondary road draws in the highway slot, after the secondary. Faded, it covers
  the secondary's markings with plain tarmac where they overlap. That still reads as a
  merge lane, which the two sets of lines did not.
- **A ramp of a higher class shows at a cluster's mouth.** A motorway ramp ending in a
  compound junction keeps its own lighter highway grey, up to a jagged mouth against the
  cluster's darker one.
- **One-way carriageways are still drawn at full two-way width** (see the previous log):
  only slip roads were narrowed.
- **A faded slip road loses its outer edge line along the merge** as well as its inner one.
- **Nothing reads `WorldRoad.ramp` yet** beyond the width it set.

## Verification

Before and after renders against the previous commit:

- the start junction, at 18.176857E 59.309383N, top-down and at eye height;
- the Tegelbacken interchange and Centralbron, which sections 1-7 leave as they were;
- four of the merges near the start, and the forks beside Värmdöleden.

For section 8, against this round at the old widths: the start junction and a close-up of
its box, Centralbron, Gamla Stan and Sergels Torg. The close-up is where the median line
across the box showed.

Each new test was checked against a mutation of the code it covers: dropping the fillet
cap, allowing motorway links, any length of two-way link, keeping the grime, leaving
carry-on ends over, ignoring the ribbon order, no `steady`, no `crossed` (either level),
a fade measured from the wrong origin, and a median left painted inside a compound
junction. Each fails exactly the test written for it.

Build benchmark against the previous commit (`node scripts/bench-world-build.mjs
[--location <name>] --runs 5`). The two trees were alternated twice, and each figure is
the median of builds 2-5 of both rounds:

```
              before                     after
start         860ms, worst 34.5ms        856ms, worst 35.1ms
Gamla Stan    1346ms, worst 43.8ms       1470ms, worst 48.5ms
Sergels Torg  2032ms, worst 59.9ms       2087ms, worst 74.9ms
```

Read these loosely. One tree's builds of one snapshot spread by up to 30% on this
machine, and the worst slices of the two trees overlap: at Sergels Torg 49-93ms before
and 59-106ms after. Timing every step of the two planners in both trees places none of
the worst slices in them:

- the corridor and junction planners' slowest steps are 4-17ms either way, with one
  outlier of about 30ms in each tree;
- the compound-junction pass adds 14-40ms a build, in steps of at most 8ms;
- a CPU profile over four builds at Sergels Torg gives the crossing test about 21ms a
  build and the compound-junction pass about 26ms, of which 15ms is draping the link
  covers over the ground.

```
NACKA_E2E_CHROMIUM=/opt/pw-browsers/chromium pnpm test:all   # exit 0
  lint          # clean
  typecheck     # clean
  test          # 169 files, 2103 tests passed (2086 before this round)
  test:e2e      # 26 passed (9.8m), software WebGL, NACKA_E2E_CHROMIUM set to the
                # preinstalled Chromium (the pinned headless shell is not installed here)
```

## Follow-ups

- Draw one-way carriageways at their own width beside their mapped centrelines, or move
  them apart, so a divided road's carriageways stop overlapping.
- Mirrored in `docs/TODO.md`: merges across draw calls, the ramp colour at a cluster's
  mouth.
