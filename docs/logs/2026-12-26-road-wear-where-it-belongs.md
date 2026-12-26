# Road wear where it belongs

Date: 2026-12-26
Branch: `claude/project-thread-ps4q5f`
Worktree: none (in place)

## Scope

leonel: "add more randomness to road patterns and some tare to areas usually affected by that type of
tare. and make it all subtle".

## More randomness

- Older stretches are paler, a little warmer and rougher, newer ones darker, cooler and smoother:
  one number for all three, from the ground's noise at two scales.
- Cracks come in stretches. Followed all the way, some closed into rings that looked drawn on.
- The grain comes from a baked 8 m tile (`asphaltData` in `wearTextures.ts`), read at a place pulled
  about by the broad noise, so that no tile lies square to the next.

## Wear by place

- **Wheel paths**: a net of cracks (crazing) in both wheel tracks, in some stretches.
- **Before a junction**: oil down the lane's middle, more scrubbing in the tracks, crazing sooner.
  `roadMarkings.ts` tells the track strips how near they are to where cars wait: the end the lane
  is driven to, by the driving side, over 30 m. It goes in an attribute the tracks did not use.
- **An edge with no kerb**: crazed from the edge in.
- **Beside a kerb**: one crack a hand or two out, in stretches.

The cracks fade by 24 m and are left out at a low automatic quality, like those there were.

## Cost

The first version was 3 to 4 % slower a frame. What brought it back: one read of the broad noise
instead of two, and a strip's pixels that show nothing are dropped before they are lit, since most
of a wheel track's strip is empty. Old and new in turn at Hornstull, software rendering: 62.0, 57.3,
58.5 and 59.3 ms before, 64.1, 58.0, 57.4 and 59.0 after. That was before `noiseLattice.ts` came in
from main; its noise stays in the parts not named here. No new shader variant and no new geometry.

## Trade-offs and things left undone

- No relaid rectangles, manhole covers or drains.
- Paint wears by noise alone, not more where wheels cross it.
- Not measured on a phone or on real graphics hardware.

## Verification

```
npx tsc --noEmit                  # clean
npx eslint .                      # 0 errors, 388 warnings
npx vitest run                    # 441 files, 4917 passed, 3 skipped
npx playwright test --grep @lean  # 12 passed, before #209 came in from main
```

Photographed before and after on Djurgården, at Hornstull and on Södermalm, by day, at night and in
rain.

## Follow-ups

In `docs/todo/rendering.md`.
