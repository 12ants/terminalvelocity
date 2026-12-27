# Town streets stay level over the ones below

Date: 2026-12-27
Branch: `claude/project-thread-pmav01` (open)
Worktree: none (in place)

## Scope

1. "Fix the bridges and roads and pavements on Malmskillnadsgatan."
2. Be critical of the after pictures, and go on until it is right.
3. Do the same at more places: driveable, walkable and realistic.

## What was wrong

In life Malmskillnadsgatan runs along a ridge at 17 to 25 m and three streets are cut through under
it at 11 m. The game's ground is a 64 m grid, which has no such ridge: everything there lies at 10.5
to 13 m. So each bridge was lifted over its street. The street went 11, 15.6, 11, 14, 12.4, 16 and
14.4 m, on a bank with railings along the tops of the shop windows.

## The lower street goes down

Two ways out were weighed. Raising the ground to the real ridge needs a finer grid than the
default and would put every house round it on a slope. Digging the lower streets keeps the ground
and the doors, and the cuttings for tunnels' ramps were there already. So a short street bridge
among houses (`townBridges.ts`) stays at its street's height, and what it crosses is dug:

- by 4.2 m from road to road, not the 4.9 m of the open country. 3.8 m of headroom is a bus and a
  tram; every decimetre more is a metre and a half of ramp in a street with junctions close by.
- as far down as the junctions let it at a dig's grade. The bridge is lifted for the rest (0.2 to
  0.4 m at Kungsgatan, 4 m at Klarabergsviadukten, whose lower streets are held).
- never under 2 m over the sea.

Malmskillnadsgatan is now 10.5 to 12.5 m all the way. Hamngatan goes down to 6.5 m, Kungsgatan to
8.1 and Mäster Samuelsgatan to 8.4. Kungsgatan passes under two bridges a hundred metres apart and
came up three metres between them; it stays down.

Seventeen bridges in the 40 surveyed places are changed by the rule.

## What the pictures showed

Each of these came from looking at an after picture and not from a count:

- **A house stood in the street.** The map has a low building under the bridge at Mäster
  Samuelsgatan. Up to 9 m tall, it goes.
- **A strip of ground two metres thick stood between Hamngatan's halves**, railed on both sides.
  Two dug carriageways up to 5 m apart are one cutting now. The first version opened the outer
  walls too, wherever a road's own next piece came within reach: the other road has to lie further
  out than the wall, and run the same way.
- **The wall where such a strip begins had a slot in it** (Danvikstull), open to under the world.
  Each road found its own half's end, a metre or two apart. It is one wall now, by the further one.
- **Railings stood out in the pavement.** Bridges are mapped to thirty metres past their walls.
- **A line ran across the street at every bridge's end.** Two causes: a deck is a straight line and
  stood 2 to 9 cm over the ground under it, and its end wall is drawn nearer than it is, so it showed
  through the asphalt over it even when level. So no road hovers less than 10 cm now, anywhere, and
  a level bridge is a deck only over the drop: the rest is the ground's own surface.
- **The pavement stepped 8 cm where a bridge began** south of Kungsgatan: the ground falls away
  there and the deck came up over it in its last two metres. It comes up at 2.5 cm a metre now, from where the deck begins. Eased
  from the bridge's mapped end instead, as first tried, it still began 4 cm up: a dark line across
  the pavement that the numbers at the way's end did not show.
- **Tram rails stayed up in the air** over a dug street that runs dead straight along an axis: two
  parallel lines' bounding boxes never overlapped. A test found this one.
- **A knot of steel stood on Klarabergsviadukten** and three more bridges, old ones: a railing went
  round every tooth in a deck's outline.
- **A railing reached out over the road at Sergels torg**, past its traffic island. A cutting's wall
  runs on under the asphalt of the junction it comes up in, and its railing with it.

## Trade-offs and things left undone

- The lower streets have walls and railings where in life there are shop fronts at both levels.
- Ramps are up to about 10 % on Hamngatan.
- The pavement in a cutting is 1 m wide.
- What is left is in [the backlog](../todo/rendering.md).

## Verification

Driving every road at 40 places (`scripts/road-survey.mjs`, as played), before and after:

| | before | after |
|---|---|---|
| jolts | 127 | 127 |
| steps | 0 | 0 |
| bumps | 67 | 52 |
| warps | 59 | 50 |
| leans | 149 | 145 |
| ledges | 33 | 34 |
| banks | 5 | 9 |
| ramps steeper than planned | 10 | 15 |

The four new banks are one spot at Danvikstull. Build times are the same within the noise: 3.54 to
3.64 s before and 3.57 to 3.64 s after at Hötorget.

`pnpm lint` (0 errors), `pnpm typecheck`, Vitest (5,098 passed, 3 skipped, 459 files) and `@lean`
(12 passed). The full Playwright suite was not run. Not timed on a phone.
