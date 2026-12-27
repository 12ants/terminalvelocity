# A new, simpler bus with a silhouette at the wheel

Date: 2026-12-27
Branch: `claude/project-thread-knhinb`
Worktree: none (in place)

## Scope

"Create a new bus model inspired by the old glb one, but simpler and no driver, just a dark
silhouette." Read as: a plain dark shape in the driver's seat in place of the modelled driver.

## The model

`scripts/build-sl-bus.mjs` used to cut up a downloaded bus. It now builds one from nothing:
the body is an outline with its corners cut off, lofted through five heights, and the rest is
boxes. Length, height, axles, doors and window band are the old bus's, so the route, the
suspension, the way out and the opening's seat needed no change.

- 9,446 triangles became 3,272, and the file 240 KB became 100. What is left in the file is
  mostly the paint's sheet of faint wear, which is the same as before.
- **One level floor.** The old one rose 0.6 m behind the door with no stairs, so the rider was
  held in the front half. The rear seats now stand on the same floor, with a gap to walk
  through, and the rider can go to the back row.
- Gone: moulded headlamps, number plate, wipers, chrome, vents, the inner mirror.
- The front door is drawn shut and does not open, as before.

## The driver

One shape in an unlit near-black, so no lamp or sunset ever shows a face on it. It stays in
code and out of the GLB because the garage's bus is the same file, and there the player drives.

## Trade-offs and things left undone

- With the rider at the back row the camera sits behind the bus and looks in through the rear
  window. That the camera may leave the shell was decided on 2026-10-31.
- Not looked at on a phone.

## Verification

```
eslint .               # 0 errors, 452 warnings
tsc --noEmit -p .      # clean
vitest run             # 464 files, 5,147 passed, 3 skipped
playwright @lean       # 12 passed
playwright, bus specs  # 5 passed (bus-alight, bus-interior-walk, driver-dialogue, opening-cinematic)
```

Looked at in a standalone viewer by day and night, inside, outside and with the doors open,
and ridden in the game from WAKE UP to the driver and back to the last row.
