# The world built anywhere: bridges meet their streets, contours once, building parts, the sun

Date: 2026-11-28
Branch: `ccr-209d4173-nrgm60` (open)
Worktree: none (in place); a scratch worktree for trying fixes while the dev server shot
the survey, thrown away after.

## Scope

"Merge, compact, then check globally, and update the world generations to function
globally and improve and enhance where possible." PR #35 was merged first. Then:

1. Check how the world is generated away from Stockholm, in city centres unlike it.
2. Fix what that turns up, and what only ever held at home.

## How it was checked

Two ways, twenty places: New York (Times Square), Hong Kong (Central), Paris (the Étoile),
Tokyo (Shibuya), London (Piccadilly), San Francisco (Russian Hill), Amsterdam (Dam),
Rio (Copacabana), Dubai (Downtown), Venice, Cairo (Tahrir), Lagos, Mumbai, Mexico City,
Sydney, Reykjavik, Nairobi, Seoul, Taveuni on the date line, and Sergels torg to compare.

- **Built in Node from openfreemap's live tiles** with the place itself as the origin, as
  the game plays any place beyond 50 km of home: what came in, the build's slices, and how
  many ways not tagged as bridges were raised more than 3 m. On the flat world, as
  `pnpm perf:build` is (Node decodes no WebP). The slow slices were profiled with the
  inspector to the function.
- **Seen in the browser** from a resume at the place: seven cities from the air before any
  change, then the changed places close up.

Every place loaded, built and drew: streets, junctions, paving, kerbs and lamps, water,
towers. What the numbers showed was worse than what the pictures did:

| Before | Worst slice | Ways raised over 3 m | Worst raise |
|---|---|---|---|
| Amsterdam | 1,058 ms | 1,002 | 10.0 m |
| Paris | 613 ms | 80 | 9.9 m |
| Sydney | 352 ms | 560 | 14.8 m |
| Seoul | 235 ms | 126 | 10.0 m |
| Tokyo | 168 ms | 237 | 9.9 m |
| Hong Kong | 152 ms | 636 | 18.2 m |
| Venice | 35 ms | 242 | 9.9 m |
| Sergels torg | 182 ms | 272 | 10.8 m |

