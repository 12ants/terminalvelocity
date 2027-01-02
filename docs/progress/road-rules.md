# The rules roads, bridges, kerbs and railings come together by

Part of the [progress folder](README.md). How it is built is in
[Roads, junctions and bridges](rendering-roads.md); this is what it has to look like. Each
rule holds everywhere. A place that looks wrong gets a better rule, not an exception.

| Rule | Where it lives |
|---|---|
| **A road is joined, never stopped.** A street whose end lies on another road is at that road's height there and banked with it, for as long as it is on its lanes, and eases down to the ground beyond. The street gives way; the road it joins does not move. | `roads/joinedEnds.ts` |
| It is level with the ground again by the next junction's lanes. With no room for a slope of 17 % it stays on the ground and ends under the ramp. | `roads/joinedEnds.ts` |
| A street that joins a deck is part of that deck: one asphalt, rounded corners, its kerbs and railings carried round into it. | `threeWorld.ts` (`joins`), `roads/bridgeDecks.ts` |
| **A railing stands by need, not by the height under each post.** An edge that is 0.8 m up anywhere is railed along all of it that is off the ground, and 3 m further each way. A road that never climbs that high has none. | `roads/bridgeRailings.ts` (`RAILING_NEED_LIFT`) |
| A railing is open where another road or street carries on at its height, and nowhere else. It slopes down to each end. | `carriesOnPastRailing`, `meetsGroundRoad`, `endsLowered` |
| **A bridge is walked on or it is not.** A street is; a motorway, a trunk road, a slip road and a driveway are not. | `takesDeckSidewalk` in `roads/pavements.ts` |
| A walked bridge has its pavement from one end to the other, ramps included, if houses stand along any piece of it, or of its other carriageway. | `roads/walkableDecks.ts` |
| **The whole way or not at all.** A street's deck that runs on as a trunk road or a slip road has no pavement, back to where another street with one leaves it or it is on the ground. | `leadingOn` in `roads/walkableDecks.ts` |
| **A deck's pavement lies beside its lanes, as on the ground.** It is 2.5 m wide and the deck is that much wider for it, so the kerb runs on in line from the street and the lanes keep their width. | `sidewalkBandJob` in `roads/bridgeDecks.ts` |
| It is walked onto from the street's own: it begins square there, with no railing across. | `onPavement`, `walkedOnto` in `roads/bridgeDecks.ts` |
| **A bridge's pavement joins a pavement on the ground.** From where it lands there is one by the shortest way along the streets to the nearest that has one already, on each side of the bridge; with none within 250 m, to the first corner. | `roads/approachPavements.ts` |
| It follows the outside of the whole bridge, round the corner between two decks that join, and across no lanes. | `joiningStrips` in `roads/bridgeDecks.ts` |
| Another deck beside it takes it away only where it leaves less than 3.1 m of room. | `SIDEWALK_ROOM` in `roads/bridgeDecks.ts` |
| It has none on the inside, between the two one-way carriageways of one bridge. | `insidesOf` in `roads/bridgeDecks.ts` |
| Where a pavement has to begin or end part way along a deck its back edge comes out from the kerb at a slant over 9 m, or a third of its length if that is less. | `sidewalkTapers` in `roads/bridgeDecks.ts` |
| A hole in a deck under 60 m² that is nearly round is paved, not railed, if its rim is within 0.8 m of one plane. | `DECK_SCRAP` in `roads/bridgeDecks.ts` |
| **Railings are of metal**: a tall one with a handrail and two rails wherever people walk, in one of three paints a bridge, and a guardrail on motorways and trunk roads. No concrete. | `railingLookFor` in `roads/bridgeRailings.ts`, `roads/railingMeshes.ts` |
| A railing goes straight past a tooth in a deck's outline (under 3 m round and back to where it left), and a cutting's railing ends where its wall runs out under a junction's asphalt, unless the drop there is over 1.5 m. | `withoutKnots`, `offTheAsphalt` in `roads/tunnelGeometry.ts` |
| A guardrail's posts stand at least 1.2 m apart, round corners too. | `postsOf` in `roads/railingMeshes.ts` |
| **A bridge's lamps stand in its railing**, evenly from one end of the railing to the other, those on one side between those on the other. No lamp of the street's own stands on a deck or beside a railing. | `props/bridgeLamps.ts` |
| **A short street bridge among houses stays level with its doors, and the street under it goes down.** Up to 90 m, over streets on the ground, and by 4.2 m from road to road. As far down as the junctions near by allow at a dig's grade, and never under 2 m over the sea; the bridge is lifted for what is left. A viaduct, and a bridge over a main road or a tunnel's ramp, is lifted as before. | `roads/townBridges.ts` |
| Between two such bridges the lower street stays down, if they are within 160 m and no junction between them holds it up. A tram's rails go down with the street they are set in. | `stayDownBetween`, `roads/roadElevationProfile.ts` |
| **Such a bridge is only the part over the drop.** From 1.2 m behind the wall it stands on it is ordinary street and pavement, and its railings end there too. | `markOver`, `deckSeat`, `standsOnGround` |
| Where such a deck begins it is level with the street, and it comes up from there by 2.5 cm a metre at most until it is where it should be. | `easeOffEnds` in `roads/roadElevationProfile.ts` |
| A house of up to 9 m under a street's bridge is gone: it would stand across the lanes. | `withoutHousesUnderStreets` |
| A house of up to 9 m that any other bridge runs through has a gap there: the road and 3.5 m past each edge of it, or 1.5 m on motorways, trunk roads and slip roads. Not where the bridge is over 110 m from the ground along it, since there it passes over the roof. | `withoutHousesUnderStreets` in `roads/townBridges.ts` |
| **Two dug carriageways up to 5 m apart are one cutting** with a paved strip between them. Where the ground between them begins, one wall runs across it from the one road's wall to the other's. | `roads/tunnelPlan.ts` (`MEDIAN_MAX`) |
| **A deck cut into parts has its pavement cut with it.** Each part's sheet lays only what lies along its own road, and a point no road of it reaches takes the height of the nearest one, never 0. | `stretchOf`, `farHeight` in `roads/bridgeDecks.ts` |
| **A pavement on the ground is as wide as its street**: 4.5 m on a main street, 3.5 m on an ordinary one, 2.5 m on a small one, and in the city it runs on to a wall up to 7.5 m behind it. | `roads/pavements.ts`, `CITY_FRONTAGE_GAP` in `roads/doorPaving.ts` |
| **A roundabout is told by its shape**, since the map does not say. Its ring has no lines, every arm gives way, and its island is planted with a paved apron of 1.2 m; one under 5 m across is paved whole. | `roads/roundabouts.ts` |
| **The gap where a road splits on its way up or down is road**, closed with the street it leaves, with no wall, pavement or line in it. | `roads/gores.ts` |
| A road that leaves a street up or down is level until it is out of that street's lanes. | `levelLandingsJob` in `roads/streetMouths.ts` |
| **A street that joins a raised road meets it level at its edge**, a roundabout's ring as much as a straight one. Where that would leave a step over 0.08 m it may climb at 15 % for it, otherwise at 10.5 %. What passes under it does not stop it from being raised. | `levelStreetMouthsJob` in `roads/streetMouths.ts` |
| **A small gap between decks at one level is road**, though they are kept as decks of their own: under 60 m² and within 0.8 m of one plane. | `roads/deckGaps.ts` |
| A joint between two pieces of one street is no end of its pavement: no nose is cut there. | `taken` in `roads/bridgeDecks.ts` |
| Two decks that end on one line are railed along it: a railing is open only where the other deck goes on past it. | `carriesOnPastRailing` in `roads/bridgeRailings.ts` |
| A cutting's walls and shoulders stay out of the lanes of the street it leaves. **Under the edge of that street's asphalt the wall's bare face stays**, with no coping or railing, so that there is never an opening between two roads at different heights. A shorter stretch than 6 m between two such faces has no railing either. | `streetsLeft`, `clearOfRoad`, `lipsOf` in `roads/gores.ts` |
| **Whatever a cutting opens in the ground is covered.** What its lanes, shoulders, wall tops, pavements and the streets over it leave is paved, from the road's height up to the ground's, and goes on in under what is round it. | `cuttingBedsJob` in `roads/cuttingBeds.ts` |
| Where a street's asphalt ends over a cutting it goes down to the shoulder in a slope, not in a bare step. Never in the lanes, and not where a bridge begins. | `cuttingBedsJob`, `lowDeckPaths` |
| A wall's top goes on in under the ground behind it, and stops where another road's wall stands close behind. A low wall ends in a riser. | `addCoping`, `addStepsAtEnds` in `roads/tunnelGeometry.ts` |
| Where one deck ends on the next, in a bend too, nothing stands across the sidewalk. | `EDGE_ON_CUT` in `roads/bridgeDecks.ts` |
| A ramp's cut through the pavement carries on into its next piece of map while the ramp is under 0.5 m up. | `cutsCarriedOn` in `roads/surfaceWays.ts` |
| **A bridge that runs through a hill gets an open cutting there.** | `runsThroughHill` in `roads/tunnelPlan.ts` |
| **A platform with no track above ground by it is under the ground** if it is over 90 m long or a street runs through it. | `platformsAtStreetLevel` in `providers/maplibreNormalize.ts` |
| **No road hovers.** One less than 0.1 m over the ground lies on it. | `settleJob` in `roads/roadElevationProfile.ts` |
| A slab under 0.3 m thick has no underside: it lies on the ground there and would shade itself. | `DECK_UNDERSIDE_FROM` |

To check them: `scripts/road-survey.mjs` drives every road in 40 places and lists steps, jolts,
leans and ledges. The numbers behind each rule are in
[the first log](../logs/2026-12-27-roads-that-come-together.md),
[the one about pavements](../logs/2026-12-27-pavements-that-lead-somewhere.md),
[the one about town bridges](../logs/2026-12-27-streets-level-over-the-ones-below.md),
[the one about houses in the way](../logs/2026-12-27-bridges-through-low-houses.md) and
[the one about sidewalks the whole way](../logs/2026-12-27-sidewalks-the-whole-way-over.md).
