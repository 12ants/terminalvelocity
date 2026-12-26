# Smaller shades at the foot of things, none on houses, and a narrower road edge

Date: 2026-12-26
Branch: `claude/project-thread-ps4q5f`
Worktree: none (in place)

## Scope

leonel, of the two changes of 2026-12-25 (`2026-12-25-a-shade-at-every-foot.md` and
`2026-12-25-road-edges-in-the-grounds-colour.md`): "make both changes more subtle and closer
radius", then "disable on buildings".

## The shade at every foot

- Strength 0.64 to 0.42. Reach 0.32 m plus 0.12 per metre of height, at most 0.75, to 0.2 m plus
  0.06, at most 0.4.
- Houses have none. The code that planned it is removed rather than switched off: it was most of
  the patches and most of the work, and git has it.

## Road edges

`CREEP_REACH` 0.72 to 0.36 m: the ground's colour comes half as far in over the asphalt. How it is
coloured and lit is unchanged, so there is still no pale line at night. The soft strip outside the
edge is the width it was: it lies in the ground's own colour, so it does not show.

## Trade-offs and things left undone

- With the walls' shade gone, the thin light line the sun's shadow map leaves along the foot of
  some shaded walls shows as it did before 2026-12-25.
- Not measured on a phone. There is less to draw than before, not more.

## Verification

```
npx tsc --noEmit                # clean
npx eslint .                    # 0 errors, 386 warnings
npx vitest run                  # 434 files, 4861 passed, 3 skipped
npx playwright test --grep @lean  # 12 passed
```

Photographed before and after on Södermalm, in Nacka and on Djurgården, the last at night too.

## Follow-ups

None new.
