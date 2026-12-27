# Roads, bridges, kerbs and railings that come together

Date: 2026-12-27
Branch: `claude/project-thread-pmav01` (merged to `main`, PR 239)
Worktree: none (in place)

## Scope

1. A set of rules for how roads, bridges, kerbs and pavements come together. A pavement does not
   start in the middle of a bridge.
2. Railings start as soon as a road leaves the ground, or before, and never stand in the way of
   a connection.
3. Roads do not stop on other roads but join them, whatever their heights.
4. Street lamps are placed better on bridges.
5. Try more than one way, and keep the load time.
6. Look at where bridges start, end and join, and at whether a bridge is one people walk on.

The rules are in [Road rules](../progress/road-rules.md). This is why each is as it is.

## Measured first

A probe walked every raised edge, both ends of every bridge and every loose road end in the
scene the game builds, at the 40 places of the road survey, Hills at Real, as played.

| | Before | After |
|---|---|---|
| Raised edge without a railing, 0.7 m up or more | 1,708 m | 108 m |
| Lamps on decks: in a lane / within 12 m of another | 16 / 37 pairs | 0 / 5 pairs |
| Longest dark stretches along a deck, in all | 216 m | 54 m |
| Street ends that stop at another height than the road they lie on | 10 | 3 |
| Road survey: jolts / leans / steps / ledges | 129 / 154 / 2 / 27 | 127 / 149 / 0 / 33 |
| Railing pieces with asphalt under them | 4 | 18 |

Of the 98 bridge ends, 65 were on bridges that are walked on, and at 31 of their sides the
pavement broke off, stopped at the bridge or was only on the bridge.

## Railings by need

They faded in by the lift under each post, from 1.2 m to 2 m, so every ramp had a bare metre-high
edge and then a row of blocks each taller than the last. Lowering where the fade starts fenced in
streets that lie a little over the grass. Now an edge is asked first whether it needs one at all
(0.8 m up anywhere), and if so has it at full height for as long as it is off the ground, with 3 m
more. The openings came to matter more: railed that far down, 66 pieces stood in side streets on
the ground, which had no height of their own to be opened for. `meetsGroundRoad` opens for those.
The 18 left with asphalt under them were photographed at Liljeholmen: they part a ramp from the
street beside it.

The blocks are boxes, so a railing coming down to its end still came down in steps. The instance
is sheared: its top slants, its ends stay upright, and nothing is added to draw.

## Pavements by the bridge

Whether a street has a pavement was asked of each mapped piece by the houses round it. Over water
there are none, so a pavement ran up a ramp and stopped where the bridge began. Pieces that carry
on end to end are asked together now. The other side of a one-way pair was found by distance at
each point, which switched the inside pavement on and off as the carriageways drew apart; the side
is now settled for the whole bridge.

A rounded end of the next piece's outline cut a notch in the pavement at Slussen. Those are cut
square now.

## Lamps in the railing

Placed along each road's own line, a lamp stood at that road's edge, which on a deck of three
roads is in the lanes, and each piece of a bridge began its spacing again. Moving a lamp out to
the deck's edge kept the doubled rhythm. One walk along the railing gives both: the right place
and one spacing. It is 1.4 times a street's own, since both sides are lit.

## Streets that climb to what they join

`roadCurves.ts` makes a node where a street's end lies on another road, but not near that road's
own end or a bridge's foot: a node there pulls the ramp down as much as the street up, which made
a dozen bumps once. Without one the street ran on along the ground and stopped under the ramp's
side. `joinedEnds.ts` runs after every profile is final and moves only the street.

Three things came out of driving and photographing it:

- Easing from 4 m in made a bump where a slip road runs in alongside for 50 m. It follows the
  road for as long as the two are on the same lanes.
- Level across a road on a slope it stood 20 cm over it on one side, so it banks with it.
- Drawn as a slab of its own it lay across the pavement and railing of the deck it joined. It is
  a member of that deck now, and the deck's own rounding makes the corner.

## Dark stripes at the foot of a ramp

The shadow map is drawn from a slab's underside. Where a ramp comes down to the ground its slab
thins to nothing, the underside lay right beneath the top, and the road shaded itself in stripes.
A slab under 0.3 m has none now, which is also fewer triangles.

## Trade-offs and things left undone

- Ledges, places where a car leaves one surface for another at a small height, are 33 against 27.
  The new ones are 13 to 25 cm where a street that used to stop under a ramp is now up beside it.
- Three streets climb at 15 to 16 % over a few metres, for want of room before the next junction.
- Not joined: a garage ramp at Sickla and a dead end at Skanstull that end under a road.
- The street that now climbs to Stadshusbron's foot (local -6793, -2130) lost the zebra crossing it
  had: crossings are only painted on the ground.
- A small mound of asphalt where the street meets the deck's rounded end at Liljeholmsbron
  (-8474, -163), as on `main`, and the deck's pavement still starts square there.
- A few bridges that are walked on have a low guardrail; a parapet would suit them better.

## Load time

The five places with most bridges (Slussen, Gullmarsplan, Liljeholmen, Stadshuset, Tegelbacken)
build in 14.7 s, against 15.3 s on `main` measured just before, one run each. `pnpm perf:build`
at the start, the last two of three builds, run twice each in turn: 1.72 to 2.08 s before and
1.87 to 2.35 s after, with a street layer of about 0.09 s before and 0.14 s after, some of it the
111 more pieces of railing there. Every new pass is sliced.

## Verification

```
eslint .          # 0 errors
tsc --noEmit      # clean
vitest run        # 455 files, 5055 tests passed, 3 skipped
playwright @lean  # 12 passed
```

New tests: `joinedEnds`, `walkableDecks`, `bridgeLamps`, and cases in `bridgeRailings`,
`bridgeDecks`, `railingMeshes`, `streetLights` and `pavementsRibbon`. That a joining street is
taken into the deck's sheet is in `threeWorld.ts` and has only photographs behind it.

## Follow-ups

In [`docs/todo/rendering.md`](../todo/rendering.md).
