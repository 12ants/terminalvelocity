# A one-minute speed test to run on the phone

Date: 2026-12-23
Branch: `claude/project-thread-xwhsd5` (open)
Worktree: none (in place)

## Scope

Every speed-up so far was measured in software rendering on a server. The one phone reading
is "about 10 fps on 35% quality", which says nothing of where the time goes. Asked for: a
button that records a one-minute drive on the phone and gives a short report to paste back.

## What it records

Menu > Speed test. `src/performance/speedTest.ts` times each frame's parts (building the
world, ticks, physics, handing over the drawing), the pieces and triangles drawn, quality,
speed and memory, and writes a plain-text report.

- **It waits for the street**, 20 s at most, before the minute starts. In the first try the
  minute began in an empty world, and the report described loading, not driving.
- **"Other work and waiting" is what is left of a frame** after the game's own parts. The
  graphics chip's own time comes from `EXT_disjoint_timer_query_webgl2`. Where the browser
  lacks it, a large rest with small game parts points at the graphics chip, but the rest of
  the page's work is in there too.
- **A gap over 2 s is left out** as the page put away. A stall that long is left out too, so
  the report counts the gaps.
- **Middle and slow (95%) values**, not averages: one long stall would hide the usual frame.
- Nothing is sent anywhere. The report holds the place, the device's graphics name and the
  settings, and leaves the phone only when it is copied.

## Trade-offs and things left undone

Not yet run on a real phone; that is what it is for. With no test running each mark is one
early return.

## Verification

```
eslint             # 0 errors, 325 warnings
tsc --noEmit       # clean
vitest run         # 371 files, 4,304 passed, 3 skipped (on the newest main)
playwright @lean   # 11 passed (run before the newest main was merged in)
```

Pixel 7 landscape in Playwright: recorded the minute from the menu, copied the report. That
browser does not tell the graphics chip's time, so that line is covered by a unit test only.
The full e2e suite was not run.

## Follow-ups

- Read a report from leonel's phone and pick the next speed-up from it
  ([todo](../todo/performance.md)).
