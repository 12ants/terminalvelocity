# Less memory thrown away on a drive

Date: 2026-12-27
Branch: `claude/project-thread-pdtxe3`
Worktree: none (in place)

## Scope

leonel: "the game still stutters sometimes", and "continue" after the map pieces were put in
slices. Memory clean-ups were the longest stops left.

## What threw memory away

Chrome's sampling heap profiler over 36 s of the speed test's city drive, collected objects
included: 3,130 and 3,148 MB in two runs. The largest that could go without changing a result:

- `withinSag` (`roads/bridgeRailings.ts`), 350-364 MB: it read its numbers off objects whose
  fields differ from railing to railing, and each number read that way is boxed. The walk's
  places are plain `Float64Array`s now.
- The ground under a body beside a cutting (`tunnelGround.ts`): a function for each question and
  `Math.hypot`'s argument array. One function now, and `hypot2`.
- What is drawn of a mesh in view (`viewRuns.ts`): a typed-array view for every stretch copied.
  Short stretches are copied corner by corner.
- A deck's height (`bridgeDecks.ts`): three arrays emptied and filled for every point. Counted
  now, not emptied.
- The scratch arrays of `coarseRuns.ts`, kept from piece to piece, and `hypot2` for `Math.hypot`
  in `currentStreet.ts` and `viewWatch.ts`.

## Measured

| city by day, 36 s | before | after |
|---|---|---|
| memory gone through | 3,130, 3,148 MB | 2,374 MB |
| frames' tasks over 100 ms, processor slowed three times, two pairs run side by side | 28, 28 | 16, 18 |
| time in small clean-ups, same runs | 422, 417 ms | 413, 380 ms |

The large clean-ups come as they did, 46 and 65 ms before and 0 and 58 ms after: they follow
what is kept for a while (each new piece of map), not what is thrown away at once.

## Trade-offs and things left undone

- None to be seen. The arithmetic is the same to the bit.
- What is left is spread thin: no function is over 4% of it.

## Verification

- `pnpm perf:build -- --location Sergels`: the world's fingerprint is `85f1fea4` before and after.
- Lint 0 errors, types clean, Vitest 457 files, 5,065 passed, 3 skipped.
- `@lean` Playwright slice: 12 passed.
- PR 242 was merged in after that: fingerprint `220e76c2` with and without this change, lint and
  types clean, Vitest 458 files, 5,076 passed, 3 skipped. The browser slice was not run again.
