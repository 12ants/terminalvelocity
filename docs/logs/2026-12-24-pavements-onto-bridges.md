# Pavements that carry on over a bridge

Date: 2026-12-24
Branch: `claude/project-thread-pmav01` (merged to `main`, PR 156)
Worktree: none (in place)

## Scope

"Improve the roads and streets and bridges generation, especially where road type meets or becomes
bridges, so the pavement or sidewalks stay uniform." Read as: the same kerb line, level and surface
from one piece of street to the next, by a rule for every place and not a fix for each.

## What was wrong

A survey walked both sides of every street within 260 m of 40 places (121 km), noting where the
kerb or the back of the pavement jumps within 3 m. The worst was at the foot of ramps and bridges:

- The ground's pavement is outside the road's width and a deck's sidewalk inside it, so the kerb
  jumped 1.6 m into the road, and the deck's began as a rounded stub standing on the asphalt.
- The 5.8 to 8 m of pavement stopped square at the same line, with bare ground beside the ramp.
- For the few metres where the deck is drawn over the street's last piece, the deck had no sidewalk
  and lay over the pavement.

## The kerbs close in

`deckKerbs.ts`: at every joint where a street runs on into a raised deck, a wedge along each kerb,
nothing at its start and as wide as the step at the joint, 1 in 12 as `widthTapers.ts` does. It is
a new surface layer (`narrow`) taken out of the carriageway after the closing, which would have
filled it back in, so the sidewalk, the kerb stones and the gutter all follow by themselves.

A wedge is only laid where the deck really has a sidewalk on that side (its outline is asked), so a
side facing a partner deck or a footbridge keeps its kerb. It goes back through nodes where the
street only carries on, stops short of a side street's mouth, and is left out where another
carriageway comes within what the surface closes (5 m): two merging lanes had a strip of paving in
the asphalt between them.

## The pavement beside a ramp

The cut that keeps a street's round end off the ramp (`ramp`, was `cut`) is as wide as the road and
no more, so that round end stays either side and draws the pavement in. The wide cut remains for
streets running into a passage in a house.

That paving turned out to be there and not to be seen: along the ramp its edge was taken for the
back of a pavement, which is let down under the lawn, and every triangle between two such edges
went down whole. Along a ramp the edge now stands as high as at the kerb. At Skanstull the step
from the pavement to the deck's sidewalk went from about 6 cm to 1 cm.

## The deck's sidewalk

It begins where the deck is drawn from, one sample earlier, and ends square, since rounding left a
notch of deck at each joint. Where asphalt lies beside its end, at the nose of the gap between two
roads, it begins where the ground's asphalt has parted, and is rounded there.

## Street types

`pavementTapers.ts`: where a street carries on into one with a narrower pavement, the paving's back
edge draws in 1 in 5 instead of ending in the wide one's round end.

## Trade-offs and things left undone

- 13 of the 27 kerb jumps at ramps in the survey are left. They are where a side street or another
  lane meets the road right at the foot of the ramp, so there is no kerb to ease.
- In a cutting under a bridge the road is 1.5 m wider each side than the street before it
  (Hötorget): its walls stand there. Noted in `docs/todo/rendering.md`.
- The survey of pavement steps was a scratch script and is not in the repository.

## Verification

```
pnpm typecheck  # clean
pnpm lint       # 0 errors, 361 warnings
pnpm test       # 401 files, 4597 passed, 3 skipped
@lean           # 11 passed
road survey     # 40 places as played, 427 km driven: every total as on main
```

Photographed before and after at Liljeholmsbron, Skanstull and Tegelbacken.

## Follow-ups

- Hatched areas ahead of the divider where lanes merge on a bridge (Liljeholmen, Gröndal).
