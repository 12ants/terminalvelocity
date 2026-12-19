# Landuse no longer drawn twice along the tile seams

Date: 2026-12-18
Branch: `claude/gifted-thompson-9nll8o` (open)
Worktree: none (in place)

## Scope

"Fix landuse z fighting." Where it showed was not known, so it was found first: frame
pairs 1 cm apart under SwiftShader (a probe on the tunnel bridge's `lookFrom`), and, in
Node on the shipped tiles, every landuse pair that truly overlaps (a Clipper intersection
over 1 m²) and how far apart in 24-bit depth units their pulls keep them at 10, 100 and
1000 m.

## What was fighting

Two passes (2026-12-15, 2026-12-16) had already put overlapping landuse in an order by
level. Measured exactly, the levels missed most of what overlapped:

| Snapshot | Overlapping pairs | Within 5 units somewhere | Their area |
| --- | --- | --- | --- |
| Nacka | 1735 | 88, all on one level | 8 277 m² |
| Djurgården | 3311 | 159 | 66 739 m² |
| Sergels Torg | 5797 | 260 | 99 249 m² |

Most of it was one thing: **a landuse polygon crossing a tile seam came twice**, one copy
from each tile, lying flush over each other for the width of the tile buffer (~19.5 m;
overlaps of 1520-1523 m² recur through the list). Water has been cut to its own tile since
2026-10-29 (`clipRingToOwnTile`); landuse was left whole on purpose then, because with the
relief on, two cut copies would each bank down to the seam. The copies' outlines are
large, the level test samples 48 edge midpoints, and a strip along one edge is where none
of them lands, so the copies shared a level, their order only the near-zero difference of
two similar areas. Copies also chained up a level each where the test did see them, and
filled the top level (7) in the city, where everything left on it tied.

Seen in the game: from 6 m up beside the seam 310 m west of the Nacka start, a 1 cm move
changed 67 000 pixels on `main`, speckled over most of the ground beside the seam.

The rest were slivers 10-25 cm wide where two neighbours, mapped along their own ways,
overlap: the samples are stepped 0.5 m into the polygon, past them.

## The fix

- **Copies of one feature are joined** (`joinLandusePiecesJob`, `maplibreNormalize.ts`):
  every tile's copy of a feature id, of one kind and cover, unioned into one polygon (or
  as many as are apart). Whole, not cut at the seam first: the tiles simplify their copies
  apart, and cut, the wood's border stepped a few metres sideways at every seam (seen at
  Nacka's 4821 seam). Joined, the whole also takes one colour and one surface frame; as
  pieces each took its own from its own centre. With nothing at the seam, the relief's old
  reason for whole copies is gone too.
- **A copy only one tile carries is cut to that tile**, as water is. The tiles merge
  landuse of one class into polygons with ids of their own, so the next tile's copy of a
  residential district is another feature (Nacka's `2522838200` and `81169560`), and the
  join finds nothing. A feature with no id is cut the same way.
- `unionToPolygonsExact` (`polygonOps.ts`): the union hands back each input vertex as it
  was, not its centimetre rounding, so a joined polygon still meets the neighbour the map
  drew along the same nodes exactly. Only the points the join makes are the clipper's.
- **`INSET` 0.5 m to 5 cm** (`landuseLevels.ts`): clear of the rounding along a shared
  edge (the test that a row of fields stays on one level still passes) and inside the
  slivers.

After:

| Snapshot | Within 5 units | Their area | Largest | Highest level |
| --- | --- | --- | --- | --- |
| Nacka | 12 | 17 m² | 6 m² | 5 |
| Djurgården | 17 | 38 m² | 6 m² | 6 |
| Sergels Torg | 22 | 42 m² | 4 m² | 7 (8 polygons) |

## The decode worker imports the normalizer late

The join brings Clipper into the normalizer, and the vector-tile decode worker imported the
normalizer statically. Clipper is WebAssembly instantiated by a top-level await; a module
worker takes messages from the moment that await starts, and a message that arrives before
the handler exists is dropped. The snapshot's normalize request went unanswered and the game
sat on the loading curtain at 0%: two loads in three under SwiftShader, every load of `main`
fine. The worker now sets its handler first and imports the normalizer dynamically, as
`surfacePlan.worker.ts` already did for the same reason; four loads in four since, 21-23 s.

## Trade-offs and things left undone

- A snapshot load costs about 45 ms more in Node (225 to 265 ms over five warm loads): the
  clipping and the joins. It runs in the decode worker; the main-thread fallback yields
  after each joined feature.
- Copies that ids cannot tie together are cut, so their border can step at the seam where
  the two tiles simplified it apart. A step, not a flickering strip.
- The slivers left (under 50 m² a snapshot, a few centimetres wide) are those no sample
  lands in.
- Far from the player (freecam 1.4 km out), landuse draped at the edge of the fine ground
  bounds shows lattice-triangle wedges, on `main` as on this branch: not this change.

## Verification

```
pnpm check      # lint 0 errors (224 warnings, as before); typecheck clean;
                # Vitest 343 files: 4043 passed, 3 skipped
pnpm test:lean  # the above, then @lean Playwright: 11 passed (6.4m)
pnpm perf:build # build 2135/1488/1259 ms (2087/1488/1241 before); fingerprint 0e846668,
                # changed as it must: fewer, joined landuse polygons
```

In the game (SwiftShader, freecam on the tunnel bridge's `lookFrom`, two frames 1 cm apart,
6 m up beside the seam 310 m west of the Nacka start): `main` speckles in strips across the
ground along the seam; this branch does not. What still differs between the two frames on
both is the reveal fade's dither, which each `lookFrom` sets going, and the step from one
pose to the next. From the air, the joined wood at Nacka's 4821 seam reads as one polygon,
with the outline `main` drew.

## Follow-ups

- The probe's `lookFrom` sets the reveal fade dissolving again on both builds; a frame-pair
  check of anything else wants a pose first and the pair after the fade.
