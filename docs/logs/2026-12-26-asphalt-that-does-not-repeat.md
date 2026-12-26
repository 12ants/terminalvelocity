# Asphalt that does not repeat, and a shade at the kerb

Date: 2026-12-26
Branch: `claude/project-thread-ps4q5f`
Worktree: none (in place)

## Scope

leonel: "make the roads look better and not so reperetive with a bigger pattern and small dark area
next to the kerbs".

## Why it repeated

A fault, not a small texture. `roadHash` was `fract(cell * vec2(127.31, 311.7))`: of a whole number
that keeps the .31 and the .7, so every noise on the asphalt came round after ten cells north or
south (correlation 0.87 between a cell and the tenth from it). The grain repeated every 0.8 m and
3.7 m, the relaid patches every 23 m and 90 m. It also ran out of single precision away from
`WORLD_ORIGIN`: at 5 km the grain had 15 different values where it should have thousands, and the
finest 2, which is what drew long streaks up the streets of the inner city.

`src/world/render/gridHash.ts` wraps the cell at 1024 first and hashes it without those factors.
`wetness.ts` had the same function for its puddles and takes the new one, so puddles have moved.

## The bigger pattern

- The largest patches were 9 m. They are now the ground's own broad noise (34 m patches in two
  layings that never repeat within sight, `surfacePattern.ts`), with patches of about 5 m breaking
  their borders. Two texture reads replace one worked-out noise.
- The tone goes further with it: up to 22 % either way at the very most, from 6 %.
- The grain's two sizes lie at an angle to each other, so neither shows its grid.
- Cracks come from a 12 m tile. The lookup is pulled about by the broad noise, up to 7 m either
  way, so the same crack does not come again up the street.

## The kerb

The gutter strip was there already, but only as dirt in stretches. Now a shade runs all along it,
0.34 at the kerb and gone 0.38 m out. No geometry was added.

## Trade-offs and things left undone

- Cracks lie in other places than before, as do puddles and worn paint.
- No relaid rectangles or manhole covers. A sidewalk's cracks still come from the 12 m tile.
- Not measured on a phone.

## Verification

Frame times at Hornstull in software rendering, old and new in turn: 97.9 and 106.1 ms before,
103.6 and 100.4 after. The same 142 thousand triangles.

```
npx tsc --noEmit                  # clean
npx eslint .                      # 0 errors, 386 warnings
npx vitest run                    # 435 files, 4867 passed, 3 skipped (4 of the new file's on a second
                                  #   run, its limit on equal values having been set too high)
npx playwright test --grep @lean  # 12 passed
```

Photographed before and after at Hornstull, on Södermalm and in Nacka, by day, at night and in rain.

## Follow-ups

In `docs/todo/rendering.md`.
