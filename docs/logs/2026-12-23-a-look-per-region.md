# A look per region

Date: 2026-12-23
Branch: `claude/project-thread-922gwf` (open)
Worktree: none (in place)

## Scope

Every place on earth had Stockholm's red cottages, red-tiled roofs, spruces and birches.
Asked whether places outside Sweden should get their own, leonel chose a look for each of a
few broad regions, with Sweden as it is.

## What changed

- `src/world/region.ts` maps a longitude and latitude to one of eight regions, through a list
  of boxes where the first match wins. The runtime sets it once from `WORLD_ORIGIN`, before
  the world is made. It is a module value because about a dozen builders must agree on it,
  and it is safe because a page never moves its origin. The default is `nordic`.
- Walls (`facadePalette.ts`): three height bands of colours for each region. Outside the
  Nordic one, hotels and other commercial buildings take them too.
- Roofs (`roofStyle.ts`, `roofShape.ts`): colours for pitched and flat roofs, what a roof
  tagged as tile looks like, and how many houses are flat-roofed (nearly all in the desert,
  just under half round the Mediterranean). Copper church spires stay in the north.
- Trees (`terrain/regionalTrees.ts`, `treeMeshes.ts`): the mix in woods, parks and streets,
  how dense it is, and three new crowns, each under the same triangle limit as the others.
- What the map says still wins: a tagged wall colour, roof shape or tree species.

## Trade-offs and things left undone

- Boxes are coarse. Near an edge the wrong neighbour can win, and Denmark and the Baltic
  coast count as Nordic. A drive across a border keeps the look it started with.
- A mapped cypress, palm or acacia is now drawn as one in Sweden too, if there are any.
- Ground colour, windows and trim are the same everywhere.

## Verification

```
eslint .            # 0 errors, 317 warnings
tsc --noEmit        # clean
vitest run          # 366 files, 4281 tests passed, 3 skipped
playwright @lean    # 11 passed, in two shards
```

Photographed at 17 places. Visby before and after shows the same houses, roofs and trees.

## Follow-ups

In `docs/todo/rendering.md`, "From the places outside Stockholm".
