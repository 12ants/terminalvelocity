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
| **A bridge's pavement joins a pavement on the ground.** From where it lands there is one by the shortest way along the streets to the nearest that has one already, on each side of the bridge; with none within 250 m, to the first corner. | `roads/approachPavements.ts` |
| It follows the outside of the whole bridge, round the corner between two decks that join, and across no lanes. | `joiningStrips` in `roads/bridgeDecks.ts` |
| Where the deck's kerb and the street's are not in line, the street's closes in to it, over 1.6 m where a side street leaves no more room. | `roads/deckKerbs.ts` |
| It has none on the inside, between the two one-way carriageways of one bridge. | `insidesOf` in `roads/bridgeDecks.ts` |
| Where a pavement has to begin or end part way along a deck its kerb comes in at a slant over 9 m, or a third of its length if that is less. | `sidewalkTapers` in `roads/bridgeDecks.ts` |
| A hole in a deck under 60 m² that is nearly round is paved, not railed. | `DECK_SCRAP` in `roads/bridgeDecks.ts` |
| **Railings are of metal**: a tall one with a handrail and two rails wherever people walk, in one of three paints a bridge, and a guardrail on motorways and trunk roads. No concrete. | `railingLookFor` in `roads/bridgeRailings.ts`, `roads/railingMeshes.ts` |
| **A bridge's lamps stand in its railing**, evenly from one end of the railing to the other, those on one side between those on the other. No lamp of the street's own stands on a deck or beside a railing. | `props/bridgeLamps.ts` |
| A slab under 0.3 m thick has no underside: it lies on the ground there and would shade itself. | `DECK_UNDERSIDE_FROM` |

To check them: `scripts/road-survey.mjs` drives every road in 40 places and lists steps, jolts,
leans and ledges. The numbers behind each rule are in
[the first log](../logs/2026-12-27-roads-that-come-together.md) and
[the one about pavements](../logs/2026-12-27-pavements-that-lead-somewhere.md).
