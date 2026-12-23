# Night lights out of the scene by day

Date: 2026-12-23
Branch: `claude/project-thread-xwhsd5` (open)
Worktree: none (in place)

## Scope

Follow-up to [less work per frame](2026-12-23-less-work-per-frame.md): a phone ran at 10 fps,
and by day it still paid for every spotlight that is off.

## Two sets of lights

The number of lights is compiled into every lit program. The spotlights (four lamps, three
vehicle pairs, the car's and the bus's headlights, the torch) therefore stayed in the scene at
intensity 0, looped over by every lit pixel and sent to every program. `render/nightLights.ts`
keeps two sets, with all fifteen and with none, and never anything between.

They are in while the night factor is above 0 or the torch is on.

## Ready before dusk

The set the world opens in is compiled under the curtain as before. The other is compiled in
play, one new program at a time and never while one is still linking. It goes through
`renderer.compile` against a stand-in scene that only holds the other set's lights. Changing
the live scene instead would have made three look up every material's program again on the next
frame. The shader warm-up's world is prepared too, so the programs outlive the streamed
world's materials. A switch asked for early (the torch, the clock's slider) prepares at full
pace and happens once all are linked.

## Trade-offs and things left undone

- Headlights no longer light the road by day. They did at about half strength. The lamps
  themselves still glow.
- The torch by day may come on a moment late, if its programs are not ready.
- The two point lights (the saloon's, the campfire's) stay: the saloon is lit by day.
- Night frames cost what they did.

## Verification

SwiftShader, iPhone 13 upright (263x448), noon, automatic quality off, Skeppsholmen
(18.0835, 59.3249), median of 15 redrawn frames, two runs each:

| | Before | After |
| --- | --- | --- |
| Whole frame | 169 and 188 ms | 122 and 99 ms |

WebGL calls a frame walking in central Stockholm, draws not counted: 2 302 to 1 193. Script
time a frame there did not measurably change.

Dusk (noon to 23:00 in one step, programs prepared): lights in after 29 ms, no new program,
longest frame script 28 ms. Back to noon: 51 ms, four new programs. Again to night: 10 ms.
Pictures match by day and by night. Not measured on a phone, and driving by day was not
compared in pictures.

```
eslint .                       # 0 errors, 310 warnings
tsc --noEmit -p .              # clean
vitest run                     # 361 files, 4218 passed, 3 skipped
playwright test --grep @lean   # 11 passed, in two shards side by side
```

## Follow-ups

In [`docs/todo/performance.md`](../todo/performance.md).
