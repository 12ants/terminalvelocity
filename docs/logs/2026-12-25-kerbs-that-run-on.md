# Kerbs that run on

Date: 2026-12-25
Branch: `claude/project-thread-pmav01` (merged to `main`, PR 164)
Worktree: none (in place)

## Scope

"Continue", after the slits in the decks ([log](2026-12-25-no-slits-in-the-decks.md)). Read as: the kerb
jumps at ramps that were left, as general rules.

## What jumped

A scratch script walked every street of the 40 usual places on the drawn meshes and noted where its
kerb moves sideways at once. `main` had 35 such jumps at bridges and dips. Two causes:

- About half were streets that dip under a bridge. A pavement lies on the ground, and a cutting has none, so it
  stopped square where the cutting began and left 1.5 m of dark floor each side.
- Among the rest were ramps whose deck has a sidewalk but whose street got no wedge to close its kerbs
  in (Tegelbacken, Liljeholmen, Medborgarplatsen), some of them not on the list.

## Through a dip

`cuttingWalks.ts` lays a pavement on a cutting's shoulder, along each wall of the plan, at a kerb's
height over the road's edge. Only where the street has one on the ground. The streets on the ground are
cut out of it, rounded corners and all. It is laid with the decks' sidewalks, at heights of its own,
and stood on like them.

Where two carriageways dip side by side there is no wall between them, and the plan now lists that strip
(`TunnelPlan.medians`). Each road lays its half, sloping to the middle height.

The floor under the shoulders had to follow. It was level out to the wall's line, so the upper of two
roads had its floor over the lower one's, and at Gullmarsplan over 0.8 m of the lower one's lanes, as a
dark ledge up to half a metre high. It now falls to the lower road's kerb and on under its lanes
(`TunnelFloor.edgeHeights`).

## At a ramp

`deckKerbs.ts` followed one street back from the joint and gave up on both sides if any other joined
there. Now each kerb is asked for on its own: only a street that comes in on its side stops it, and at
a fork it goes with the outer street. Where another carriageway joins further back the wedge is as long as the
kerb there is, if that is 4 m or more; until now it was dropped whole. A first version ran out into a
junction near Medborgarplatsen, where a street crosses with no node of its own, and now stops short of
the rounded corner there as at any other.

## Trade-offs and things left undone

- 17 jumps are still listed. Two are where the pavement stops being drawn, 260 m from the middle of the
  survey. The ones photographed at Liljeholmsbron and Gullmarsplan are rounded noses, right as they are.
  At Slussen (local -5826, -1352) and Gullmarsplan (-5754, 1423) a deck's sidewalk starts square next to
  a junction, with no room on the street to close in.
- The pavement in a dip is a metre wide, the cutting's shoulder. Wider would move the walls.

## Verification

- Kerb jumps at bridges and dips, `main` against the branch: 35 to 17.
- Road survey of 40 places as played, 426 km: the same in every count.
- New tests in `cuttingWalks.test.ts` and `deckKerbs.test.ts`; those for the ramps, for the floor and for
  a dead end were seen to fail without their rule. The test that wanted both kerbs to stop at a side street now
  wants the one on its side to.
- `pnpm check`: lint without errors, types clean, 4,688 unit tests passed, 3 skipped, 0 failed.
- `@lean`: 11 passed, 0 failed.
- Photographs of the same points before and after at Tegelbacken, Gullmarsplan, Hötorget, Sergels torg,
  Medborgarplatsen and Liljeholmen.
