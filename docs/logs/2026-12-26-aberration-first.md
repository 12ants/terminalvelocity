# Chromatic aberration before every other effect

Date: 2026-12-26
Branch: `claude/project-thread-ps4q5f`
Worktree: none (in place)

## Scope

leonel: "make chromatic abberation render before any other effects, like ps2 look".

## What changed

It already came before the grade, the grain and the PS2 look's dither. But it was reckoned inside
the pass that antialiases, so only green was smoothed and red and blue stood out as jagged steps,
and bloom was made from the scene without its fringes. Now it is a pass of its own
(`LENS_FRAGMENT` in `src/world/render/postEffects.ts`), and FXAA and bloom read what it drew.

## Trade-offs and things left undone

- One more full-screen pass and target while the option is on. Reading each of FXAA's taps through
  the lens needed neither, but at Hornstull took 82 ms a frame against 73.
- The fringes are as wide as before, and the PS2 look still draws them at its 448 lines: they are
  up to two of its pixels wide in the corners.
- MSAA is resolved before any pass can run, so with it on the smoothing still comes first.
- Not measured on a phone.

## Verification

Frame times at Hornstull in software rendering, old and new in turn: 79.1, 77.5 and 77.8 ms before,
80.3, 81.0 and 76.6 after.

```
npx tsc --noEmit                  # clean
npx eslint .                      # 0 errors, 388 warnings
npx vitest run                    # 439 files, 4901 passed, 3 skipped
npx playwright test --grep @lean  # 12 passed
```

Photographed before and after by day at Hornstull.

## Follow-ups

None.
