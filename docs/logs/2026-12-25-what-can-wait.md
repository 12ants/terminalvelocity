# What can wait, and a map read sooner

Date: 2026-12-25
Branch: `claude/project-thread-xwhsd5` (open)
Worktree: none (in place)

## Scope

1. "Don't have auto quality on as default."
2. "Try to reduce initial load time."
3. "Don't load in the static cars at the beginning, or the cars that are undriveable."

## Automatic quality is off by default

A browser stores every option when one is changed, so a stored `true` says nothing about a
choice: revision 11 reads one from before as off. Off, a phone draws the full picture however
slowly. It is one switch away (Settings, Graphics).

## The map is read sooner

- **It waited for React.** The area file was preloaded, but only asked for, and the worker that
  parses it only started, once the renderer stood. `main.tsx` now starts it (`firstArea.ts`),
  and the runtime takes that answer when it asks for the same area.
- **It arrived in thirty parts.** They exist so a world streamed in under a moving picture does
  not freeze it (2026-12-24). Behind the curtain each part waited its turn between slices of
  the shader warm-up: 1.8 s for a world long since parsed. A page's first world comes whole.
- **It was 10 MB of JSON.** `areaPacking.ts` writes points as steps in centimetres and lists as
  columns: 4.9 MB, 1.69 to 1.00 MB on the wire. It unpacks to the same object, checked on all
  seven shipped areas. The one thing rounded is a street name's direction, to four decimals.
- **NEW GAME's own area is fetched behind the title** (`prefetchIntroArea`), 1.5 s after the
  title's world stands, so its page finds it cached. Not with data saving on.

## What can wait

- **The shader warm-up** builds a small world with every material there is, for places the
  player has yet to reach. It ran beside the first build and had up to half the thread. It now
  works while the map is on its way, stands aside until the world is built, and goes on after
  that at a tick of 6 ms every 60. The world compiles what it draws itself.
- **The parked cars**, the ones to drive and the car parks' still ones, wait with the
  landmarks: until the world has stood finished for 1.5 s, on a first load or a teleport. The
  car parks' are placed all the same, so that nothing else is put in their bays.
- **The game's frame** ran in full behind the curtain, a fifth of the thread, to move nothing.
  Ten a second now.

## Trade-offs and things left undone

- A material first met in the first half minute may compile as it is met: a possible hitch.
- After NEW GAME the film opens no sooner in the sandbox, though the ground is in 1.5 s
  before. The build then compiles what the warm-up had compiled during the wait for the
  map. SwiftShader compiles on the CPU and keeps nothing between pages; a phone's browser
  usually does.
- The rest of a load is the build itself: surfaces, trees, street layer.

## Verification

Release build with its bakes, processor slowed four times, 20 Mbit/s and 60 ms, drawing
stubbed, old and new side by side, three runs each.

| | Before | After |
| --- | --- | --- |
| Title: map in | 5.2-5.3 s | 3.4-3.9 s |
| Title: ground shown | 6.4-6.5 s | 5.4-5.9 s |
| Title: world built | 15.6-16.2 s | 12.3-13.4 s |
| After NEW GAME: ground in | 4.7-4.9 s | 3.1-3.3 s |
| After NEW GAME: world built | 7.6-8.1 s | 7.4-7.5 s |
| After NEW GAME: film shown | 8.1-8.9 s | 8.4-8.7 s |

Not timed on a phone.

```
pnpm lint       # 0 errors, 380 warnings
pnpm typecheck  # clean
pnpm test       # 428 files, 4,803 passed, 3 skipped
@lean           # 12 passed
```

The full Playwright suite was not run.

## Follow-ups

- Time both loads on a phone.
