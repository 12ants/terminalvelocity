# Big cities take shape

Date: 2027-01-02
Branch: `claude/project-thread-uxqg52` (open)
Worktree: none (in place)

## Scope

"look at some big cities around the world and look for areas of improvement". 25 cities were
photographed, six things stood out, and all six were picked:

1. Hills are missing in about half the cities.
2. Skyscrapers wear church spires.
3. Buildings with no height on the map are one storey.
4. Landmark models have pure blue glass.
5. Paris is dark red brick.
6. City parks and streets have hardly a tree.

## 1. Hills

Mapterhorn has zoom 13 only where a country publishes a fine survey. Elsewhere it stops at
12, and the loader gave up at 13, so Rio, Hong Kong, Istanbul, Seoul and others lay flat at
0. `tileWithFallback` now goes on to 12 and scales it up.

Zoom 12 is Copernicus GLO-30, a survey of surfaces: blocks of houses are bumps of 5 to 20 m in
it. `groundUnderSurface` opens it (lowest of the neighbourhood, then highest of that), which
takes off anything narrower than about 250 m and leaves hills. A sharp peak loses a little.

### Every street dug into the ground

With hills, Hong Kong never finished loading. Nearly every street there (2,461 of 2,992
profiles) was marked as a dug approach, and the ground was cut along one outline of 25,000
points, for each triangle. The cause was older: a pin on a street held it to a ramp's grade
*in the world*, so a street up a hill steeper than 6% came out under its own ground at the
top, and its neighbours there were dug to meet it. One 4 m dig under a flyover spread over the
whole hillside. Streets on the ground may now be as steep as the ground is
(`computePinBounds`). Area cut out of the ground: Seoul 609,000 m² to 4,400, Hong Kong
1,085,000 to 24,000. Load times are back to those of the flat cities.

## 2. Spires

The rule that reads a thin, tall footprint as a church tower was made for Stockholm. Outside
Sweden it now applies only in the temperate and alpine regions and Paris, up to 162 m (Ulm's is
the tallest), and not to a tower among others of its height.

## 3. Heights

OpenMapTiles sends 5 m for a building without one: 95% of Istanbul, 93% of Cairo.
`guessHeights` gives those a height from how densely the block is built, their footprint and
the measured buildings near them. Huts under 45 m² and the places with their own models keep
theirs. Nordic buildings are left as they are. They are guesses: the skyline is believable,
not right.

## 4. Glass

Mapbox's glass is #5588AA, all metal. Under this sky, whose zenith has no red in it, that is a
mirror of pure blue. Greying the colour by 75% was not enough on Seoul's city hall, which is
glazed from ground to roof, so windows are also only 45% metal now. This is the one change
that shows in Stockholm.

## 5. Paris

A region of its own (`region.ts`): limestone walls, zinc and slate mansards.

## 6. Trees

Grass in the middle of a foreign city was planted like a Swedish field. `lawnScale` plants it as
a park, and `streetTrees.ts` lines the larger streets, clear of buildings, paving and water.
None in Sweden.

## Trade-offs and things left undone

- It costs a little. From 90 m up, on Balanced: Istanbul draws 443 times a frame against 363
  (181,000 triangles against 170,000), the Champ de Mars 191 against 188 (405,000 against
  334,000). Not timed on a phone.
- Heights are still cut at 350 m, so Burj Khalifa is short.
- Cairo's and other cities' walls, windows and trim are still Swedish in shape.
- Hong Kong's flyovers still dig a few streets up to 11 m down, where the map's layers and the
  coarse ground disagree.
- `bufferSubData: srcOffset + length too large` is logged in every city, before this change too.

## Verification

```
eslint (in parts)   # 0 errors
tsc --noEmit        # clean
vitest (2 shards)   # 495 files, 5,371 passed, 3 skipped
playwright @lean    # 13 passed
```

One vegetation test with a 150 ms limit took 186 ms while the two halves and the linter ran
side by side, and passed on its own.

`pnpm road:survey named --played`: eleven places round Stockholm, the same but for one step
fewer at Skanstull and one jolt fewer at Essingen.

## Follow-ups

- Time the new trees and taller houses on a phone.
- The `bufferSubData` warning above.
