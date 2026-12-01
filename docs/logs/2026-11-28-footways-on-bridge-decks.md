# A bridge's footway is one deck with its street, its parapets all drawn, its lamps on the sidewalk; platform lines and passage mouths; no road through a station's insides

Date: 2026-11-28
Branch: `ccr-209d4173-nrgm60` (open), restarted from `main` after PR #34 merged
Worktree: none (in place)

## Scope

"Continue", after squares, pedestrian streets, platforms and lowered kerbs were merged
([`2026-11-27-squares-streets-platforms.md`](2026-11-27-squares-streets-platforms.md)).
The original request was for roads, bridges and tunnels to come together naturally with
sidewalks, footways, railings and the rest; the first survey had not looked closely at
bridges or tunnel mouths, so this round did, at Slussen.

1. A footway mapped on a deck of its own beside a street's deck (section 1).
2. A deck sheet's parapet missing near the player (section 2), which 1 turned up.
3. Lamps on a deck standing in the lane where the sidewalk is a footway (section 3).

After the PR went up, "continue" again, for the two left from the list:

4. Platforms the map draws as lines (section 4).
5. A street ending in a round disc where it runs into a hidden passage (section 5).

Then "continue" once more, and asked which way to fix tunnel roofs standing out of the
ground (the slab at Slussen), with the choices put as options: "Dig ramps deeper".

6. Tunnel roofs over the ground (section 6).

And "continue" again, with seven city centres not yet looked at surveyed (Odenplan,
Fridhemsplan, Gullmarsplan, Hornstull, Stureplan, Skanstull, Karlaplan) and a count, in a
Node build at twelve, of plain streets standing over 3 m off the ground:

7. Streets lifted over the corridors inside stations (section 7).

## How it was looked at

Bridge ends and tunnel mouths round Slussen were listed from a world built in Node at the
spot (`world.getTunnelPlan().ends`, the bridge ways' end points), and each shot from the
air in the browser with the dev bridge's `lookFrom` (2026-11-27). The tertiary bridge over
the lock at about (-5897, -1238) showed it plainly: a railing down the length of the bridge
between the carriageway and its footway, and the footway's own parapet beyond.

## 1. Footways on decks beside a street's join its sheet (`bridgeDecks.ts`)

Decks adjoining at one height are one sheet (2026-11-16), but only carriageways were
gathered into sheets. A footway or cycle track mapped as its own bridge beside the street's
stayed a ribbon with a parapet down both its edges, so every bridge mapped that way had a
railing between the street and the people walking along it, and a strip of water between
the two decks where their kerbs were a metre or two apart. The two footways of the Slussen
bridge run 0.3 to 3.4 m from its kerb.

`footwayDeckWays` picks out the path ribbons on a deck (a bridge or a deck the profile
lifted; not steps, piers or tunnels) that come within 3 m of a street deck's kerb
(`FOOTWAY_BESIDE`, the distance the street's own deck sidewalk already gave way to a
footway at) at a height within 2 m (`SAME_LEVEL`) of it, and hands them to the sheet planner
as deck ways marked `footway`. They link into the street's sheet as any way does, the gap
between the two is closed and decked, and the parapet runs round the outside of both.

In the sheet, the footway is the street's sidewalk there: its strip, grown by the closing
radius out to the outline, less the carriageway strips, raised a kerb over the deck with
its kerb along the carriageway's edge. It is added after the street's own deck sidewalk has
given way beside footways and partner decks, so the two do not cut each other. A sheet of
footways alone (a footway that met only another footway) gets no sidewalk: there is no kerb
to lay one from. A footbridge on its own is never gathered and stays the ribbon it was.

A sheet is drawn in a carriageway's style, not that of whichever way was gathered first.

At Slussen the footways joined the bridge's 124-way sheet. From the air: one deck, the
raised sidewalk along both outer edges, parapets only on the outside and round the median
gap between the two carriageways, which is mapped wide enough to stay open.

## 2. A sheet's parapet is drawn wherever any of its ways is near

The street layer draws the railings near the player, and a railing was near if its road
was. A sheet's railing was filed under its first way alone, so a sheet whose first way lay
out of range lost its whole parapet, the spans beside the player included. This was so on
`main` too; the bigger sheets of section 1 made it show at Slussen, where the bridge came
out with no railings at all. Each railing now carries the lines it runs along, a road's
own or every way of a sheet's.

Railing vertices drawn round Slussen, built in Node at 18.0718, 59.3195:

| | railing vertices |
| --- | --- |
| `main` | 70,200 |
| footways joined, railings by first way | 37,856 |
| this change | 133,952 |

The difference from `main` is the parapets of sheets near the player that `main` left out,
less the footways' own railings, which are gone.

## 3. Deck lamps on a joined footway's sidewalk (`streetLights.ts`)

A deck lamp stands 0.7 m in from the carriageway's edge, which is on the street's own deck
sidewalk where it has one (the inner 1.6 m of the sheet). Where the sidewalk is a joined
footway, that is outside the carriageway, and 0.7 m in was the lane. The lamp placer is now
also handed the deck sidewalks (`deckSidewalkAt`, from the street layer's deck pavement
index): a deck lamp first tries 0.6 m past the carriageway's edge, and stands there, at the
sidewalk's height, where a deck sidewalk within 0.5 m of the deck's height is. Otherwise it
stands where it did.

## 4. Platforms from the map's platform lines (`platforms.ts`' `platformLineAreas`)

The shipped tiles have 37 platform ways drawn as lines, which were 2 m paths. Of them:

- **A closed one** is the outline of a platform drawn as a way (some 300 m round): the
  provider reads it as the platform area it is, as an area's polygon is read, and it is no
  road (`isClosedLine`).
- **An open one beside a track** (its middle within 6 m of a ground track's centreline) is
  raised along that track, on the line's side of it, from 1.7 m off the centreline (where an
  area's edge stands) to 4 m beyond. Shaped by the track rather than the line: a line drawn
  down a platform's edge and one drawn down its middle give the same platform, and neither
  stands over the rails. The line stays the path it was, under the slab.
- **An open one with no track along it** is a bus stop's kerb (most of Liljeholmen's
  terminal) and stays a path.

At Liljeholmen: 22 open platform lines in the snapshot, 7 beside a track and raised (light
rail, 0.71 m), and 3 closed outlines. Seen from the air at the Tvärbanan stop by the level
crossing: a platform along each track with its edge line.

## 5. A street into a hidden passage ends square (`surfaceWays.ts`' `passageMouths`)

A street running into a way that is not drawn (a building passage, a road on a lower layer)
ended where the drawn way did, in the round end every way has, out over the passage's
mouth; at Sergels torg 18 streets within 600 m, mostly with the disc inside the facade. Where
a street's end meets a hidden carriageway's end and runs on out of it, a new surface layer,
`mouth`, takes the passage's first metres (the street's half width and the closing radius,
along the hidden way) out of the closed carriageway and its sidewalk, and a `cut` as wide as
the one at a ramp foot takes the sidewalk's round end. Only where the street's end is its
own: a mouth takes whatever carriageway is in it, so none is made where another drawn street
meets the end or passes within its reach. A hidden footpath is no mouth.

