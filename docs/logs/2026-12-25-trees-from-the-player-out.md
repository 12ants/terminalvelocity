# Trees from the player out

Date: 2026-12-25
Branch: `claude/project-thread-5ezg8p`
Worktree: none (in place)

## Scope

"Make trees and forests load in much faster and not all at once."

## What they waited for

A build worked out its trees last of all the surfaces, after the road surface, the landuse and the
water, though all they need is the ground and to know what is paved. In a streamed world they then
waited for the buildings and the next street layer as well. The far trees went in a 512 m cell at
a time: up to 3,800 of 9,000 in one frame.

## What changed

- **Planted a third of the way in** (`threeWorld.ts`, `plantTrees`): as soon as the paving is
  planned, while the workers plan the road surface. The places are the same as before.
- **Handed on at once** (`SurfaceBuild.treesIn`), in a streamed world as in a first one.
- **The near trees too, on a first load or a teleport.** They no longer wait for the street layer,
  which thins them for its lamps and benches when it lands; only the cells that changes are
  drawn again.
- **One after another**: the far trees arrive outwards from the player like the lamps and near
  trees do (`propArrivals.ts`), at 300 m/s (`FAR_ARRIVAL_SPEED`), and dissolve in.
- **The front sets off from the first new item.** It started at the nearest changed cell, so for
  someone driving on, new trees and lamps at the far edge waited a second or more for it to cross
  ground where everything already stood.

## Trade-offs and things left undone

- The roads of a first load come in after the planting: some 0.1 s later in Node, within the
  noise in the browser.
- Root shade and bushes still come with the street layer.
- Not timed on leonel's phone.

## Verification

Node, 60 frames a second, 12 ms a frame for building, no drawing, third of three runs; ms of
work from the start of the build:

| | First tree | Most trees in one frame |
| --- | --- | --- |
| Djurgarden, first load | 1030 to 437 | 3779 to 166 |
| Djurgarden, 350 m further on | 833 to 395 | 3291 to 91 |
| Nacka, first load | 1585 to 719 | 3853 to 127 |
| Nacka, 350 m further on | 1743 to 785 | 544 to 38 |

Browser, software rendering, seconds after opening the page, two runs each:

| | Far trees | Near trees | Curtain lifts |
| --- | --- | --- | --- |
| Djurgarden, before | 7.5, 6.2 | 12.7, 10.6 | 11.9, 10.6 |
| Djurgarden, after | 5.1, 4.9 | 5.4, 5.2 | 10.5, 10.9 |
| Nacka, before | 7.4, 6.5 | 14.0, 12.9 | 14.0, 11.8 |
| Nacka, after | 4.8, 4.6 | 4.9, 4.7 | 12.9, 13.1 |

Two finished views on Djurgarden look the same as before.

```
eslint            # 0 errors
tsc --noEmit      # clean
vitest run        # 424 files, 4778 passed, 3 skipped
playwright @lean  # 12 passed
```

The full Playwright suite was not run.
