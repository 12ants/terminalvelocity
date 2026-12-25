# The bus is one model, inside and out

Date: 2026-12-25
Branch: `claude/project-thread-knhinb` (open)
Worktree: none (in place)

## Scope

1. "Update the bus model so it uses the glb model only."
2. "Improve the bus materials."

## 1. Only the GLB

The ride's bus was two buses: `bus_sl_red.glb` as an outer skin over a saloon, seats, wheels
and doors built in `busModel.ts`. All of that code is gone (about 1,850 lines down to 875).
The model now supplies every surface, and `busModel.ts` hangs its moving parts on pivots.

- **The model had to be cut up first.** Its doors were part of the body and its wheels one
  mesh. `scripts/build-sl-bus.mjs` clips the doors out along the doorway's edges, separates
  the four wheels and the steering wheel, and stores the lot in the bus's own frame. It runs
  offline from the original file (`git show fe44e2f:src/assets/models/vehicles/bus_sl_red.glb`),
  so the result can be rebuilt. The file went from 60 to about 140 KB.
- **The dimension sheet is measured off the model** (`BUS_DIMENSIONS`), not the other way
  round: wheelbase, track, wheel radius, floor and door. The opening seat, the driver, the way
  out and the rider's aisle follow it.
- **Node names use `part-surface`.** three.js strips `:` from node names when it loads.
- **Still made in code:** the text on the signs, the driver, two headlights and one saloon
  light. The model has none of them.
- **The lamp by the door became the saloon sign**, which reads STOPPING in red once a stop is
  asked for.
- The garage's SL bus uses the same file, so its wheels now turn and steer. Other players'
  buses were a plain box and now show the model.

## 2. Materials

The old file had few materials and one grey for most of the inside. Each surface now has its
own: red paint, black gloss trim, grey lining, dark floor, blue seats, yellow poles, rubber,
rims, chrome, tinted glass you can see through, and separate head, tail, reverse and turn
lamps. The skin's inner side is a separate lining, because painted red all the way through the
saloon read as a red box.

The lining is left out of the night lift the player's things get: glowing, the largest surface
aboard turned a half-asleep bus into a lit room.

## Trade-offs and things left undone

- **The raised rear seats cannot be walked to.** The model has a 0.6 m step there and no
  stairs, so the rider is held on the low floor.
- In the PS2 look, some panel seams show as dotted dark lines.
- Seen under a software renderer only, not on a phone.

## Verification

```
eslint .               # 0 errors, 362 warnings
tsc --noEmit -p .      # clean
vitest                 # 411 files, 4677 passed, 3 skipped
playwright @lean       # 11 passed
playwright, bus specs   # 5 passed (bus-alight, bus-interior-walk, driver-dialogue, opening-cinematic)
```

The New game ride was also played through by script: seated, stood up, walked the aisle to the
driver, asked for a stop, and was set down on the kerb.

## Follow-ups

- Stairs to the raised rear: in [`docs/todo/bus.md`](../todo/bus.md).
