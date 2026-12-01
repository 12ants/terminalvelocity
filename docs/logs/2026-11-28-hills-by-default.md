# The real ground is the default again

Date: 2026-11-28
Branch: `ccr-209d4173-nrgm60` (open, PR #35)
Worktree: none (in place)

## Scope

"Make terrain with height difference the default." Two settings shape the ground: Height
differences, the landuse relief, already on at Mapped; and Hills, the real lie of the land
from Mapterhorn, Flat by default since 2026-11-07. Asked which, and how far:

1. Hills defaults to Real (the choices were Real and Gentle).
2. Players who had stored Flat while it was the default are moved onto Real once (the
   choices were that, or keeping every stored choice).

## 1. Hills at Real (`terrain.ts`' `DEFAULT_TERRAIN_SETTINGS`)

`elevation` 0 → 1. It was Real when the real ground went in, and turned Flat on 2026-11-07
because under software WebGL the hilly world drew at about two thirds of the flat one's frame
rate ([`2026-11-07-real-elevation-and-title-screen.md`](2026-11-07-real-elevation-and-title-screen.md));
that has not been measured again, and was not the question. Flat, Gentle and Steep are still
in the settings.

## 2. A stored Flat from the flat weeks is moved, once (`renderOptions.ts`)

A browser stores every render option whenever any one changes, so a Flat stored between
2026-11-07 and today says nothing about what the player wanted. Stored options now carry
`revision: 1` (`RENDER_OPTIONS_REVISION`), written by `saveRenderOptions`. On load, a stored
Flat without it is read as the default; a Flat stored with it, picked since, stays, and so
does any other stored height. The move is in `loadRenderOptions` alone, not in
`normalizeRenderOptions`, which a project document's own options also pass through.

A setting stored before the real ground existed (no `elevation` at all) gets the default
too, now the real ground; `terrain.test.ts` said the flat world, which was only the default
of its day. Two `App.test.tsx` tests spelled out the whole terrain setting with the old
default in it; they have the new one, and the world panel's test checks that Hills shows
Real chosen.

## The load-path spec

Its `@lean` test checked that the first load, at Hills 0, fetched no elevation. It now checks
the default: the first load fetches its ground from the shipped `worldcache/elevation/` and
none from Mapterhorn, with the same blob, TileJSON and load-mark checks. The Flat case moved
into the test that turns Hills up from 0, which now stores Flat (stamped, and only on the
first load, since turning Hills up loads the place again) and checks that nothing was fetched
before it does.

## Trade-offs and things left undone

- **The frame rate under software WebGL** is what turned it off; nothing about that changed.
  A real GPU is still unmeasured (`todo/elevation.md`).
- **`pnpm perf:build` and the unit tests still build the flat world**: Node cannot decode the
  WebP tiles, and fixtures have none. CLAUDE.md and AGENTS.md now say to look at a change on
  real ground as well.
- **Outside the teleport areas the ground comes from Mapterhorn over the network**; a load
  there waits for it (`providers/elevationSource.ts`), and falls back to flat without it.
- **The whole e2e suite has not been run with the new default** (below).

## Verification

```
pnpm vitest run tests/world/render/renderOptions.test.ts tests/world/terrain   # 177 passed
pnpm exec playwright test e2e/load-path.spec.ts                                # 2 passed (1.9 min)
pnpm test:lean            # first run: Vitest 2 failed (App.test.tsx, the old default spelled
                          # out; fixed above); then check clean: 257 files, 3070 passed,
                          # 3 skipped; 9 @lean specs passed (8.2 min)
```

Seen in the browser with nothing stored, so on the defaults: at the start the road and trees
on rolling ground; over Södermalm the ridge on the horizon and the land falling away to the
water.

## Follow-ups

- Run the whole e2e suite under the new default; on 2026-11-07 the switch to Flat came with
  two spec fixes, and the specs have been written against the flat world since.
