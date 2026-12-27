# A calmer flicker, in step with its light

Date: 2026-12-27
Branch: `claude/project-thread-f7dw9k` (merged to `main`)
Worktree: none (in place)

## Scope

"reduce the intensity of the flickering lights and ad signs and make sure the light and light
source are in sync"

## In sync

The lens is flickered by a shader and its pool by the CPU, from the same formula, but the rolls
came from `fract(sin(n * 127.1) * 43758)`. With arguments up to half a million, a GPU's 32 bits
are 0.03 apart, so the two rolled different numbers. Run through a real vertex shader at 4,000
clocks, seeds and tiers, the old formulas disagreed on 8, 43, 69 and 8% of tiers 1 to 4.

- The hash is now one of whole numbers, the same to the last bit on both sides: 0 of 4,000
  disagree, two hours into a session too. Seeds are held in steps of 1/65536 for it.
- Shaders evaluate it per vertex, not per fragment. A light has one level, an interpolated seed is
  not quite the seed, and it is less work.
- Pools were looked at 20 times a second and redrawn for changes over 0.1. Now every frame and
  over 0.02. The curves are steps instead of hums, so this sends hardly more: 16 uploads a second
  against 14.
- They flicker within 160 m rather than 90: past that a lens flickered over a steady pool.

## Gentler

| Tier | Level before | Level now |
| --- | --- | --- |
| Aging | dips to 0.52 | dips to 0.8 |
| Intermittent | 0.08 to 1 | 0.6 to 0.95 |
| Failing | 0.05 to 0.98, 13 to 18 beats a second | 0.5 to 0.85, 9 beats |
| Nearly dead | 0.03, bursts of 0.88 | 0.16, bursts of 0.42 |
| Just broken | flashes from 1 | flashes from 0.7, as rapid as before |

Lit boards: poster 1.6 to 0.72, glow 0.85 to 0.32, pool 0.8 to 0.36, real light 36 to 16.

## Trade-offs and things left undone

- Which lamps are failing has changed, as the tiers are rolled with the new hash. Shares are the same.
- Not timed on a phone. Here `setAnimationTime` takes 0.01 ms a frame on average, as before.

## Verification

```
eslint                      # 0 errors, 476 warnings
tsc --noEmit                # clean
vitest                      # 479 files, 5284 passed, 3 skipped
playwright --grep @lean     # 13 passed, in two shards
```

## Follow-ups

- None.
