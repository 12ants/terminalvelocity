# Footways laid on the bridges they run along, and decks that meet cleanly

Date: 2026-12-22
Branch: `claude/project-thread-pmav01` (open)
Worktree: none (in place)

## Scope

Look at how roads, bridges, tunnels, paths and sidewalks are rendered, with many screenshots
of bridges and merging roads, and make them come together more seamlessly: flatter and more
realistic. Suggestions as well as fixes.

Surveyed 18 places and photographed Slussen, Gullmarsplan, Skanstull and Skvaltan from the
same poses before and after.

## Footways on their bridges

A bridge's footway is mapped as a bridge of its own and its height is solved on its own.
Slussen's stood about 3 m over the foot of the street bridge with a hump in it; along
Skanstullsbron one lay up to 12 m under the carriageway. Off the street's level it is also a
deck of its own (`SAME_LEVEL`), hence two parapets side by side and the street's own sidewalk
cut to scraps.

`roads/deckFootways.ts` runs after every other pass on the heights. Where a path runs along a
lifted street, a kerb away, it takes the street's height; the rest of it, and what it leads
onto, is eased there at a path's 12%. Carriageways never move for a path.

How far a path may be moved depends on how sure it is that it belongs: 20 m where both are
bridges on one layer for 20 m or more, 4 m where the path is itself propped up beside a ramp,
1.5 m otherwise, 0.75 m in passing. One limit for all of them pulled the roundabout's pavement
at Gullmarsplan down onto the trunk road seven metres below, and dipped footbridges at
Centralen to a street they only cross.

A crossing mapped on a bridge keeps the street's height out over the pavement. One at Skvaltan
ended just past the kerb with no node on the footway there, 0.3 m under it, and was a deck of
its own: a pale bar across the asphalt.

## Decks that meet

All in `bridgeDecks.ts`.

- **Half a metre off for five metres kept a hundred metres apart.** Two ways that overlapped
  more than 0.3 m apart anywhere were never one deck. That is now 0.75 m (`PASSES_OVER`): less
  is not a bridge over a bridge. 0.5 m and 1 m were tried; 0.75 left the fewest ledges.
- **No wall at a cut.** Its concrete was a pale line across the asphalt. The deck runs on 0.4 m
  under the next one instead. An edge that lies on another deck at its height has no wall
  either: those were the pale crescents.
- **Parapets stop square at a cut** instead of turning in across the road, meet the next deck's
  without a gap, and a run under 4 m between two openings is left out.
- **Sidewalk bands are opened by 0.45 m**, which takes off the points and slivers at the kerb.
- **One railing look per bridge** (`DeckSheet.lead`), not per piece of deck.

## A platform across the motorway

The metro station being built at Nacka is mapped with no layer, so its platform was 150 m of
paving over the motorway. A platform a main road runs through, with no track beside it, is left
out (`platformsAtStreetLevel`).

## Measured

`road:survey`, 18 places, main as merged into this branch, with its own footway fix, and after:

| | before | after |
| --- | --- | --- |
| footways parted from their bridge | 14 | 1 |
| ledges (steps under a wheel) | 144 | 84 |
| banks | 16 | 14 |
| bumps | 86 | 89 |
| warps | 99 | 111 |
| junctions off grade, steps, steep, short, pairs | 11, 0, 25, 27, 21 | the same |

The new warps are path beside path or path beside street at 4 to 10%; they are counted
only between ways of one deck, and more ways are one deck now.

## Trade-offs and things left undone

- Three seams at the start area's motorway junction slope 20 to 30% over 2.5 m, where a slip
  road ends 0.8 m under the deck it was a step beside before.
- Seven path bumps of 0.5 to 0.9 m are new, where a footway leaves its street.
- An interchange joined end to end has one railing look, so Gullmarsplan is concrete all over.
- Two carriageways of one bridge at two heights (`pairs`) are untouched.
- Tunnels were only looked at where they show at these bridges. Nothing in them was changed.
- Tiles at the edge of the cache (Essingen) end mid-bridge in this sandbox, so its numbers say
  little.

## Verification

```
eslint .                       # 0 errors, 273 warnings
tsc --noEmit -p .              # clean
pnpm test                      # 352 files, 4150 passed, 3 skipped
playwright test --grep @lean   # 11 passed (6.9 min, software WebGL)
pnpm perf:build                # third build 1299 ms before, 1282 ms after: no change
                               # (run before main was merged in)
```

The full Playwright suite was not run.

## Follow-ups

In [`docs/todo/elevation.md`](../todo/elevation.md) and
[`docs/todo/streets-and-night.md`](../todo/streets-and-night.md):

- Ease a slip road to the deck's height before the nose, not after it.
- Follow a street's footway down the ramp past the end of the bridge.
- Lane lines through a merge: they stop and start at each mapped way.
