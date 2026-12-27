# Wheels, hooves and feet stand on the street

Date: 2026-12-27
Branch: `claude/project-thread-2drbs6` (open)
Worktree: none (in place)

## Scope

"Make sure that roads, ground, kerbs and lips have correct hit detection, they seem a bit low."

## What was wrong

Physics answered for a street at grade with the terrain under it. The asphalt is drawn 4.2 cm
over that, and a pavement 8 cm over the asphalt. Measured at six places (Ringvägen, Slussen,
Skvaltan, Gullmarsplan, Hornstull, Odenplan), 60 000 points each, what is stood on against
the drawn triangles:

| | Wheels, hooves before | Feet before | All now |
|---|---|---|---|
| Carriageway | 4.2 cm low | 4.2 cm low | exact |
| Pavement | 12.2 cm low | exact | exact |
| Kerb stone's lip | 13.4 cm low | 1.2 cm low | exact |
| Ground, decks | exact | exact | exact |

## What it does now

`streetFooting.ts` looks up the drawn triangles of the tile's streets, `sidewalks.ts` those of
the pavements, islands and kerb stones, and `World.groundRiseAt` gives how far they stand over
the ground. `composeGroundHeight` adds it to the terrain, so all that asks physics for the
ground has it: cars, the bus, horses, enemies, loose props, bullets. Pavements on
decks come through `deckPavementAt`, at their own heights.

- **A rise, not a height.** A snapshot's ground is swapped before its streets are built. A
  height kept from the old ground would hold a car in the air until they were.
- **Platforms are left out** (`MAX_STREET_RISE`): they have colliders, and as ground they would
  throw up a wheel that came against their side.
- **The ground's normal beside a kerb** (`slopeOver` in `physics/world.ts`) is the slope the
  point is on. Taken across the step it was a 13 degree bank, pushing parked cars off kerbs.
  Rises over 0.2 m between samples keep the old rule: a cliff has to stop a car.
- **Regrounding** measures from the street, or each new snapshot lifted every body on one.

A car over a 16 cm kerb at 3 to 25 m/s keeps a wheel down and leans under 5 degrees, so the
suspension was not touched.

## Trade-offs and things left undone

- A ground query costs 0.6 to 1.0 us instead of 0.2 to 0.4 in Node, a couple of hundred a tick.
  Not measured on a phone.
- A railway's gravel bed is still not stood on (about 12 cm low).
- A horse takes a kerb in one step rather than easing onto it.

## Verification

```
eslint src tests e2e  # 0 errors
tsc --noEmit          # clean
vitest run            # 451 files: 5025 passed, 3 skipped, newest main merged in
playwright @lean      # 12 passed
```
