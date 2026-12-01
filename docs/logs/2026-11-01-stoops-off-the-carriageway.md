# Stoops off the carriageway

Date: 2026-11-01
Branch: `ccr-746c7895-1baun6` (open; restarted from `main` after the previous rounds were merged)
Worktree: none (in place)

## Scope

A fourth "continue" on the facade follow-ups in `docs/TODO.md`. Taken as: "A stoop can
reach into a narrow street." `resolveDoorstep` kept a step off other buildings and the
water but knew nothing about the street. A stoop could stand out on the asphalt, and
since nothing collides with one, the bus drove through its steps.

## How often, measured first

A throwaway probe (not committed) loaded real snapshots through the MapLibre provider. It
solved every building's facade record, then tested each doorstep's four corners against
every ground-level carriageway's half-width:

| Snapshot | Doorsteps | On a carriageway | Wall itself inside the drawn road |
|----------|-----------|------------------|-----------------------------------|
| Nacka (start) | 312 | 1 | 0 |
| Gamla stan | 510 | 14 | 9 |
| Södermalm | 650 | 28 | 11 |

So: rare in the suburbs, a few percent in the old town. In about half of the old-town
cases the drawn road reaches the wall itself: the provider widens roads past OSM's lane
widths for driving (`widths` in `maplibreProvider.ts`), and a lane between two terraces
is narrower than the 8m a `street` is drawn at.

## The carriageway index (`roads/carriagewayIndex.ts`, new)

**Why not `roadClearance`'s grid.** `isPointOnAnyRoad` files every way in the array it is
given, footways included. Over Nacka's whole snapshot that is about 90 000 segments,
measured at 120ms to file in one block. A facade record is solved inside a build slice, so
the first door would have paid it.

**What it files instead.** A doorstep only stands against a building. So the index:

1. marks the 40m cells within 15m of any footprint (the widest half-width, 12m, plus the
   query reach, 3m) in a flat `Uint8Array` over the buildings' extent;
2. walks the roads and keeps the segments of ground-level carriageways whose box touches
   a marked cell;
3. grids those.

That is 1 000 to 3 000 segments. The walk yields every 1 000 roads and every 1 000
buildings.

**The first version was slower.** It keyed near cells in a `Set<number>` and allocated a
bounds object per segment before testing it. The keys ran past V8's small-integer range,
so each was a heap number, and the build cost 40 to 70ms in Gamla stan. The flat array,
range-checked before every key as `spatialGrid.ts` does, and allocating only for the
segments kept, brought it to:

| Snapshot | Roads | Total, cold | Slices | Worst slice |
|----------|-------|-------------|--------|-------------|
| Nacka | 5 602 | 11ms | 8 | 2.5ms |
| Gamla stan | 23 402 | 14ms | 26 | 1.8ms |
| Södermalm | 22 488 | 14ms | 25 | 1.6ms |

Warm, Gamla stan's index costs 4 to 7ms in total.

**What counts.** `isGroundCarriageway`: a kind the bus drives (`isBusDrivableKind`:
physical, not the path family), and not a bridge or a tunnel. A footway is the pavement a
step belongs on. A bridge passes over the street and a tunnel under it. A ford counts.

**The test.** `reaches(polygon, margin)` is the exact distance between each candidate
segment and the polygon, zero where they cross. A way drawn with two points a kilometre
apart is still met where it passes the step. The margin is 0, so the drawn road's edge
is the kerb.

`segmentsCross` moved from `doorstep.ts` into `geo.ts`, so the doorstep's overlap test and
the index share it.

## The doorstep

`resolveDoorstep` refuses a footprint the index reaches, as it refuses one running into a
neighbour. The fallback in `facadeRecords` is unchanged. A stoop that does not fit tries a
single step (0.65m), and if that does not fit either there is no step. The door then
stays at grade and opens straight onto the street.

On the same snapshots, every doorstep on a carriageway went. In Gamla stan all 14
went. On Södermalm 23 went and 5 fell back to a single step. Doors themselves are
unchanged: 740 and 799.

`threeWorld` builds the index once per snapshot (`carriagewaysFor`, the same shape as
`storefrontMatchFor`). It yields it into both places that solve facade records: the
buildings layer, and the neon stage. With facades off it is not built.

## Trade-offs and things left undone

- **The kerb is the drawn road's edge.** Where the provider's widened road covers a real
  pavement, a stoop that stood on the pavement in life now goes. A lane between terraces
  is the case that loses steps, and it is also the case where the bus drove through them.
- **Canopies, awnings and balconies are not checked against the street.** They are
  overhead. The bus is about 3.2m tall and a door canopy sits at about 2.4m, so a bus
  hugging the kerb in a narrow lane can still clip one.
- **Records solved outside `threeWorld`** (tests, the preview page) get no index unless
  they pass one, and are unchanged.

## Verification

```
pnpm lint       # clean
pnpm typecheck  # clean
pnpm test       # 182 files, 2288 tests (9 new), all passing
pnpm test:e2e   # 30 passed (21.5m)
```

Each new doorstep test, and the threeWorld one, was checked to fail with the road check
switched off (and with `threeWorld` not passing the index).

## Follow-ups

In `docs/TODO.md` under "Facades, next steps".
