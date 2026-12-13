# Small steps where roads meet are closed, and three road faults looked into

Date: 2026-12-13
Branch: `claude/gallant-pasteur-osle7p` (open, PR #46)
Worktree: none (in place); experiments in a scratch worktree of `main`

## Scope

Asked to take on all four follow-ups the last survey left:

1. Keep the road survey as a script.
2. Let a short link go steeper than its grade rather than leave a step (Roslagstull, 0.4 m).
3. Dig the road under a deck that starts over it (Bergshamra; Riddarholmsbron over
   Centralbron).
4. Fix Gullmarsplan's decks (Johanneshovsbron coming off the hill).

## 1. `pnpm road:survey`

`scripts/road-survey.mjs`. It covers the places the scratch harness surveyed and uses the
same measures, and it skips crossings within 20 degrees of each other, so two tubes
merging no longer count as a shortfall. Tiles come from `vendor/worldcache` first, then
from a cache under `.cache/road-survey` (gitignored), then from the network. The
elevation WebP is decoded in Chromium, because Node has no WebP decoder, and the decoded
pixels are cached by hash, so a second run needs no network or browser.

Two things it had to work around:

- A tile server can accept a connection and never answer. The first run sat idle with no
  error, so every fetch now has a 20 s timeout.
- Once Chromium has been launched, something Playwright leaves behind keeps Node's event
  loop open after the browser and the Vite server have closed. The run exits explicitly.

## 2. Seams closed after the relaxation (`closeSeamsJob`)

At Roslagstull a slip road comes up out of its cutting and meets the ramp bridge it runs
onto 0.4 m under the bridge's end. The relaxation could not close that within the grades
and pins it has:

- The cutting's portal pins the slip road low.
- Its grade lets it climb 0.7 m of the 1.03 m it needs in the 12 m it has.
- The bridge cannot go below its own grade.

The fix is a pass after the relaxation, on the final heights, rather than a change to the
relaxation's bounds. Making room inside the relaxation would have meant loosening a pin
or a grade for every road. Here only the seam moves:

- Where profiled ways meet at a node less than `SEAM_CLOSE_METERS` (1.5 m) apart, each
  lower way is raised to the highest one there.
- The raise is eased back along the lower way at `SEAM_EASE_GRADE` (10%).
- Nothing is lowered, so no clearance a crossing was given is taken back.
- A seam wider than 1.5 m is left for the survey to find, since it is a fault, not a
  rounding.

Each detail below came from a survey regression:

- **Easing.** The first version raised only the node's vertex. At Slussen that turned a
  decimetre seam on a decimetre-long last segment into a 107% wall. The first ease grade,
  12%, read as a new steep slope (the survey flags 11%), so the ease is at 10%.
- **Repeat passes** (`SEAM_PASSES`, 4). An ease lifts a way at the next node along it,
  opening a seam with the ways there that the pass had already gone by. At Liljeholmen one
  stood 0.9 m.
- **Unprofiled ways hold.** A way the builder never profiled lies on the ground as it is,
  and nothing here moves it. A seam at its node is left alone, and so is a seam whose ease
  would have to lift a vertex where one meets. Without the first, a tertiary eased up at
  Norsborg stood 0.4 m over the service roads meeting it. With the ease merely cut short
  there instead of the seam left, a service road at Hammarby stood up at 271% before its
  junction.
- **Rings.** A closed way's two ends are one point that the node index never pairs, since
  a way never meets itself. A pier drawn as a ring closed 0.3 m apart on western
  Kungsholmen.

## 3. Bergshamra and Riddarholmsbron: looked into, not changed

- **Bergshamra.** The junction 2.9 m off grade is the E18's approaches going down their
  cutting into the Bergshamra tunnel (dug, `deep`). That is right, so there is nothing to
  dig.
- **Riddarholmsbron.** It stands 5.4 m short over Centralbron because Centralbron's deck is
  held 3.5 m up by its own deck lift, and the shortfall pass digs only ground roads. I
  tried letting the shortfall pass lower a lower deck's lift over the crossing span (never
  below its grade). It gained 0.4 m (5.4 to 5.0): Centralbron's grade holds the rest of
  the deck up around the span. Not kept.

## 4. Gullmarsplan: one more approach tried, not kept

A bridge's datum is the straight line between its ends, raised to the ground wherever the
ground is higher (`roadDatum.ts`). A deck lift laid over that datum carries the hill's
bump up into the deck. That is how Johanneshovsbron stands 23 m over a 37 m hill.

I tried keeping the straight line as the datum and putting "never below the ground" into
the deck's baseline instead. Gullmarsplan went from 9 shortfalls to 13: a new one 13 m
between two trunk decks, and a step. That is the same failure as last session's
world-frame fill. Adding a straight line to every height does not change an upper hull,
so the two are the same fill. With the straight datum, the decks under Johanneshovsbron
read lower against the ground and the stack no longer clears. The fix has to be in how
stacked decks read each other.

## Trade-offs and things left undone

- A closed seam leaves a short stretch at up to 10%, steeper than a road's grade, where
  there used to be a step.
- Seams wider than 1.5 m stay open. None turned up in the survey.
- Riddarholmsbron, Gullmarsplan and the short tubes (Kista, Haga norra, Karolinska,
  Danvik, Täby) are unchanged; see `docs/todo/elevation.md`.

## Verification

`pnpm road:survey -- all` (155 places), branch before and after:

```
before  offGrade 48  steps 3  steep 66  short 84  buried 0  nan 0
after   offGrade 48  steps 0  steep 63  short 84  buried 0  nan 0
```

The steps closed are Roslagstull's two and a pier ring's 0.3 m. The steep slopes gone are
Roslagstull's, Essingen's and one west of Kungsholmen. Builds took 446 s against 461 s
over the whole set, which is noise.

```
pnpm check      # lint, typecheck clean; 338 files, 3961 passed, 3 skipped
pnpm test:lean  # exit 0: the same, and 11/11 @lean (9.8 m)
```

New test: "closes a seam a little apart at a node or a ring to the higher way, and leaves
a wide one". It covers the raise, the ease, the 1.5 m limit, a ring, and a way left on the
ground.

## Follow-ups

- How stacked decks read each other (Gullmarsplan).
- A deck under a deck that is short: lowering the lower deck needs more room than its
  crossing span (Riddarholmsbron).
