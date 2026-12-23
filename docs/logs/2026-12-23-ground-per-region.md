# Ground per region

Date: 2026-12-23
Branch: `claude/project-thread-922gwf` (open)
Worktree: none (in place)

## Scope

Deserts were green under sand-coloured houses. leonel picked "fix the ground abroad" from a
list of next steps. Paving on large squares is separate work.

## What changed

- `src/world/terrain/regionalGround.ts` holds, for each region, the bare ground's three
  colours, the lawn colour, how much lawn and wild grass grows, and how far landuse leans
  toward the local ground by who looks after it: tended (parks, pitches), sown (fields), wild
  (scrub, meadow, woods) or earth (yards, rock, sand, anything built).
- `groundTone.ts`, `groundGeometry.ts` and `surfacePattern.ts` read it. The lawn colour is now
  a uniform rather than a constant in the shader, since a shader can be compiled before the
  region is set.
- The Nordic region leans nowhere and grows everything, so its colours are the same numbers.

## Trade-offs and things left undone

- The lean is one colour for each region: the red ground of inland Australia and the pale
  sand of Dubai are the same.
- Seasons are not modelled.

## Verification

```
eslint .            # 0 errors, 318 warnings
tsc --noEmit        # clean
vitest run          # 368 files, 4291 tests passed, 3 skipped
playwright @lean    # 11 passed, in two shards
```

Photographed at nine places abroad. Visby looks the same before and after.
