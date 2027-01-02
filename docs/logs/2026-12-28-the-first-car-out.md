# The first car is out

Date: 2026-12-28
Branch: `claude/project-thread-elzb5f` (open)
Worktree: none (in place)

## Scope

The rest of "remove the gta sedan, and all old and unused vehicles": the first car, which only the
garage's "Car" row brought. It was a player mode of its own (`'car'`) all through the runtime.

## What went

- `carModel.ts`, `carPhysics.ts`, `CAR_ENABLED`, `spawnCar`, the garage row, its tank, its walk to
  the door and the moves in and out (`vehicleMoves.ts` keeps only the ease the seats and the horse
  use), and flooding, sinking and being put out of it (`waterSwim.ts`). No other vehicle ever sank.
- Its two spotlights, which stood in the scene at intensity 0 while it was hidden, because adding a
  light recompiles every lit material. Every lit pixel was charged for both.
- The physics world's ray-swept fallback for bodies over 50 m/s. Only this car had it, and only it
  went that fast (150 m/s); the street's cars top out at 42 m/s on Shift, 0.7 m a tick.

## What replaced it

- The mode before the first world has put the player anywhere was `'car'`, because the camera and the
  streaming followed the hidden car. It is `'unplaced'` now, and they follow an empty object at the
  start point.
- A teleport on foot still sets the walker down 2.4 m to the side of the point (`BESIDE_OFFSET`): the
  point is most often the middle of a road.
- `tests/physics/testCar.ts` is the old chassis, kept as the car the raycast vehicle, tire track and
  spray tests drive.

## Verification

```
tsc: clean. ESLint: 0 errors, 493 warnings.
Vitest: 490 files, 5323 passed, 3 skipped.
@lean: 13 passed (5.4 m).
vehicle-enter, rv and gta-vehicle-interaction specs: 6 passed (2027-01-02). The helicopter
and airplane cases first failed, on main too: they started at a saved place kilometres
from their staging spot. They now start at START_LOCATION.
Not run: the full Playwright suite.
```
