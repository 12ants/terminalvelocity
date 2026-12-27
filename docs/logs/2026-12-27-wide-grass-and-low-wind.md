# Wide grass and low wind

Date: 2026-12-27
Branch: `claude/project-thread-0tvsnc` (merged to `main`)
Worktree: none (in place)

## Scope

leonel, 2026-12-27: "add more options to super low wind and render origin (camera or player) also
increase biggest area by alot".

## What changed

- **Area** (`grassArea`, 20 to 3,000 %) is new: how far out the grass goes with its blades as they
  are, 0.3 to 42 m. Until now only Grass size did it, blades and all, to 11 m. The slider reads in
  metres.
- A wide circle cannot be as dense all over: 42 m of it at two hundred a square metre is over a
  million tufts. All of them stand near the middle and they thin out from there, so that no more
  than 40,960 are drawn (`fullFor`), and larger patches (2 and 4 m) keep the search short
  (`relay`). At most 1.1 million are planted, some 22 MB; past that Density adds no more.
- **Grass around** (`grassOrigin`): Player, as before, or Camera. The blades part at the player's
  feet either way. The camera is metres behind the player, so a small circle round it is out of the
  picture; the row says so.
- **Wind** has most of its slider's lower half for the smallest values (`fine` in
  `sliderCurve.ts`), in tenths of a percent. **Wind speed** (`grassWindSpeed`, 0 to 500 %) is new.
  The grass has wind uniforms of its own for it; the meadow's gusts keep the world's.

## Verification

In the browser at 18.1303, 59.3266: area at 16 and 42 m, both origins, wind at 0, 2.7 and 100 %,
and the panel on a phone's screen. Frame time there with the grass and without it, in one page in
software rendering: no difference as normal, 254 and 186 ms at 16 m, 213 and 145 ms at 42 m. Picking
what is in view takes 0.8 ms as normal and about 4 ms at the widest, when the camera has moved.

ESLint 0 errors, types clean, Vitest 5,150 passed and 3 skipped. Playwright `@lean`: 12 passed. The
full Playwright suite was not run.

## Not done

- Not timed on a phone.
- The grass out at 42 m is thin, and takes some seconds to grow in after the slider moves.
