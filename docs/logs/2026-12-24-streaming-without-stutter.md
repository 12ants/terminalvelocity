# Streaming without stutter

Date: 2026-12-24
Branch: `claude/project-thread-xwhsd5` (open)
Worktree: none (in place)

## Scope

"Try to avoid stuttering when the world streams in." Find the long pauses of the main thread
while the world follows a moving player, and take out the largest.

## How they were found

A helicopter flown from Hornstull eastwards for 40 s in headless Chromium, the processor slowed
three times and the drawing itself stubbed, with a CPU profile laid over the frames and the
browser's long tasks. Pauses fall in two kinds: tasks between frames, which no frame timer
shows, and frames whose build slice ran over.

## The map data came over in one lump

By far the worst: five or six pauses of 0.35 to 0.7 s, each time the player crossed into new
tiles. The worker decoded the tiles, sent every feature to the main thread, was sent them all
back to normalize, and sent the finished world over in one message. Structured clones of that
size are one task each, at both ends.

- The tiles' bytes go to the worker and stay cached here as bytes (`vectorTileSource.ts`); the
  worker keeps the decoded features (`decodedTiles.ts`), so nothing decoded crosses over.
- The finished world is split into parts of a few milliseconds or less (`worldParts.ts`) that
  the client pulls, three on their way at once. With one at a time a world came in one to two
  seconds late on a busy main thread; with three it lands within about half a second.
- Without workers the main thread decodes and normalizes as before (`decodeTilesHere`).

## Build steps with too much between yields

Bridge railings (`smoothRunJob`), passage mouths and playgrounds (a box test first), paired
decks and faired decks (`roadElevationProfile.ts`), overlifted roads, merge levels and the
structures' datums now yield inside their long loops. None of them changes what is built.

## The old world goes away over several frames

Swapping in a new world disposed of every mesh of the old one in the same frame that draws the
new one first. It is now retired and disposed of at half a millisecond a frame (`retire` in
`threeWorld.ts`), and all at once when the world itself is disposed of. Behind the curtain and in
tests, where nothing is drawn yet, it is still done at once.

## Trade-offs and things left undone

- The old world's buffers live a few frames longer, so memory peaks slightly higher at a swap.
- Left in frames over 50 ms at this slowdown: garbage collection, the first use of a shader
  program, `planRoadMarkingsJob`'s geometry, `openGroundJob`, `trafficSegments`.

## Verification

Two flights each, taking turns, main against this branch:

| | Main | This branch |
| --- | --- | --- |
| Pauses outside frames | 5 and 3, 89 to 715 ms | 1 and 0, 66 ms |
| Frames over 50 ms | 17 and 21 | 9 and 10 |
| Slowest frame | 134 and 125 ms | 87 and 84 ms |

The median frame is unchanged within the noise (14.7 and 17.1 against 18.0 and 16.5 ms). No
phone reading yet. Photographs at Hornstull show the same city.

```
pnpm lint       # 0 errors, 360 warnings
pnpm typecheck  # clean
pnpm test       # 397 files, 4,543 passed, 3 skipped (main merged in)
@lean           # 11 passed (before the last merge of main)
```

The full Playwright suite was not run.

## Follow-ups

- Read the stalls in a phone's next speed test report, then take the list above.
