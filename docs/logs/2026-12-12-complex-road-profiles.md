# Complex roads: junctions held at grade, local crossing spans, tunnels and decks that meet

Date: 2026-12-12
Branch: `claude/gallant-pasteur-osle7p` (open)
Worktree: none (in place)

## Scope

1. Fix how complex roads are generated, tunnels and bridges included, starting from the
   roundabouts at Vikdalsvägen and Skvaltans väg, and check many other places so the
   generator holds everywhere. Asked when a bridge cannot get its full clearance before a
   junction: dig the road under it.
2. Make generation as fast as possible: profile and fix the road hot spots.
3. Then: check more places and make the generation fool proof and context safe (the same
   heights for a road whichever snapshot it is built in).

## Measuring it

Everything below was judged on a Node harness that builds a snapshot on real ground (the
shipped WebP elevation tiles decoded, 64 m grid) and a survey over two sets of places: 16
named interchanges and roundabouts (Skvaltan, Vikdalsvägen, Slussen, Sergel, Tegelbacken,
Gullmarsplan, Skanstull, Danvikstull, Essingen, Hammarby, Norrtull and more) and a 55-place
grid over the whole tile set (lng 17.985 to 18.235, lat 59.286 to 59.340). Per place, within
450 m of the centre, it counts:

- **off-grade junctions**: nodes with three or more drivable ground arms standing more than
  0.5 m off the ground;
- **steps**: roads meeting at a node more than 0.15 m apart;
- **steep**: a road off the ground (0.3 m or more) whose own slope passes 11%;
- **short**: crossings (not within 20 degrees of parallel) under 4.6 m apart;
- buried roads and NaN heights (none, before or after).

| | grid, original | grid, now | named, original | named, now |
|---|---|---|---|---|
| off-grade junctions | 81 | 14 | 109 | 10 |
| steps | 18 | 9 | 28 | 16 |
| steep | 18 | 30 | 17 | 27 |
| short | 51 | 46 | 72 | 54 |

The worst step went from 15.5 m (Slussen) to 7.8 m. Steepness got worse; see trade-offs.

## Ground junctions are pinned (committed earlier on the branch)

The two roundabouts were the same failure in two directions. At Skvaltans väg a garage
ramp's service tunnel was dug 6 m and its dig ran into the roundabout (ring dug 1 to 2.6 m,
cutting walls and railings round it). At Vikdalsvägen the tertiary bridge over Värmdöleden
was lifted 4.9 m and the lift flooded the roundabout 15 m from its end (ring 4 m up). A node
with three or more drivable arms, all on the ground, is now held at grade
(`isGroundJunction`), except a motorway or trunk merge where every arm carries on through,
and the road a lift or dig arrives on comes down to it. Where a pin holds a road short of
what its neighbour wants, the pin is handed back through the node, so the bridge comes down
to the junction with its approach rather than stepping off its end.

## Shortfall: the road under is dug

Where a junction held the upper road short of its clearance, the road under it is dug for
the rest (`SHORTFALL_ROUNDS` passes, each relaxed through junctions). Only a ground
carriageway is dug, and not where the relaxation has raised it: at Gullmarsplan Nynäsvägen
comes down off Johanneshovsbron under a bridge, and digging it there met the approach's lift
at the next node as an 11 m step. Lifting the upper road again instead was tried and
dropped: where the lower road is a ramp joining the upper one (Klara), each lift raised the
ramp under it as much and the two climbed 30 m.

## Crossing spans

