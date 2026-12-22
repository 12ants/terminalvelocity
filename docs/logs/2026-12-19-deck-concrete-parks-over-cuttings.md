# Bridge decks drawn in concrete, and parks no longer laid over cuttings

Date: 2026-12-19
Branch: `claude/jolly-tesla-vsvpjb` (open)
Worktree: none (in place)

## Scope

"Improve roads, bridges and tunnels where possible, using lots of screenshots to identify
problems", with no clarifying questions. The screenshots were taken in Playwright's
Chromium under software WebGL, with the free camera stood at fixed poses round Slussen,
Skanstull, Gullmarsplan, Gamla stan, Danvikstull, the Nacka start, Tegelbacken and
Norrtull, at noon and at 22:00. Where a picture showed something odd, a ray was cast from
that pixel into the scene to name the mesh it hit, and a Node build of the place (the road
survey's harness) was probed to find why.

1. Deck walls and undersides were black.
2. Railings stood loose on lawns and plazas at Slussen: a cutting's parapets with a park
   drawn over the trench.
3. With (1) fixed, deck concrete glowed cream at night.

## 1. Deck walls and undersides in concrete

From under every overpass the deck was a black lid. A ribbon deck's walls and soffit took
the road's own asphalt colour; a deck sheet's took 1.85 and 2.6 times the asphalt
(`DECK_SIDE_SHADE`, `DECK_UNDERSIDE_SHADE`), still near black. Both were lit only by the
hemisphere's ground colour, a dark olive by day. The road shader now draws every face
whose geometric normal does not look up (`1 - smoothstep(0.3, 0.6, normal.y)`) in
`DECK_CONCRETE_COLOR` (0x9d988c), with a little grain. It adds a share of the sun thrown
back up by the ground (`DECK_GROUND_BOUNCE`, 0.22, an albedo of grass and paving in the
sun), greyed so the low December sun does not tint the soffit orange.

Told by the normal rather than by an attribute, so the ribbon builder's walls and the
sheet builder's slab both get it without either marking its faces. The sheet's shade
constants went: nothing reads them now. A pier's timber keeps its boards (`uPlanks`), and
nothing in a tube is touched. Ground roads, paint and pavements all look up, the steepest
ramp with a normal over 0.94.

The rail viaduct's deck and the piers are standard materials, already concrete coloured;
they stay lit as the scene lights them, a little darker than a road deck's soffit beside
them (Skanstull).

## 2. Parks laid over cuttings

At Slussen black railings stood on a lawn with nothing between them. A ray from those
pixels hit `world:tunnel-parapets`; one between them hit a landuse mesh at 7.2 m with the
rail bed under it at 4.3 m. A Node build of Slussen showed the spot inside the tunnel
plan's cuttings, and the park polygon cut by `subtractCutsFromArea` to two pieces, neither
covering it, yet the drawn landuse still did.

A cutting wholly inside a park leaves the park a **hole**, and a park's mound is built
from its outline alone (`parkGeometryParts`: the cap's triangulation is given no holes,
`interiorCells` fills every lattice cell inside the outline, and the banks run round the
outline only). The ground mesh under it had been opened; the lawn was laid back over it.

`subtractCutsFromArea` takes `withoutHoles`, which the park loop passes: each piece with a
hole is halved across the hole, at the middle of its width, until none is left. A line
through a hole opens it into a notch on each side. The halves are differences, not
intersections, so nothing is cleaned and they meet the uncut ground vertex for vertex.
Water keeps its holes, because it draws islands, and splitting it would draw a shore
along each split.

How common: over the road survey's 16 named places, 113 landuse polygons had 428 holes cut
by cuttings (Sergels torg 72, Tegelbacken 76, Norrtull 80; none round the start).

## 3. Deck concrete at night

The night fill (`LAMP_FILL_COLOR` at 2.3) is a grade so asphalt reads at night, and it is
added to every face alike. On concrete ten times as pale it lit a soffit and the deck walls
cream at midnight, the brightest things in the street. It is taken off the faces that do
not look up. `nightStreetLight` facing down is the fill alone, since the pools are
weighted by facing. The baked lamp pools still light a wall by how it faces them, and the
night sky's ambient stays.

## Trade-offs and things left undone

- A park that a cutting crosses now has its own map holes opened too, where before a
  park's holes were never drawn. Only those parks change; an uncut park still ignores
  its holes.
- **Gullmarsplan**: a pier of an upper deck stands through a lower deck. The lower deck
  stands where the stacked decks' profiles put it, known wrong (`todo/elevation.md`);
  not touched.
- **Slussen**: a building's facade stands in a road at grade where it runs under the
  building (the building passages follow-up in `todo/tunnels-and-rails.md`).
- The screenshot views are framed from the camera alone, and at Tegelbacken and Norrtull
  the framing missed the interchanges: those places were only checked for opened
  cuttings, not looked at closely.

## Verification

Screenshots, before and after, at the same poses: under Skanstullsbron and beside the
Danvikstull deck at noon (black slab, then concrete), the Slussen rail cutting at noon (a
lawn with parapets, then the open trench with its track and road), and under the start's
motorway deck at 22:00 (cream soffit, then dark).

```
pnpm check            # lint 0 errors (232 warnings), tsc clean, 343 files, 4067 passed, 3 skipped
pnpm road:survey -- named
                      # totals identical to main: junctions 729, offGrade 11, steep 25,
                      # short 29, bumps 78, warps 88
pnpm perf:build       # builds 2093/1533/1288 ms (main 2159/1485/1151), worst slice
                      # 30.2/14.6/10.1 ms (main 28.5/16.6/9.0); fingerprint e01b6036
                      # (main 0fca2a62: a deck sheet's walls now carry the road's own shade)
pnpm test:lean        # check again, then the @lean Playwright slice: 11 of 11 passed (7.1 min)
```

## Follow-ups

- The rail viaduct's deck could take the same ground bounce, so the two decks side by
  side at Skanstull match.
