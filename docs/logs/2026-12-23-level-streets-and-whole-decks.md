# Level streets and whole decks

Date: 2026-12-23
Branch: `claude/project-thread-pmav01` (open)
Worktree: none (in place)

## Scope

"Run more surveys and write universal rules that make the roads, pavements and bridges come
together without quirks: smooth, flat, driveable roads." Rules, not places.

## A survey that drives

`scripts/road-survey.mjs` looked at decks and profiles, and most of a city is streets on the
ground. It now drives every carriageway end to end, half a metre at a time, on three tracks
across its width and on what physics stands on, and counts jolts (a step, or a change of
grade over 10 in 100 within 6 m) and leans (over 8 in 100 from one wheel track to the other).
`--played` surveys the world the default settings make, with no tunnels and no paths.

## What it found, and the rules

1. **Streets on the ground leaned and broke their grade at the triangles under them.** The
   grading sets each node of the 64 m grid to the street nearest it, and every node is near
   three or four. `settleGridJob` (`terrain/roadGrading.ts`) now asks what a wheel feels: at
   places along each street, how far the triangles tilt across it and how much its grade
   changes. The few nodes under each are moved the least that lessens it, twelve sweeps, the
   highest class of road last. A node goes back 15% of the way to where it was graded each
   sweep, which keeps a hill a hill, and never past the limits the grading has.
2. **A wheel on a street beside a cutting fell to its floor.** The street's asphalt was
   always drawn over the cutting's shoulder and wall, but physics asked only the cutting: 5 m
   down at Fridhemsplan. `streetsAtCuttingsJob` (`roads/tunnelGround.ts`) settles who has the
   ground once, for both.
3. **A street that ended over a dug road was laid out to its end,** a tongue of asphalt in the
   air (Tegelbacken). It stops at the edge of the cutting.
4. **A wheel fell through the line between two pieces of deck.** The asphalt runs on 40 cm
   under the next piece so no light comes through, but physics was not given that part; and
   on the outside of a bend the two square ends left a wedge the 40 cm did not always cross.
   Both are closed (`bridgeDecks.ts`): 26 leans and 12 jolts went with it, at 11 of the
   40 places, the motorway bridges at Gröndal and Skuru among them.
5. **Gröndal's two carriageways** were one height only because one had sagged 11.9 m and the
   limit was 12. With the shore levelled it was 13. The limit is 20 (`PAIRED_FAR_RAISE`).

Forty places, before and after:

| | Everything on the map | As played |
|---|---|---|
| Jolts | 546 to 261 | 399 to 173 |
| Leans | 651 to 226 | 566 to 183 |
| Leaning road, km | 20.6 to 6.8 | 18.7 to 5.3 |
| Too steep | 31 to 14 | 12 to 8 |
| Twisted decks (warps) | 163 to 129 | 79 to 66 |
| Ledges along a deck | 93 to 101 | 70 to 58 |
| Decks sloping across (banks) | 22 to 18 | 3 to 15 |

## Trade-offs and things left undone

- Banks went from 3 to 15 as played: spots of 4 to 48 m2 at Gröndal, Tegelbacken and
  Gullmarsplan where the two carriageways of a bridge were half a metre apart near its ends
  and are now up to 0.8 m. The ripples there are the same ones as before
  (`docs/todo/rendering.md`).
- Seen at Slussen (-6292,-1199) and not looked into: a mural half hidden by the base of the
  building it is on.
- How much a node returns each sweep was tried from 1% to 50%. At 1% to 4% the leans fall a
  tenth further for half as much ground moved again; at 50% half the gain is gone.
- Buildings follow the ground, so one on a slope may show a little more or less of its base.

## Verification

```
eslint .                     # 0 errors
tsc --noEmit                 # clean
vitest run                   # 375 files: 4341 passed, 3 skipped, with main merged in
playwright @lean             # 11 passed, with main merged in
road-survey, 40 places       # above
```

World build time at five places, two runs each: 13.5 s to 13.8 s. The settling itself takes
about a tenth of a second, in the ground worker. Points drawn round six places: from 2.7%
fewer to 0.4% more. Photographed at ten places, before and after. Not measured on a phone.
