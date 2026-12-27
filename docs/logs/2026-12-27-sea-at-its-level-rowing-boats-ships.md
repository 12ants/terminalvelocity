# The sea at its level, rowing boats, and the map's ships

Date: 2026-12-27
Branch: `claude/project-thread-xmxl6g`
Worktree: none (in place)

## Scope

leonel: "correct the ocean heights and add a row boat which is more common thar motor boats.
make the mapped boats huge".

"The mapped boats" was read as the real ships that lie in the map (af Chapman, the hotel ships
at Söder Mälarstrand), which came out as houses five metres high standing on the water.

## 1. Heights

Measured first. The sea was drawn at 1.02 m in town, 1.14 at Hammarby and 0.02 at Danvik; a
sliver of Mälaren at 3.6, Norrström at 5.9. A water's level was read off the 64 m ground, whose
nodes near a shore are the mean of water, quay and hill.

- **`waterLevels.ts`**: the ocean is at 0. What opens on to it lies at most 1 m over it (Mälaren
  behind its locks), and docks at its level. Waters that touch no sea keep their survey.
- **`shoreGround.ts`**: with the sea down, the quays at Nybroviken stood 4.2 m over it, where the
  survey has 1.5. The nodes round a shore are lowered, those out on the water first, until the
  ground meets the shoreline 1.2 m over the water. Only downwards, and a node on land by no more
  than the larger of 1.5 m and a quarter of its height, so a cliff stays one. Only the coarse
  grid: a finer one has its shores right.
  On the main thread in slices, since neither the worker nor the bake has the water; the ground
  under a landmark by the water is levelled again after it.
- **`waterBasin.ts`**: where a higher water meets a lower one (Slussen, Norrström) there is a
  face between them, or one could look in under the sheet.

| | before | now | survey |
| --- | --- | --- | --- |
| sea, in town / Hammarby | 1.02 / 1.14 | 0.02 / 0.02 | 0 |
| Mälaren from Danvik | 3.6 | 1.02 | about 0.9 |
| quays at Nybroviken | 4.18 | 1.52 | 1.53 |
| shore at Danvik | 5.48 | 2.29 | 1.34 |

## 2. The rowing boat

`boat_row`, 54 of every 100 moored boats; the five with motors share the rest. The old
"rowing boat" had an outboard and is now called a skiff. It is rowed facing aft, the oars going
with the stroke and the pace with them; turns lying still, by one oar; burns nothing and shows
no gas gauge. With nobody aboard the oars lie in the hull's own mesh, so moored it is one draw.

## 3. The ships

The tiles keep only a footprint. `mappedShips.ts` takes out of the buildings what is at least
24 m long, three times as long as wide, and wholly on water. `shipField.ts` moors a ship there:
50, 95 or 155 m, the largest that is no more than 2.4 times the real length and finds water for
the whole of itself. They are boats like the rest: boarded from the quay by gangways, driven,
ten seats. Seen from 650 m. A long hull asks the water down its sides too, or a jetty would pass
between two points of it, and the camera stands off by the length.

## 4. Boats hopping

A boat driven from Nybroviken was thrown 1.5 to 2.4 m into the air for a second.
`regroundBodies` lifts whatever rests on the ground on to a new snapshot's ground, and that
ground goes on under the harbour. Carried bodies (boats, trains) are now left out.

## Trade-offs and things left undone

- Streets along the water lean more: 4070 m of 56 km surveyed, from 1884, nearly all by 0.08 to
  0.10, the worst unchanged at 0.20. Grading them level again raised the quays to 3.2 m.
- The world has at most three sizes of ship, none a sailing ship: af Chapman is a steamer.
- A few mapped ships get no berth, where not even the 50 m one has room.

## Verification

- `tsc --noEmit` and `eslint .`: no errors. Vitest, with the newest main: 5259 passed, 3 skipped,
  473 files.
- `@lean` Playwright: 13 passed, before the last merge of main; `boats` and `app-smoke` again after.
- Landmarks by the water stay level: City Hall and the Vasa Museum within 0.2 m under the walls.
- Played: rowing and stepping off at Nybroviken; the 50 m and 155 m ships driven at Söder
  Mälarstrand; af Chapman's berth.
- Ships there: 61 draws and 20,384 triangles a frame, against 63 and 20,733 on main with eight
  small boats in the same view. A berth is worked out once, in 0.2 to 13 ms.
- Not timed on a phone.

## Follow-ups

In [`docs/todo/vehicles.md`](../todo/vehicles.md).
