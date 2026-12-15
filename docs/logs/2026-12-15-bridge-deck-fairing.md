# Bridge decks faired: no humps along a deck, no twist across it

Date: 2026-12-15
Branch: `claude/affectionate-curie-soidft` (open)
Worktree: none (in place)

## Scope

"Fix the bridges generation so the roads are normalized and flattened, smooth over bumps or
awkward warps." Asked: bumps along the deck and sideways tilt/warp, measured on Västerbron.

## Measuring it

`pnpm road:survey` counted steps, steep lifts and clearances but nothing along a deck, so it
gained two counts for bridge ways:

- **bump**: a deck more than 0.15 m off its own ±20 m running mean, away from its ends.
- **warp**: two bridge ways side by side (2-25 m apart, as the deck sheet blends them)
  whose heights differ by more than 4% of the distance between them.

## What was wrong

A deck's profile is solved sample by sample and then only rounded within 8 m of a sharp
bend and by at most 0.15 m (`deckCurves.ts`). Three things got past that:

1. **Clearance humps.** Every way under a deck lifts a few metres of it to clear, and that
   stretch may not be lowered. Västerbron crosses a dozen ways, and each left a hump, with the
   rounding digging a notch beside it.
2. **Tile cuts.** The map cuts a way at tile edges. Each piece was rounded alone and held
   at its ends, so the cut was a kink: Västerbron's carriageway stood 0.44 m off its line
   there and fell 13 in 100 out of it.
3. **Paths at their own heights.** A sidewalk or cycleway across a deck is solved alone and
   came out up to a metre off its carriageway; the deck sheet then twisted between them
   (144% at the south end, 53% beside it).

## What changed

`src/world/roads/deckFairing.ts`, called from the profile builder after the drape:

- `fairDeck`: every bridge is averaged over ±30 m (a long arch keeps its crest). Clearances
  are a floor, and a line is laid over them: each clearance is spread over ±80 m, then
  averaged, so the line never dips under one and the deck arcs over a run of crossings.
  Between two clearances it never sags below the lower. Lowered at most 0.6 m, raised by the
  line at most 1 m, and never steeper than the profile was or 6%, whichever is more (it falls
  back to the plain average, then to the profile as it was). It is held at its ends and
  where a ground carriageway or a junction of decks meets it. It is computed on a 1 m grid
  with prefix sums and sliding maxima, because per-sample loops cost seconds on the
  corridor test.
- `fairDeckChain`: bridge carriageways that run on end to end, two to a joint, are faired as
  one.
- `settleOnFairedDecks`: a path on a bridge whose typical sample lies within 1.5 m of a
  same-layer carriageway beside it is laid level with it. The end of any other way that met
  a deck along its length (not at the deck's own end) is eased onto the faired height, no
  steeper than 6% and never past its own other end. Tunnels are skipped.

## Numbers

Before and after, the `named` and `centre` survey sets (38 places, 450 m each):

| | before | after |
|---|---|---|
| steps | 0 | 0 |
| steep | 28 | 28 |
| short | 39 | 39 |
| junctions off grade | 17 | 17 |
| buried / nan | 0 / 0 | 0 / 0 |
| bumps | 181 | 156 |
| warps | 1348 | 1167 |
| build, s total | 153 | 124 |

Västerbron alone: bumps 8 → 5 (worst 0.45 → 0.27 m, now a path), warps 36 → 23, steep 2 → 0.
The worst warp left there, 124%, is at the south abutment, where a path leaves the deck
and goes down beside it, so it isn't a twist of the deck.

## Trade-offs and things left undone

- Gullmarsplan's steep count went up by 2 and Essingen's by 1, while others went down. The
  Essingen one is a tunnel portal whose 0.4 m drop was already there; sampling changes moved
  it over the survey's half-metre run filter.
- A deck stays held at a junction of two or more other carriageways. Unheld, the ends there
  followed different decks and stood in steps.
- Paths that are mostly more than 1.5 m off the carriageway beside them are left alone
  (they are on another level, or leaving the deck).
- `roadElevationProfile.test.ts`'s slip-road check now reads the deck at -53 rather than
  -48. The deck is no lower; it has a sample nearer -48 on the same line (2.9 m), where the
  nearest one used to be -53's.
- Not looked at in the real renderer.

## Verification

```
pnpm check                      # lint 0 errors, tsc clean, Vitest 341 files: 3995 passed, 3 skipped
pnpm road:survey named centre   # the table above
playwright test --grep @lean    # 11 passed (6.6m)
```

## Follow-ups

- Run `pnpm road:survey all` and look at the decks it now counts as bumpy or warped.
