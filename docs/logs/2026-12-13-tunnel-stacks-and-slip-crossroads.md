# Tubes cross under tubes, and a crossroads with a slip road stays on the ground

Date: 2026-12-13
Branch: `claude/gallant-pasteur-osle7p` (open)
Worktree: none (in place); experiments in a scratch worktree of `main`

## Scope

"Continue to make more improvements to roads", then "look at even more places and update
the todo list". After the node-snap fix (`2026-12-13-road-snap-levels.md`, PR #45), two
more batches of places were surveyed with the same harness:

- 28 places: Hornstull, Västerbron, Karolinska, Solna station, Ulriksdal, Akalla, Spånga,
  Vällingby, Skärholmen, Fittja, Bredäng, Hagsätra, Globen, Årsta, Kvarnholmen, Nacka
  Forum, Lidingö, Barkarby, Sollentuna, Täby, Huddinge, Tyresö, Gustavsberg, Södertälje,
  Danderyds sjukhus, Tensta, Hammarbyhöjden and Frihamnen.
- 32 places: Kungsholmstorg, Stadshuset, Djurgårdsbron, Gärdet, Roslagstull, Sveavägen,
  Hötorget, Nybroplan, Skeppsbron, Medborgarplatsen, Ringvägen, Zinkensdamm,
  Liljeholmsbron, Gröndal, Marieberg, Sundbyberg, Rinkeby, Kallhäll, Upplands Väsby,
  Arlanda, the E18 towards Norrtälje, Vaxholm, Saltsjöbaden, Handen, Jordbro, Tumba,
  Norsborg, Ekerö, Bromma airport, Solvalla, Kristineberg and Hjorthagen.

With the 16 named places, the 55-point grid and the 24 places of the snap fix, that is
about 170 places.

## A tube under another tube was dug against the other's ground

Where a tunnel loses a crossing, it is capped a clearance below the way over it. The roof
was taken at the winner's baseline, its height on the ground. When the winner is itself a
drivable tube, already dug `TUNNEL_DEPTH` (6 m) under the ground, that roof is above the
tube under it, and the cap digs nothing. At Skärholmen, Förbifart Stockholm's tubes (layers
-2 to -4) all stood at 30.0 m where they cross. Södra länken under Globen and Gullmarsplan
did the same.

The roof is now taken from the winner as it stands (`readHeights`: dug or lifted).
Crossings run lowest winner first, which decks need: a deck over a lower deck reads it
already filled. A stack of tubes needs the opposite order. The bottom tube was dug before
the middle one went under the top one, against a middle tube still at its first depth.
So each crossing dug under another is kept (`dugUnder`) and dug again after the loop
until no tube goes deeper. `TUNNEL_STACK_PASSES` is 4, Skärholmen's depth. Usually one
pass settles it.

## A crossroads read as a motorway merge

`isGroundJunction` holds a node of ground ways at grade, except a motorway's or a trunk's
merge or diverge. It took a node with a motorway, trunk or slip-road arm as a merge when
every arm ran straight on into another. A crossroads passes that test too. At Roslagstull
an E20 slip road ends in a crossroads: the slip road runs on into one secondary street,
the other secondary into the primary. That crossroads was not held, and it stood 2.1 m up
with the slip road's lift.

A merge or a diverge is a Y: two of its arms leave the node side by side, within the same
25 degrees that `CONTINUATION_COSINE` uses for "straight on". With no such pair the node
is held like any other junction.

## Tried and dropped

**Filling decks in the world.** Johanneshovsbron's deck is filled at about 23 m over its
datum. The datum falls 26 m from the Gullmarsplan hill to the water, and not in a straight
line, so the deck climbs with the hill to 58 m where 49 m clears what is under it. I filled
the deck in the world instead (upper hull of target plus datum), in the scratch worktree.
Gullmarsplan went from 14 shortfalls to 21, the worst 22 m, and a stacked deck climbed at
455%. Reverted; the to-do item says why.

## Survey (main, which has the snap fix → this branch)

| | clearance shortfalls | off-grade junctions |
|---|---|---|
| 16 named places | 32 → 29 | 12 → 8 |
| 55-point grid | 34 → 26 | 19 → 13 |
| first 24 new places | 7 → 7 | 15 → 12 |
| 28 places | 28 → 13 | 10 → 5 |
| 32 places | 9 (with the tunnel fix) → 9 | 14 → 10 |

Steps between joined ways, steep lifts, buried ways and NaN heights are unchanged. Build
times are within run-to-run variation.

The crossroads rule costs three shortfalls at Slussen, none worse than 1.3 m: junctions
that used to float with a deck now hold it down.

## Trade-offs and things left undone

All in `docs/todo/elevation.md`:

- Gullmarsplan's decks under Nynäsvägen.
- Short ways at bridge ends and tunnel mouths that cannot reach a clearance within their
  grade: Bergshamra, Riddarholmen, Kista, Haga norra, Karolinska, Danvik and Täby.
- Roslagstull's slip roads meeting their decks 0.4 m low.
- ~~The survey harness kept only in the scratchpad.~~ Now `pnpm road:survey`
  (`scripts/road-survey.mjs`): the same measures, with fetched tiles and decoded elevation
  cached under `.cache/road-survey`. From a warm cache, Slussen, Skärholmen and Roslagstull
  read 6, 3 and 2 shortfalls and 2 steps at Roslagstull, as the scratch harness did.

## Verification

```
pnpm check      # lint, typecheck clean; 337 files, 3955 passed, 3 skipped
pnpm test:lean  # see the PR
```

New tests:

- "digs a tube a clearance under the tube it crosses": fails on main, passes here.
- "digs the bottom of a stack of tubes...": fails with `TUNNEL_STACK_PASSES` at 0.
- "holds a crossroads at grade where a motorway slip road ends in it": fails on main.

## Follow-ups

- Gullmarsplan: the datum of a deck that comes off a hill, or how stacked decks read each
  other.
