# Bridge pavements that lead somewhere, and metal railings

Date: 2026-12-27
Branch: `claude/project-thread-pmav01` (open)
Worktree: none (in place)

## Scope

1. "On your photo of Stadshuset after and Slussen after, the pavement disappears before it
   reaches the ground. If a bridge has a sidewalk it needs to connect somewhere."
2. Check Järla and Djurgårdsbron too.
3. Metal railings rather than concrete.

The rules this adds are in [Road rules](../progress/road-rules.md).

## Pavements

Six causes, found by writing out what each step in `bridgeDecks.ts` took away at the places
pictured:

- **A bridge is several sheets of deck, and each cut its pavement where the next one lay.** The
  strip taken out was as wide as the neighbour and 12 m more, so at Stadshuset both decks that
  meet at a corner had none near it. A deck that touches this one is now joined to its outline,
  and the pavement follows the outside of the two. The 12 m strip is kept for what it was for: the
  other carriageway across a gap. Two decks that overlap count as one crossing up to 1 m apart in
  height, since a steep street is well below Gullmarsplan's roundabout before it is out of its lanes.
- **A pavement under 25 m was kept only if it went on at both ends.** The last ramp at Slussen is
  17 m, with a side street at its foot. One end is enough now. With none it is still left out:
  a slab between two roads.
- **Its taper took nine metres whatever its length**, most of a short pavement. It is now at most a
  third of it. It was also cut where one way's edge ran in over another way's lanes, a
  notch in the middle of a pavement that went on.
- **The street's kerb often did not close in to the deck's.** The ground's street runs on under
  the deck's foot and has no vertex where the deck lands, so none was found. It is looked for along
  the street as well. Where a side street leaves less than 4 m the kerb closes in over 1.6 m
  rather than not at all.
- **Out of town there was no pavement to reach.** A street has one where houses stand, a bridge from
  end to end. There is now one by the shortest way along the streets to the nearest that has one,
  at most 250 m, from the first corner in each direction, since a bridge has a pavement on either
  side (`approachPavements.ts`). Slip roads and driveways are not walked along. With no pavement in
  reach it goes to the first corner.
- **Of a divided bridge only the carriageway with houses by it had one** (Vikdal). Both do now.

Of the joints between a street and a walked deck in 18 places, 46 of 58 have the kerbs meet; the
other 12 are eleven where the deck goes on as a deck and one driveway. Before it was 37 of 52, and the 15
without were square ends.

## The mound at Liljeholmsbron

The first 40 m of the ramp lie in the next map tile, whose cut moved their shared end by more than
the 5 cm `JOINED_END` allowed. So they were a strip of their own, half a metre up, that ran into the
rounded end of the deck. It is 50 cm now. That made a long, very low deck, and the next street's
pavement stood up through it in a splinter: the ground's paving is now cut away under all of a ramp
that is lower than half a metre, not only its first metres.

## Metal railings

The concrete parapet is gone. Where people walk there is a railing 1.05 to 1.2 m high: two posts, a
handrail and two rails to a section, in one of three paints a bridge. Motorways and trunk roads
always have the guardrail, and no other road does; a quarter of all streets had one too low to lean
on. No upright bars: a few pixels wide each, they would shimmer at a distance.

A section is one instance of 40 triangles where the parapet was two of 12. Round Gullmarsplan all
the railings are about 28 draw calls and 156,000 triangles, before culling, where they were 20 and
84,000: half of that is trunk roads that now have the guardrail. At Slussen it is 21 calls both
times and 119,000 for 113,000, at Djurgårdsbron one call for two.

A car still breaks through a section at about 25 km/h; it comes off as one panel.

## Trade-offs and things left undone

- A pavement that ends where a road comes in at a slant ends there, at the corner. There is no
  zebra crossing on a street that climbs.
- At the mouth of a driveway or a slip road the pavement turns in and ends there.
- On a road with no houses and no street for 250 m the pavement still ends on the road.

## Verification

```
pnpm lint       # 0 errors
pnpm typecheck  # clean
pnpm test       # 458 files, 5,076 passed, 3 skipped
@lean           # 12 passed
```

The road survey drives the same 426 km of road in 40 places with the same result as before: 127
jolts, 0 steps, 33 ledges (driven before the last merge of main). The new tests fail on the code as it was. The whole Playwright suite was
not run.
