# Road profiles: the remaining steps where ways meet

Date: 2026-12-13
Branch: `claude/gallant-pasteur-osle7p` (open)
Worktree: none (in place)

## Scope

1. Fix the remaining steps: roads meeting at a node at different heights. After the work of
   2026-12-12 ([log](2026-12-12-complex-road-profiles.md)), 16 were left at the named places
   and 9 over the grid, the worst 7.8 m at Slussen and 6.4 m at Essingen.

## Measuring it

The same Node harness and survey as 2026-12-12: real ground (64 m grid), 16 named
interchanges and a 55-place grid, within 450 m of each centre. A step is two roads meeting at
a node more than 0.15 m apart. Every step was listed with the ways at its node, and each
way's internal state (baseline, datum, lifts, caps, pins and the bounds eroded from them)
was dumped through a temporary hook to find what held it.

| | grid, 12-12 | grid, now | named, 12-12 | named, now |
|---|---|---|---|---|
| steps | 9 | 0 | 16 | 0 |
| off-grade junctions | 14 | 16 | 10 | 12 |
| steep | 30 | 30 | 27 | 29 |
| short crossings | 46 | 46 | 54 | 48 |
| buried, NaN | 0 | 0 | 0 | 0 |

The off-grade junctions gained are merges of motorway and trunk ways, which are never held at
grade: at Skanstull one dug 0.9 m for the clearance of a deck now brought down to its street,
at Gullmarsplan three slip roads meeting 1.8 m up on their way to a deck, and by Hammarby one
motorway split across two tiles, whose doubled vertex the survey counts as a third arm. Every
way at each stands at the same height. The two steep ways gained at Slussen are its trunk
tubes, at 11 and 12%.

## What made each step

All of them were one of the profile builder's bounds holding a way at a node and not being
handed to the way it meets there.

- **A tube straight into a deck** (Söderleden at Slussen, 3.4 m; Essingeleden on Stora
  Essingen, 4.5 m and 4.9 m; a motorway by Hammarby, 2.1 m). A dug tube comes up to the deck
  it meets (a dig is never carried into a deck), but a tube is never lifted over its grade,
  so it stopped at its grade and the deck kept its whole lift over the portal. A pin's
  ceiling was only handed on where it held the road under its own height, and a dug tube's
  height is under its ceiling.
- **A rail tunnel joined to a street** (Slussen, 7.8 m). A rail tunnel eight metres down has
  a vertex within the 0.75 m node snap of a street's end. Joined there, its dig was carried
  into the street and through it into a short passage, which stood 7.8 m under the street
  at its far end.
- **A deck never relaxed after it was given a ceiling** (Essingen, 6.4 m between two decks).
  Where a dug road met a deck, the branch that handles it ended in `continue`, which skipped
  the enqueue below, so a ceiling handed to the deck in the same pass never reached the deck
  beyond it.
- **A street dug at one end and lifted at the other** (Tegelbacken and Sergels torg, 3.5 m;
  Skanstull, 1.7 m). A 35 m street from Klaratunneln's dug junction to two decks could not
  climb 4 m in its length. It came up as far as its grade from the dug end let it, and the
  decks stood over its end. At Skanstull the street out of a tube's portal was lifted to the
  deck at its other end, handed the tube that floor, and the tube's ceiling held the tube at
  its grade under it.
- **A floor and a ceiling crossing on a steep slope** (Hammarby, 1.1 m and 0.9 m). Where the
  ground climbs 23% from a junction to a tube portal, a road may neither climb fast enough (6%
  in the world) nor be dug fast enough (10% over the ground) to meet both. Its ceiling won, as
  it should, but it handed the tube its floor, which it did not meet itself.

## The fixes

- **A deck over a road where they meet** settles with it. The road comes up to the deck, as
  far as its own pins let it, and the deck comes down the rest, given the road's ceiling as
  a pin. Before, only a road with a dig at the node came up, and nothing ever brought the
  deck down. A road held only by its dig still comes up the whole way, as Klaratunneln's
  approach does to Centralbron's upper deck (that test still holds).
- **A pin's ceiling binds over its floor too**: it is handed on wherever it holds the road
  under what it would otherwise stand at, its floor included, not just its free height.
- **What a floor lifts a road to** is handed on, not the floor itself: where they cross, that
  is the ceiling.
- **Train lines and roads share no nodes**: a new `track` option on the builder, set by
  `threeWorld.ts` for the rail ways in the profile set, keeps the node index's two networks
  apart. A level crossing is at grade on both, so nothing is lost there. The datum solver
  (`roadDatum.ts`) still joins them: kept apart there too, the datum under Johanneshovsbron
  moved, a tunnel's dig reached a street onto its layer 4 deck, and Gullmarsplan stepped
  11.5 m. Nothing needs it while no node joins the two.
- **The relaxation re-queues a neighbour whatever moved it**, a ceiling handed to a deck
  included.
- **A ceiling handed on never holds a road under both its grade and its own dig**
  (`handOn`). Each pin's ceiling is eroded at the grade over the ground and in the world, the
  tighter of the two, and that is no distance: a ceiling taken round a loop of ways that climb
  more over their datum than their grade allows comes back lower than it left. With the
  first two fixes above and nothing to stop it, Essingeleden's tube was dug 464 m, and the
  streets on Hammarbybacken 60 to 90 m. Held at a road's grade or dig, it cannot run away, and
  nothing needs it lower: a road that may not be dug is laid at its grade whatever its
  ceiling says.

Tried and dropped: handing a road's held height to every way it meets, not only to decks.
Through streets, each held height became the next street's dig, and digs ran tens to
hundreds of metres down (255 m at Stadsgården). Handing it to decks alone but before the road
was given the deck's floor pulled Centralbron's deck down off its clearance, which is why the
road now comes up first and the deck comes down only to the road's ceiling.

## Speed and context

- Build time over Tegelbacken, Sergel, Gullmarsplan and Slussen, best of two warm builds
  each: 21.9 s, against 23.9 s on the merged code (run-to-run noise is about 10%).
- Shifted snapshots (600 m apart, compared within 250 m of the middle): identical heights at
  Vikdalsvägen, Skvaltan, Tegelbacken, Slussen, Sergel, Essingen and Hammarby. Gullmarsplan
  differs by up to 0.75 m (1.81 m on the merged code) and Skanstull by up to 1.54 m on 44
  vertices (on the merged code 1.54 m on 28): the long chains reaching the snapshot edge from
  2026-12-12's follow-ups.

## Verification

```
pnpm check     # lint clean, typecheck clean, 337 files, 3950 tests passed, 3 skipped
pnpm test:lean # the same 3950 Vitest tests, then 11 of 11 @lean Playwright specs passed
```

New tests (all five fail on the merged code): a deck down to the portal of the tube it runs
straight into; a portal's hold carried along a deck to the deck beyond; a short street
meeting a tube and decks at its two ends; a street out of a portal lifted to a deck beyond
it; a rail tunnel not joined to a street whose end falls on its vertex.

## Follow-ups

- The long lift and pin chains at Gullmarsplan and Skanstull still reach the snapshot edge
  (2026-12-12's follow-up).
- The datum solver could keep rails and roads apart too, once whatever at Gullmarsplan
  depends on the joined datum is understood.
- The survey's junction count takes a tile seam's doubled vertex for a third arm.
