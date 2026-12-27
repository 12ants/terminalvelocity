# Bridge edges are built in slices

Date: 2026-12-27
Branch: `claude/project-thread-pdtxe3`
Worktree: none (in place)

## Scope

The game was checked against the "100 Three.js tips" guide. leonel picked the first item of
the list that came out of it: remove the longest pauses when new streets load.

## What paused

The speed test's city drive, profiled in headless Chromium with the draw calls stubbed out and
the processor slowed three times, had two build steps that ran in one go:

- `deckKerbsJob` (`roads/deckKerbs.ts`): its last loop asked every point of every kerb at a
  joint how far it is from every street near *any* joint, with no yield.
- `deckGutters` (`roads/deckEdges.ts`): a whole deck's gutters in one call, each piece asking
  the deck's height or searching for the piece after it.

## What changed

- The kerbs ask a street's box before its line. The box holds the whole carriageway, so a point
  outside it is always further off than the test asks. The loop also yields per side of a joint.
- The gutters are a generator, `deckGuttersJob`, that yields every 48 pieces or points. The
  search for the next piece is as it was: a coarser grid would be quicker but could break a tie
  between two equally near pieces the other way.

Longest single stay in each step, same drive and slowdown, one run of each:

| step | before | after |
|---|---|---|
| `deckKerbsJob` | 199 ms (247 in all) | 5 ms (25 in all) |
| `deckGutters` | 69 ms (194 in all) | 12 ms (204 in all) |

## Trade-offs and things left undone

- The gutters take as much work as before, spread over more frames.
- The number of frames over 50 and 100 ms in the drive did not change between the two runs (41
  and 43, 8 and 8). Much of that is the drawing itself and the speed test's own closing
  measurement; one run each is too few to say more.
- The build's worst slice at Sergels Torg is still 90-180 ms in Node: other steps are next.

## Verification

- `pnpm perf:build -- --location Sergels`: the world's fingerprint is `aa99affb` before and
  after, in every run. The street layer's fingerprint varies between runs of the *old* code too
  (its lamp count does), and the differing values seen with the new code were seen with the old.
- Lint 0 errors, types clean, Vitest 448 files, 4,986 passed, 3 skipped.
- `@lean` Playwright slice: 12 passed.

## Follow-ups

- Find why the number of street lamps a street layer builds varies from run to run.
