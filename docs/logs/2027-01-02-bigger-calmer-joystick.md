# A bigger, calmer joystick on phones

Date: 2027-01-02
Branch: `claude/project-thread-luj8td`
Worktree: none (in place)

## Scope

leonel: "improve the mobile controls by making the joystick bigger and less sensitive".

## Bigger

The ring goes from 112 to 160 px, and from 96 to 136 px on a low phone on its side. Under
342 px of width it shrinks (138 px at 320) so it stays clear of the buttons. The size is the
CSS variable `--touch-stick`, and the knob and its travel are shares of it. Before, the travel
was 46 px on both ring sizes.

Upright, `--touch-lift` raises the hint, spoken lines, fuel gauge, stamina and combat strip by
as much as the stick grew. On its side, spoken lines and panels are narrower instead.

## Less sensitive

`src/ui/joystick.ts`:

- The knob travels 64 px to full instead of 46, so each pixel counts for less.
- Steering follows a 1.6 power curve: half way over steers 0.24 where it was 0.5. Full lock is
  still at the rim. The throttle has no curve: it would cost a diagonal push half its speed and
  drop the horse from a canter to a trot.
- The dead zone is per axis, 15% each, and ramps from nothing. It was round and cut off hard.
  A thumb held hard left and a hair low was also a touch of reverse, which a moving car
  answers with its full brakes (`sedanForces`).

## Trade-offs and things left undone

- The feel was not tried on a real phone. `AXIS_DEADZONE` and `TURN_CURVE` are the two numbers
  to change.
- No setting for the size or the sensitivity.
- Drag to look around is untouched.

## Verification

```
pnpm check      # lint 0 errors, typecheck clean, 5356 tests passed, 3 skipped
pnpm test:lean  # 13 of 13 @lean specs
playwright test e2e/hud-mobile.spec.ts --grep "touch actions"  # 3 of 3
```

`hud-mobile.spec.ts` now also holds the stick at 136 px or more and 16 px clear of the buttons
at 320, 390 and 568 px of width. The stick was dragged in the running game at 412x839 and
844x390: the walker followed it, and the knob returned on release.