22 mouths in the Sergels torg snapshot. Seen at the nearest (137 m off): a lane between tall
blocks, the passage inside the block.

## 6. Tunnel roofs over the ground (`tunnelPlan.ts`, `threeWorld.ts`' `atGradeCarriagewayTest`)

A dug road is roofed as a tube wherever a building or a street at grade stands over it,
however shallow, so a street is never left over a hole; the roof is 5.5 m over the road. At
Slussen four portals stood their roofs 4.6-4.85 m over the street, the dark slab in the
survey, and over the snapshot 103 of 2,707 tube ceiling points stood more than 0.2 m out of
the ground (111 of 1,839 at Sergels torg), the worst 5.4 m.

The choice was put as digging the ramps deeper under cover. Traced at the four portals, the
cover was not a street crossing over: it was the other carriageway of the same divided
street, at grade and drawn overlapping the dug one, and, for the service road beside them,
the junction it starts in, under the street's width without sharing its node. Neither is
over the dug road. So the fix is in what counts as cover:

- **A street meeting the dug way at a node, or running alongside it** (within reach and
  within 25 degrees of parallel) is not over it. The cover test is now asked for the way it
  covers; a street crossing over shares no node and crosses at an angle.
- **A street at grade over a road dug under a metre** (`STREET_COVER_MIN_DEPTH`) is the
  junction the dig climbs out to: nothing crosses over a road a metre down. A building over
  it still roofs it at any depth.

| | Slussen | Sergels torg |
| --- | --- | --- |
| roof points over the ground, before | 103 on 9 ways, worst 5.4 m | 111 on 23 ways, worst 5.1 m |
| after | 17 on 3 ways, worst 4.4 m | 63 on 14 ways, worst 4.6 m |

Seen from the same pose at Slussen: no box in the junction, a shallow cutting where the
approach starts down.

