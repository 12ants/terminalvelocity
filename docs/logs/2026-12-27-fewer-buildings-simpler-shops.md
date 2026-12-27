# Fewer buildings, simpler shops

Date: 2026-12-27
Branch: `claude/project-thread-xwhsd5`
Worktree: none (in place)

## Scope

"Have a smaller buildings budget and simplify the shops and gas stations insides."

## Buildings

- `RETRO_SKYLINE_DISTANCE` 380 to 320 m, `RETRO_BUILDING_DISTANCE` 375 to 315. The fog comes in with it (its cap
  goes from 0.0075 to 0.0085) and hides the ground and roads behind it as well.
- Trees, lamps and other props keep their distances (`RETRO_STREET_BASE`), and so does the Near facades setting.
- The cap on walls (`facadeInstances`, 14,000) stays: a city block in sight has some 3,000, so it isn't what decides.

## Insides

- Goods stand in runs of 1.3 m, one block each, not tin by tin. A gondola's block goes right through its spine.
- The fridges are one cabinet with door frames, without a glass door each, some of them swung open.
- Less litter (16 pieces at most), broken glass, grime and fallen ceiling tiles. A diner's chairs are stools of one
  block, its kitchen one worktop.
- The fittings are no longer drawn into the shadow map: they stand under the roof's shadow.
- Every spot E works at has the id it had, so a save's emptied shelves stay emptied.

## Measured

Boxes in a whole place, mean of eight ids:

| | Before | After |
| --- | --- | --- |
| Filling station, 14 x 10 m | 417 | 242 |
| Filling station, 24 x 16 m | 1,002 | 383 |
| Shop, 36 x 22 m | 1,940 | 538 |
| Diner, 24 x 16 m | 748 | 322 |

Round 18.0757, 59.3150 by day, four views: walls 3,631 to 2,937, triangles 9 to 23% fewer, draws about the same.
Frame times in software WebGL moved from 11% faster to 6% slower, which is noise.

## Trade-offs and things left undone

- The haze is a block nearer, which shows from roofs, bridges and the air, and hardly from the street.
- A shop has fewer things lying about.
- Not measured on a phone.

## Checks

Type-check and lint clean. Vitest: 5,109 passed and 3 skipped, and the one failure (a bridge pier test 700 m out, now past the
haze) passes with its bridge moved to 560 m. The `@lean` slice 12 passed. Numbers in `threeWorld.test.ts` follow the shorter sight.
