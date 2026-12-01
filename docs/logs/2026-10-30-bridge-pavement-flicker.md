# A bridge's pavement no longer flickers through its carriageway

Date: 2026-10-30
Branch: `claude/amazing-pasteur-0ijyiy` (open)
Worktree: none (in place)

## Scope

"Continue", after the zebra crossings were merged to `main`. The original request named
bridges above all, and only Centralbron and Tegelbacken had been looked at closely. So
this round rendered four more long bridges, from above and from each side:

- Västerbron;
- Johanneshovsbron;
- a 362m street bridge 2.7km east of the start;
- the motorway bridge 0.7km from the start.

The decks, railings and piers held up. **Seen from above, many decks flickered.**

## What was wrong

A pavement on a bridge is mapped as a deck of its own. The carriageway's deck is drawn
wider than the map's kerbs, so the two overlap along the pavement's inner side. Unlike
ground roads, decks write depth, since a bridge has to hide the road under it. Two decks
level with each other therefore fight for every pixel they share: beige through asphalt,
in stripes.

The first round made it more common. It stands side-by-side decks at one height
(`sideBySideDecks`), which put a pavement deck exactly level with its carriageway. Around
Gamla Stan, 2.4km of pavement deck lies level on a road deck (within 3cm), the commonest
case. At one place rendered before that round and after it, the flicker was new; at
another it had been there all along.

## The carriageway wins (`PAVEMENT_DECK_DEPTH_BIAS`, `roadStyle.ts`)

Every road material carries the same log-depth bias toward the camera
(`DEPTH_BIAS.surface`), which is what keeps roads off the terrain. A pavement's deck
material now takes half of it. That is still clear of the terrain, but 50 depth units
behind a carriageway's deck, about 25 times the noise that made the two flicker.

The carriageway wins, not the pavement, because on the ground a road is drawn over the
path it overlaps. Won by the pavement, the first try, the pavement widened in a square
step where its deck began: from the road, a beige wedge into the carriageway. Won by the
carriageway, the pavement is the strip the road leaves it, on the bridge and off it alike.

## Trade-offs and things left undone

- **Other decks level with each other still flicker.** That covers two carriageways going
  the same way, or two-way, and a road under construction on its finished neighbour. A
  road's two directions overlapping have last round's strip over them.
- **Where several decks meet their ramps**, as at the 362m street bridge east of the start,
  their ends stand in a stack of offset rectangles with an end wall showing. That was there
  before this work began.

## Verification

Before and after renders against `main`, at the two longest pavement-on-carriageway decks
near Gamla Stan (18.0638E 59.3278N, 18.0731E 59.3294N), from above and from the deck. The
flicker is gone, with no step where a pavement deck begins. The new test fails with the
pavement given the carriageway's own bias.

```
NACKA_E2E_CHROMIUM=/opt/pw-browsers/chromium pnpm test:all   # exit 0
  lint          # clean
  typecheck     # clean
  test          # 170 files, 2122 tests passed
  test:e2e      # 26 passed (9.4m), software WebGL
```