A crossing's lift or dig used to go on the two vertices of the segment it fell in. A segment
can be hundreds of metres (a tile-split motorway, an 800 m Värmdöleden in the fixture), so
a dig ran to the tile edge and a lift raised a whole street. Now each crossing puts vertices
into both ways at the ends of its span (the other way's width plus a metre, widened by the
crossing's slant, at most 30 m) and, along a segment over 40 m, every 20 m out to 120 m
either side, where the ramp runs. The upper way's span is a further `DECK_CURVE_REACH` (8 m)
longer each side, so rounding the deck's crest (deckCurves.ts) lowers nothing over the road
below; inside the carriageway's own stretch rounding never lowers it (`kept`). Inserted
vertices are not nodes, in either direction: asked from one, the node index answers none,
or a span end landing on the other way's own vertex joined a street to the tunnel under it.

Crossing requirements are per vertex in world heights (the other road's height plus the
clearance, minus this road's datum there), not one relief-frame number over the span.

## Structures that meet

- A bridge running straight into a tunnel (Essingeleden off Stora Essingen) had its node
  datum relaxed between the two, then the deck's clamped up to the ground and the tube's
  not: they met 9 m apart. Such a node is pinned to the ground (`roadDatum.ts`).
- A dig is never carried into a deck: the road digging comes up to the deck instead. Capped,
  Centralbron's upper deck was flattened onto the ground where Klaratunneln's approach meets
  it, with the ramp joining it still 8 m up.
- A deck is never marked as a tunnel approach (it got a cutting along it).
- A non-drivable tunnel's portal on a street over real ground is held at grade (the street
  is never dug for it): Danvikstull's service tunnel stood a storey under the street.
- Side-by-side partner decks lifted in a later pass are relaxed too.

## Pin bounds in both frames

A pin's ceiling and floor are eroded at the grade over the ground and in the world, taking
the tighter: over the ground alone, an underpass dug at 10% from a junction on ground
falling 6% went down at 16%, and a deck held over a hillside its datum climbs followed it.
Taking the looser of the two was tried first and left the steepness where it was.

## Speed

Build time measured over four interchanges (Tegelbacken, Sergel, Gullmarsplan, Slussen),
best of two warm builds each: the changes above first cost about 16% (24.8 s against
21.4 s), almost all in `planDeckSheetsJob` walking the extra deck samples. Now at parity
(21.4 s against 21.8 s, inside the run-to-run noise of about 10%):

- the deck-sheet segment index and its partner and link searches use each way's straight
  runs in plan (`straightRuns`), not every sample; the partner search was quadratic in them;
- sheet lookups filter by the sheet's ways before the projection maths;
- pin bounds are cached until a road's pins move;
- shortfall rounds after the first only revisit crossings on roads the last relaxation
  touched, and the crossing loop memoises a road's heights until it lifts or digs it.

Profiles are identical with and without the caches (the named survey's per-place notes
match line for line).

## Trade-offs and things left undone

- **Steeper ramps**: holding junctions at grade means lifts and digs that used to float
  through them now come down within the roads, and over the 64 m ground a ramp at 6% over
  the ground on a slope of 10% is 16% in the world. Most of the rest is Gullmarsplan's
  stacked decks (Johanneshovsbron at layer 4 and the bridges round it, 20 to 36%), where the
  deck fill under a higher deck is taken over the ground: taken in the world it was smooth
  but brought a 20 m step at Skanstull's tube portal, so it stays as it was.
- **Context**: shifted snapshots give the same heights at Vikdalsvägen, Skvaltan,
  Tegelbacken, Slussen, Sergel and Essingen. Gullmarsplan differs by up to 1.9 m (in the
  original, 368 vertices within 250 m differed by more than 5 cm; now about 50): chains of
  lifts and pins over a kilometre long reach the snapshot edge, where a junction loses arms.
- Short crossings remain where the data stacks layers closer than 4.9 m allows (Slussen,
  Tegelbacken, Gullmarsplan) and where a lower road is itself an approach.
- The worst remaining step is Slussen's 7.8 m (15.5 m in the original).

## Verification

```
pnpm check     # lint clean, typecheck clean, 333 files, 3912 tests passed, 3 skipped
pnpm test:lean # the same 3912 Vitest tests, then 11 of 11 @lean Playwright specs passed
```

The lean slice first failed on `e2e/tunnels.spec.ts` "runs trains": the followed car had moved
exactly 0 m after a fixed 2 s wait. The same spec failed 1 run in 4 on the original code, at
the same line with the same 0, and the two showed the same frame cadence at that place
(about 1.6 frames a second, longest gaps 1.1 to 1.4 s, measured with a rAF probe, each
build on its own dev server). Cars are placed once a frame, so one stall over 2 s under e2e
load left the car where it was sampled. The check now polls until the car has moved (a train
never runs back), and passed 4 runs in 4.

New tests: a junction held at grade under a ramp, the bridge down to a roundabout without a
step, Värmdöleden dug for the clearance and back to grade, a long one-segment road dug only
under the bridge, a tube that comes up to a deck rather than digging it, a garage ramp that
does not dig its junction, and the bridge-to-tunnel datum node.

## Follow-ups

- Take deck fill and lift ramps in world heights without the Skanstull portal step (a cap
  that holds a road under a lift asked of it would need handing back like a pin; a first try
  moved the step upstream instead).
- Fetch whole structure chains past the snapshot edge, or hold their cut ends, so
  Gullmarsplan builds the same from any centre.