The deeper dig was tried as well, and taken out: after the dig is carried into the
approaches, each approach dug `TUNNEL_DEPTH` under every street crossing it at an angle,
and carried out again. It moved none of the road cases left and lengthened the rail
approaches' covered stretches, 11 roof points over the ground on rail at Sergels torg
becoming 38. What is left are approaches already 1-5 m down where a street's surface
reaches over them without crossing their centreline (44 road and 11 rail points at Sergels
torg; 8 more under buildings, where the roof is inside the building).

Finding the streets that meet or run beside each dug way is a pass over every dug way in
the snapshot: round Sergels torg about 300, 26-27 ms in one go, which put the first build's
worst slice at 88-97 ms. It runs as a sliced job (`atGradeCarriagewayTestJob`), yielding
every 24 ways.

## 7. A station's corridors are no road (`roadStyle.ts`' `isRenderedWay`)

At Odenplan, Odengatan and the busway stood up to 9.9 m over the square on piers, with
parapets, and paths 5 m up crossed it. Under the square, the map has the station's
concourse: footways and steps tagged `indoor` on layer -1, with no tunnel tag. The world
read them as plain ground on a lower layer, which it hides; a street on layer 0 crossing a
plain way on a lower one rises to clear it, and the concourse's own lower levels had raised
it first. So the streets climbed over corridors nobody sees.

The tiles have 428 indoor ways on 37 of the 90 tiles, all paths:

- 134 on layer 0 with no tunnel tag, drawn as paths across station halls and through shops;
- 113 below layer 0 with no tunnel tag, hidden, and lifting the streets over them;
- 6 above it, lifted over the streets under them;
- 171 tagged tunnels, hidden and no trouble;
- 4 bridges.

None was ever a road the world has, which has no insides. `isRenderedWay` now drops a way
tagged `indoor`, unless it is a bridge: a covered footbridge between two buildings spans the
street outside.

Plain ground streets and paths more than 3 m off the ground within 400 m, built in Node:

| | carriageways before | after | paths before | after | worst before | after |
| --- | --- | --- | --- | --- | --- | --- |
| Odenplan | 28 | 0 | 21 | 6 | 9.9 m | 5.0 m |
| Sergels torg | 35 | 15 | 38 | 13 | 9.9 m | 5.1 m |
| Medborgarplatsen | 0 | 0 | 38 | 17 | 5.1 m | 5.1 m |
| Tegelbacken | 31 | 27 | 67 | 53 | 9.9 m | 9.9 m |
| Slussen | 15 | 15 | 35 | 30 | 5.5 m | 5.5 m |
| Skanstull | 10 | 10 | 17 | 12 | 9.8 m | 9.8 m |

