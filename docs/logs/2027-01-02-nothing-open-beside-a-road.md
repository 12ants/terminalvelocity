# Nothing open beside a road that is dug down

Date: 2027-01-02
Branch: `claude/project-thread-h8q931`
Worktree: none (in place)

## Scope

"continue", after [no sky under the street](2027-01-02-no-sky-under-the-street.md): "continue to
survey and screenshot complex roads and bridges and fix them with solid rules that can apply
everywhere".

## How holes were found

By a scan instead of by eye. In the running game everything behind the world is painted magenta
and the sea cyan, a camera at a walker's height goes round every cutting, and a pixel of either
colour under the horizon is a hole. On `main` eight of nineteen places had some, at least 43 spots in all:
ten each at Bergshamra and Häggvik, eight at Ropsten, six at Tegelbacken.

## What was wrong, and the rules now

- **Nothing answered for the whole opening.** The ground is cut away over a cutting's whole
  footprint, and lanes, shoulders, walls and pavements each cover their part of it. Where they did
  not meet (an island between two ramps, a shoulder let down under a street, the outside of a
  bend) there was nothing. `cuttingBeds.ts` takes what is left and paves it.
- **A street's edge over a cutting was a bare step**, as round the island's nose at Danvikstull.
  It is a slope now.
- **A hairline along the walls**: the ground's edge and the wall's top met in one line. The top
  goes on 30 cm in under the ground.
- **Railings across the sidewalk** west of Fridhemsplan (local -8964, -2492), on `main` too: two
  decks that end on each other in a bend, whose outline lay 2 cm past what counted as the cut
  between them.

Some faults of the new paving were found in the photos on the way. Slopes came up through the
asphalt where a bridge begins over the street's edge, so none is laid there. And the sidewalk's
fit, which raises a surface to clear the ground under it, lifted a steep bed 28 cm out of the
ground; beds are not raised. Risers at the ends of low walls stood in pairs across the shoulder at
Bergshamra, where the cutting goes on, and a chip of slope lay in the lanes at Häggvik, between two
roads that are one surface there: neither is laid now.

## Trade-offs and things left undone

- Five specks of a few pixels are left, in [the todo](../todo/rendering.md).
- Not timed on a phone.

## Verification

```
pnpm typecheck          # clean
eslint, changed files   # 0 errors
vitest run              # 491 files, 5335 passed, 3 skipped
playwright --grep @lean # 13 passed, in two shards; the tunnel and street ones again after the last change
road survey, 5 places   # the same as main in every count, building 1.6% slower (25.7 s against 25.3)
hole scan, 39 places    # clean but for five specks of 8 to 33 pixels
```