(Slices measured while the browser survey ran beside them: comparable to each other, not
to `perf:build`'s figures.)

## 1. A way that ends on another meets it there (`roadElevationProfile.ts`)

Central Amsterdam's canal bridges, 5 to 23 m long, all stood 5.0 m up: the full clearance
for a street passing under. Nothing passes under them. The crossing search tests segments
against segments, and a way ending on another (the quay street at the foot of a bridge, a
tram track onto its bridge, stairs up to a deck) meets the test exactly: the end lies on the
other's line. Amsterdam had 1,527 path, 849 track, 470 minor and 297 tertiary "crossings"
under 1 m from a bridge's end, nearly all at both ways' ends. Every one lifted the bridge
the clearance over the street that joins it, and the ramps carried the lift into every way
at its foot.

So a hit within `CROSSING_END_TOUCH` (0.5 m) of either way's end is where the two meet, and
not a crossing. A way that really passes under another crosses it somewhere along both. A
canal bridge is now a deck at its own lift (`BRIDGE_MIN_DECK_LIFT`, capped by its length):
0.5 to 2.3 m round Prinsengracht.

At home it took the doubled stacks out of the interchanges: ramps that meet a viaduct at
its end had lifted it a second clearance over themselves. The decks round Kungsbron went
from 11.7 m to 7.2 m, and the trunk viaducts west of Tegelbacken from 9.9 m to 5.0 m, the
clearance over the streets they span. Ground ways raised over 3 m within 400 m, on the
shipped tiles, carriageways and paths:

| | Before | After |
|---|---|---|
| Sergels torg | 15, 13 | 15, 8 |
| Slussen | 15, 30 | 15, 15 |
| Tegelbacken | 27, 53 (worst 9.9 m) | 17, 36 (worst 6.8 m) |
| Gullmarsplan | 30, 24 | 18, 20 |
| Liljeholmen | 18, 17 | 18, 9 |
| Odenplan | 0, 6 | 0, 0 |
| Hornstull | 10, 14 | 8, 25 |

Hornstull's paths went up. A 68 m footbridge there touched the end of a street dug as a
tunnel's approach, and the touch carried the dig into the bridge: it ran from 4.8 m under
the ground to 0.7 m under. Without the touch the street is not dug, the bridge clears it by
the crossing clearance, 5 m up, and the paths at its feet ramp up to it. A bridge in the
air over a street is what the map says; one in the ground was not.

The same goes for a tunnel: a street meeting its end no longer digs it there, so a few more
tunnel roofs come out of the ground before their portal (Rio 16 to 22 points, Mumbai 0 to
7, London 102 to 107, the rest unchanged).

## 2. A contour drawn twice is drawn once (`reliefContours.ts`)

The 613 ms at the Étoile was one sidewalk tile cut along its contours (`partitionPolygons`):
9 rings and 22 curves. Clipper's strictly-simple pass took 585 ms of it. Eight of the curves
were exact copies of others: the same outline under two landuse kinds, whose mounds differ
in height and so slipped past the twin test, which compares a mound's vertex count and
bounds. A partition that counts how many curves a point is inside cancels a doubled curve,
so the line it was there for went uncut; and the cancelled pair is a tangle of touching
pieces for the strictly-simple pass, quadratic in them. With the copies out the same cut
takes 10 ms.

So each curve is checked against those already kept (by its point count, coordinate sums and
lowest point, then its points), whatever the twin test made of its mound.

### A big partition a cell at a time (`polygonOps.ts`)

Section 1 cost a slice at home. With the doubled lifts gone, the interchange west of
Sergels torg became one deck sheet where it had been several: 2,330 outline vertices, cut
across its ways by 762 quads so each piece is a plane (`bridgeDecks.ts`). Its partition,
one Clipper call, took 100-112 ms, and the bench's worst slice there went from 66-70 ms to
116-160 ms. A partition whose subject and cutting curves together pass a size
(`PARTITION_WHOLE_WORK`, subject vertices times curve vertices, 1,000,000) is now clipped
into 96 m cells first, each partitioned with the curves that cut it, in a slice of its own.
Neighbouring cells put the same points on the line between them, since each point is an
outline or curve edge crossing that line; smaller partitions, every sidewalk tile among
them, run whole as before.

## 3. Tunnel parapets in slices (`tunnelGeometry.ts`)

Central Sydney's road tunnels built their geometry in one 160 ms slice: every wall, ceiling
and floor's normals, then the cuttings' parapets through `buildLineRailingGeometry`, the
unsliced wrapper of a sliced job. Each geometry now has a slice, and the parapets are the
job's own.

## 4. Building parts (`buildingParts.ts`, new)

A tall building is often mapped as an outline round all of it plus parts with heights of
their own. OpenMapTiles marks the outline `hide_3d` and gives a part that starts in the air
its `render_min_height`. Neither was read, and the world cannot start a building above the
ground. Two things followed:

- An outline as tall as its tallest part (a church to the tip of its spire, a podium to the
  top of its tower) swallowed its lower parts in the overlap pass and stood as one block to
  the top: 14 such outlines in a tile at Sergels torg, 18 in Midtown's, 18 in Central's.
- A part floating over open ground was drawn from the ground up, a solid wall across the
  street under it: 2 at Sergels torg, 57 in Midtown, 62 in Central, where the covered
  walkways between towers are mapped that way, 16 at Piccadilly.

Dropping every `hide_3d` outline, as a style that draws 3D buildings from these tiles does,
is not safe: at Sergels torg 36 of 61 have no parts in the tile and the parts cover a median
fifth of the rest. Mappers map the part that differs (the tower) and leave the podium to the
outline. So, before the overlap pass:

- An outline whose parts cover at least 80% of it (`OUTLINE_PARTS_COVER`) is left to them.
- A part at least 3 m off the ground (`FLOAT_CLEARANCE`) over open ground (less than a fifth
  of it over a building drawn from the ground, outlines included), and less than twice as
  tall as the gap under it, is left out. A part at least that tall is a tower on stilts and
  is drawn from the ground as before: Dubai has parts from 10 and 15 m up to 80 and 90.

Buildings drawn: 2,872 to 3,176 at Sergels torg, 7,981 to 8,482 in Midtown, 2,467 to 2,605 in
Central, 1,308 to 1,405 in Downtown Dubai. More, not fewer: the parts an outline swallowed
are drawn now. London's buildings over 100 m went from 74 to 20: the other 54 were the London
Eye's capsules and rim, mapped as parts 98 to 135 m up and drawn as needles from the ground.

## 5. The sun's path by latitude (`timeOfDay.ts`)

The noon sun stood due south at 48°, tuned for Stockholm, everywhere. In Sydney and Rio it
lit and shadowed the streets from the wrong side. `sunPathFor(latitude)` gives a path that
peaks due north south of the equator, a degree higher for every degree nearer the equator
than home, held between 24° and 64° (an overhead sun is the flat light the 48° was chosen to
avoid). Only the direction changes: the palette still keys on the orbit's phase, so dawn
and dusk come at the same hours everywhere. The runtime passes home's path unchanged at home
(`AT_HOME`) and the origin's otherwise.

## 6. The ground under water, for landuse too (`groundMesh.ts`)

Seen close up after the changes above, Prinsengracht was half lawn: green ground over long
stretches of the canal, open water only near its middle and ends. On flat ground the same
canal was water from quay to quay. The ground mesh is carved down under the water it is
built with; the landuse laid on the elevation (`buildDrapedParkGeometryJob`) was not, so a
landuse polygon reaching over water stood its relief over the surveyed ground. Where the
terrain model resolves the water, that is under the surface. A canal 25 m across is two or
three nodes of the 8 m grid, surveyed at street level, and there the landuse stood a lawn a
metre over the water. Amsterdam's canal ring lies under a residential blanket and a
heritage area that both reach over the canals.

`carveUnderWaterJob` makes the carved elevation once per build: the fine tier's nodes under
water lowered to the bed, as the ground mesh was. The ground mesh is drawn on it, and the
landuse is laid on it, so a mound is again exactly its relief over the ground drawn under
it. The terrain index, which levels the water and answers physics, keeps the survey.

## 7. A protected area is no park (`maplibreProvider.ts`)

The `park` layer's `protected_area` was read as a park. It says what a place is protected as,
not what covers it: the "Canal Ring Area of Amsterdam" is the canal district, quays, streets
and canals, and it laid a lawn over all of it. Protected areas are now not drawn; the ground
in them comes from the landuse and landcover inside. None is near home: the park layer of
the shipped tiles is nature reserves, which stay wood.

## 8. A hidden way asks nothing of the ways crossing it (`roadElevationProfile.ts`)

Asked to continue, the cause list for the places still raising most ways showed central
Sydney's station passages: ground ways on layers -1 and -3, with no tunnel tag and no
`indoor`, so not drawn (`surfaceVisibility.ts`), lifting each other and the stairs down to
them 9.9 m into the air, and the streets over them a clearance above that. This was the
item left last round, "a hidden way on a lower layer lifts the street over it". A crossing
in which either side is such a way (`isHiddenGround`: a ground way below layer 0) now asks
nothing of either side. Digging it instead, as a tunnel loser is dug, would carry the dig
out through the stairs and entrances into it on the flat world. Ways raised over 3 m:
Sydney 278 to 136, Amsterdam 172 to 142 (worst 9.9 to 5.3 m), Hong Kong 368 to 345, home's
twelve spots one or two paths fewer.

Hong Kong's remaining 345 are mostly paths up to its footbridges and the walkways round
Central, which are elevated; not looked at one by one.

## 9. The open sea is the sea (`previewWorld.ts`)

A load with eight or fewer streets and houses was replaced by the preview grid's made-up
city, and the runtime took one as a failed load besides: the mid-Atlantic was a block of
flats, and with the grid out of the way it was "World load failed". Both now ask
`hasMapData`, which also counts water, ground and track: the open sea loads as nine ocean
polygons and the player swims ("Swim for shore"), and the grid stands in only for a load
that came back with nothing.

## 10. Keeping to the side of the road (`drivingSide.ts`, new)

Reading the code for which side traffic keeps to showed the game's own side at home: with x
east, z south and a heading `h` facing `(sin h, cos h)`, the bus's lane offset, 1.9 m along
`(cos h, -sin h)`, was the driver's left, as its comment said ("left of the centreline"),
with its doors on its right, toward the centreline; and each signal head stood on its
approaching traffic's left. Asked, the choice was to keep right at home and read the side
off the map everywhere.

- **The side is read off the map** (`inferDrivingSide`). A dual carriageway is two one-way
  ways running opposite ways side by side, and the oncoming one lies on the traffic's left
  where it keeps right. A vote every 30 m along each one-way through road, the nearest
  opposed carriageway within 3 to 40 m, at least 8 votes and three quarters of them for a
  side, else no answer and right. Cached per snapshot, sliced, and stopped once 200 votes
  are 90% one way: 3 to 12 ms in all at a city centre. Right at Sergels torg, Nacka, the
  Étoile, Midtown and Reykjavik; left at Piccadilly, Shibuya, Sydney, Central, Mumbai,
  Nairobi and Dublin.
- **Signal heads stand on the near side** of the traffic they stop (`trafficLights.ts`),
  for the world's build and the bus's route alike.
- **The bus keeps to it** (`laneShift`, `busLaneXRef`): its offset, its start pose and the
  cinematic pass-by's kerb all take one signed offset along the bus's own x, chosen when the
  ride starts.

Not done: the doors stay on the bus's right, so where traffic keeps left they open toward the
centreline. Not seen by eye: the dev bridge's ride runs out along the snapshot's longest road
past the built world, and a junction's heads are too small to make out at the survey's
resolution; the placement is pinned by tests instead.

## Trade-offs and things left undone

All in [`todo/play.md`](../todo/play.md) under "Playing away from Stockholm" and in
[`todo/performance.md`](../todo/performance.md):

- **A sidewalk cut can still take about 110 ms** where neighbouring landuse patches share
  stretches of edge (central Sydney: 90 by 128 m, 18 curves, 39 shared edges). Cells do not
  help one that small; the strictly-simple pass is the cost, and pinches are too common to
  skip it (398 of 1,145 pieces in the Sergels deck).
- **Floating parts are left out, not drawn floating**: Central's walkways and Midtown's
  skybridges are gone instead of walls across the street.
- **The bus's doors stay on its right**, so where traffic keeps left they open toward the
  centreline.
- **Facades are painted Stockholm's colours, and the trees are the same everywhere.**
- **Hong Kong still raises 345 ground ways over 3 m**, most of them ramps onto its real
  flyovers and walkways; not looked at one by one.
- Not checked: the full e2e suite.

## Verification

```
pnpm check            # lint, tsc clean; Vitest 259 files, 3089 passed, 3 skipped
                      # after sections 8 and 9: 259 files, 3091 passed, 3 skipped
pnpm test:lean        # check as above; @lean 8 passed, 1 failed (7.0 min): tunnels.spec.ts's
                      # "runs trains on it", its first train standing at Lillängen. Alone it
                      # failed 1 of 2 on the branch and 2 of 3 against main, one of them the
                      # same way: the hour-dependence in todo/testing.md, seen on 2026-11-27.
pnpm test:lean        # after sections 8 and 9: check as above; @lean 9 passed (7.3 min)
pnpm test:lean        # after section 10: check 260 files, 3098 passed, 3 skipped; @lean 9 passed (7.2 min)
```

**The twenty places again**, built in Node from the live tiles. Raised ways are counted the
same way as before; the slices are from a quiet machine for the six that were worst.

| After | Worst slice | Ways raised over 3 m | Worst raise |
|---|---|---|---|
| Amsterdam | 68 ms | 172 | 9.9 m |
| Paris | 58 ms | 34 | 5.1 m |
| Sydney | 114-153 ms | 278 | 9.9 m |
| Seoul | 36 ms | 81 | 10.0 m |
| Tokyo | 36 ms | 133 | 9.9 m |
| Hong Kong | 82 ms | 368 | 14.7 m |
| Venice | | 16 | 5.0 m |
| Sergels torg | 53-69 ms | 146 | 7.2 m |

Every other place raised fewer ways than before as well (Midtown 47 to 24, London 165 to
112, Dubai 121 to 42, Reykjavik 104 to 33, Nairobi 64 to 19, Mexico City 10 to 0). Mumbai's and
San Francisco's slices, which read 244 and 116 ms beside the browser survey, are 28 and
31 ms alone.

**`pnpm perf:build -- --location Sergels`**, shipped tiles, flat, three runs each:

| | First build, worst slice | Slices | Streamed rebuild, worst slice |
|---|---|---|---|
| `main` | 65, 73, 52 ms | 6,788 | 85, 58, 57 ms |
| This branch | 48, 68, 47 ms | 6,556 | 27, 31, 59 ms |

Before the partition was cut into cells, the same branch measured 116-160 ms in the Node
build there (`main` 66-70 ms).

**Seen in the browser**, Hills at Real:

- Prinsengracht: the canal bridge at street level with the quay streets at its feet; the
  canal water from quay to quay, as on flat ground, where before the carve it was half lawn.
- Tegelbacken: the trunk viaducts one clearance over the streets and tracks, on piers.
- Midtown and Central: towers on their blocks, no block to the top of a spire, no wall
  across an avenue.
- Sydney's centre and Hornstull's footbridge over the street from above.

New tests:

- `roadElevationProfile.test.ts`: a way ending on another is no crossing, a way crossing just
  inside the end still is, a short canal bridge stays at its deck lift with quay streets at
  its feet.
- `reliefContours.test.ts` (new): two mounds on one outline give the shared contour once.
- `polygonOps.test.ts`: a big sheet cut a cell at a time, in slices, into the same ground,
  no piece across a cut.
- `buildingParts.test.ts` (new): an outline its parts cover is left to them, one barely
  covered is kept, a walkway over the street is left out, a part over another building and
  a tower on stilts are kept, the same in slices.
- `groundOnElevation.test.ts`: the carve lowers only the nodes under water, gives the
  survey back where there is none, and lays landuse spanning a canal under its surface.
- `maplibreProvider.test.ts`: a protected area draws no ground; a nature reserve is still
  wood and a national park a park.
- `timeOfDay.test.ts`: home's path at home, higher nearer the equator within bounds, north
  of the zenith south of the equator with the moon opposite, nothing but the direction
  changes.

The three crossing and contour tests fail without their fixes.

## Follow-ups

- Run the whole e2e suite.
- The items under "Trade-offs" above, each filed in its todo.