Fridhemsplan, Gullmarsplan, Hornstull, Stureplan, Karlaplan and Liljeholmen did not move. At
Sergels torg the streets brought down are Vasagatan outside the Central Station (6.2 m over
T-Centralen's concourse) and the streets round Hötorget. Seen from the same pose before and
after: Vasagatan on a railed deck on piers over the square, then at grade with its
crossings, kerbs and lamps; Odenplan's square and streets at grade. What is left at Odenplan
is the ramps up to a real footbridge.

The rest of the high ways in the count were looked at from close by: Nynäsvägen's viaduct
and the raised junction over the tracks at Gullmarsplan (11.9 and 9.8 m), and S:t
Eriksbron's sidewalks at Fridhemsplan (10 m), are bridges; Tegelbacken's are its
interchange's ramps, listed in `todo/rendering.md` before this.

The same lift remains for a hidden way that is not indoor: 59 ground ways on a negative layer
with no tunnel tag on the tiles (31 of them footways, 11 service and minor roads), each
lifting the street over it. Digging them instead, as a tunnel is, would carry the dig out
into the visible paths that lead to them; left for now (`todo/rendering.md`).

## Trade-offs and things left undone

- **The joined footway is drawn in the street's asphalt**, the sheet being one surface; its
  raised sidewalk is drawn over it in the paving's grey.
- **A footway that meets a street deck only at its end** (a ramp up onto the bridge) is
  gathered too, and is decked with it at the joint, as it should be; one that runs beside
  for a stretch and then leaves is a deck of the sheet along all of it.
- **The railings near the player nearly doubled at Slussen.** They were missing; the frame
  cost was not measured on a real GPU. Build slices are no worse (below).
- **A passage mouth is not drawn as an opening**: the street ends square on the line, and
  the archway itself is still the facade's wall (tunnels-and-rails.md, Building passages).
- **A platform raised from a line is 4 m deep** whatever the real one is; the map's line says
  nothing about its depth.
- **Tunnel roofs left over the ground**: 63 points at Sergels torg and 17 at Slussen
  (section 6), where a street's surface reaches over an approach 1-5 m down. A street meeting
  a shallow dig at a junction now stands over a shallow cutting there, which is open.
- **The dig reaches into the junction an approach climbs out to**: at Slussen's portal at
  about (-6044, -1175), the approach is still 0.6 m down at the junction node, and the four
  streets meeting there dip with it, a shallow trench across the junction.
- **No station has an inside**: the dropped corridors took nothing away a player could reach.

## Verification

```
pnpm typecheck            # clean
pnpm check                # lint and typecheck clean; Vitest 256 files: once 1 failed of 3061,
                          # then three full runs 3058 passed, 3 skipped (see below)
pnpm test:lean            # 8 of 9 @lean passed; the rails spec timed out (below), passed alone
```

The one failing test in the first `pnpm check` did not show again in three full Vitest runs,
and its name was lost to the filtered output of that run.

`pnpm test:lean`: check clean (256 files, 3058 passed, 3 skipped), then 9 `@lean` specs in
7.4 min: 8 passed, and `tunnels.spec.ts` "draws the rails and sleepers ... runs trains on it"
failed waiting 60 s for the sleepers to be drawn, eighth in the run. Run alone on this
branch it passed whole in 36 s, the trains included (whose check depends on the hour, see
2026-11-27). The same 60 s timeout was the first lean run's failure on 2026-11-27, before
this change, and passed alone then too: a street layer late under a loaded run, not this
change's.

After sections 4 and 5, on the head:

```
pnpm test:lean            # check clean: 256 files, 3063 passed, 3 skipped; 9 @lean specs
                          # passed (6.6 min), the rails spec included
pnpm perf:build -- --location Sergels   # first build worst 66-83 ms, street legs 4-13 ms,
                                        # streamed 74-77 ms: main's ranges or under
```

`pnpm perf:build -- --location Sergels`, two runs:

| | `main` (2026-11-27) | this branch |
| --- | --- | --- |
| first build, worst slice | 78-98 ms | 58-74 ms |
| street legs, worst slice | 5-15 ms | 4-11 ms |
| streamed, worst slice | 71-79 ms | 62-63 ms |

New tests: footways gathered beside a street and not over it or far off, one sheet railed
round the outside of the two, the footway as the sidewalk with a kerb on the carriageway's
edge, none on a footway-only sheet (`bridgeDecks.test.ts`); a deck lamp out on a joined
footway's sidewalk and in from the edge on the other side (`streetLights.test.ts`).

After section 6, on the head:

```
pnpm test:lean            # check clean: 257 files, 3068 passed, 3 skipped; 9 @lean specs
                          # passed (6.6 min)
pnpm perf:build -- --location Sergels   # first build worst 60-71 ms, streamed 59-73 ms,
                                        # street legs 4-25 ms (one 24.6 ms, the rest under 14)
```

After section 7: one `pnpm test:lean` failed in Vitest, `trainLayer.test.ts` "carries on with
the ridden train into a tunnel" finding no run to ride; alone it passed three times. The
train layer builds its timetable under a frame budget, and the test read the runs after one
update, which a loaded run of the suite did not give the time to finish. It and "builds its
runs again only when the world lays new rails", which reads them the same way, now build
with no budget; the one test of the slicing sets its own. This may be the unnamed failure of
the first `pnpm check` above.

```
pnpm test:lean            # check clean: 257 files, 3069 passed, 3 skipped; 9 @lean specs
                          # passed (6.9 min)
```

`pnpm perf:build -- --location Sergels` after section 7, against the head before it, run in
turn on the same machine. The worst slice was noise-bound that afternoon: both builds threw
an occasional 100-240 ms slice in a different phase each run, so the slices over 33 ms are
counted too:

| | first build | slices | over 33 ms, by run | over 50 ms, by run |
| --- | --- | --- | --- | --- |
| before section 7 | 5.3-5.6 s | 7,141 | 7, 7, 7 | 3, 3, 3 |
| after | 4.7-4.8 s | 6,788 | 4, 4, 2 | 1, 2, 1 |

## Follow-ups

Mirrored in [`../todo/rendering.md`](../todo/rendering.md).

- The tunnel mouths at Slussen (a slab and a ribbon at about (-6044, -1175)) were shot but
  not read: what they are wants a closer look.
