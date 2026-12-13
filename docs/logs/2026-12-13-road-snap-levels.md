# Ways passing over one another are no longer joined by the node snap

Date: 2026-12-13
Branch: `claude/gallant-pasteur-osle7p` (open, PR #45)
Worktree: none (in place)

## Scope

"Look for more roads and road connections that can be improved on." The earlier surveys
(`2026-12-12-complex-road-profiles.md`, `2026-12-13-road-profile-steps.md`) covered 16 named
places and a 55-point grid, all inside the vendored tile area. This one adds 24 places across
greater Stockholm that need live tiles: Haga norra, Värtan, Ropsten, Kista, Ulvsunda, Kungens
kurva, Liljeholmen, Mörby, Järva krog, Häggvik, Västberga, Hjulsta, Bergshamra, Flemingsberg,
Farsta, Gudö, Stureplan, Odenplan, Strandvägen, Skuru, Älvsjö, Brommaplan, Lindhagen and
Frescati. The harness fetches and caches openfreemap and Mapterhorn tiles for them, and
decodes elevation in Chromium.

## The node snap joined ways that only pass close by

`createNodeIndexJob` treats two vertices within `JUNCTION_SNAP_METERS` (0.75 m) as one node,
because a junction's copies of a shared node are quantized separately. A street and the
bridge over it, crossing at a shallow angle, can each have a vertex inside that snap. At
Järva krog a minor street had a vertex 0.715 m from one of the tertiary ramp bridge's.
Joined there, the street was lifted 2.6 m to the deck and the deck pulled down to 7.2 m,
leaving the crossing 4.6 m short of clearance.

Tightening the snap does not work. Within one tile, roughly 44 000 vertex pairs are
exactly coincident, but real junctions also land 0.1 to 0.7 m apart: a service road
ending on a street is often 0.4 to 0.6 m off the street's vertex. So distance alone cannot
separate a junction from a near miss.

What does separate them: two ways that both run on through a node they share are at one
level there. A bridge and the street under it cannot both pass through one point. So an
interior vertex of one way and an interior vertex of another are no node when their
structure or layer differ (`apart`). A junction where either way ends is unchanged, so a
spur onto a deck and a street into a bridge still join.

## Survey (clearance shortfalls at crossings; main → this branch)

| | main | branch |
|---|---|---|
| 16 named places | 46 | 32 |
| 55-point grid | 44 | 34 |
| 24 new places | 9 | 7 |

- Tegelbacken goes from 13 to 3, where Centralbron's ramps and the bridges over them had
  vertices 0.14 m apart.
- Järva krog goes from 1 (4.6 m) to 0.
- Lindhagen's stacked Essingeleden bridges go from 4.6 m short to 0.8 m.

Steps, off-grade junctions, steep ramps and buried roads are unchanged. The survey's own
step check treated such pairs as joined: at Tegelbacken it reported the two bridges, now
correctly 4.9 m apart, as a 4.9 m step. It now skips them like the builder does.

## Trade-offs and things left undone

- **The datum solver** (`roadDatum.ts`) still snaps at 0.75 m with no level test. There a
  near miss only unites two datums or pins a deck's datum to the ground under it, which is
  the ground there anyway.
- **Gullmarsplan's roundabout decks** stand up to 10 m under Nynäsvägen. The ground trunk
  road climbing to Johanneshovsbron is lifted 14 to 20 m over a ground model with no
  embankment. That is how a deck's lift is taken over real ground, not a crossing rule.
  Added to `docs/todo/elevation.md`.
- **Crossings at a bridge end or a tunnel mouth.** At Bergshamra a deck that starts over a
  slip road holds the street before it 1.5 m off grade. Riddarholmsbron is 5.4 m short over
  Centralbron. Kista's and Haga norra's short tubes surface right under the road over them
  in the OSM data. Danvik's 36 m tube cannot get deep enough within grade, and Sickla's
  shortfall is a tangle of short garage service ways. Left as they are and noted in the
  to-do list.
- The remaining off-grade junctions at the new places (Värtan, Haga norra, Mörby, Häggvik,
  Lindhagen) are motorway and trunk merges, where every way meeting there is at one height.

## Verification

```
pnpm check      # lint, typecheck clean; 337 files, 3952 passed, 3 skipped
pnpm test:lean  # see PR #45
```

The new test "does not join a street to a bridge it passes under..." fails on main and
passes here; "still joins a street that ends on a vertex of a bridge" passes on both.

## Follow-ups

- Take a deck's lift over real ground so a climbing approach does not bury the decks under
  it (Gullmarsplan).
- Prefer digging the road under a deck that starts right over it (Bergshamra, Riddarholmen).
