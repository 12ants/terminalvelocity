# Ramps that meet the ground

Date: 2026-12-23
Branch: `claude/project-thread-pmav01` (open)
Worktree: none (in place)

## Scope

From the photographs of the round before (`2026-12-23-road-edges-and-asphalt.md`): where a
ramp's asphalt starts beside a road there was a step a hand high across it, plainest at the
roundabout in Vikdal.

## The side of a low deck is a slope

A ramp is drawn as a slab from a few centimetres off the ground, and its side was an upright
wall there as it is on a bridge. In `bridgeDecks.ts` the foot of that wall now stands out
from the deck: three metres out for one down while the deck is under 0.45 m up, drawn in to
an upright wall by 1.1 m (`FLARE`).

- The road heights are untouched. Levelling the last decimetres was tried five ways earlier
  and always made the ramps steeper.
- Onto a road the slope is asphalt, onto open ground the verge's gravel (`paintSlopes`).
  All asphalt, it was a flap of road hanging out over the grass.
- An edge is split every 1.5 m. From end to end of a long straight one, the slope began and
  ended in a sharp corner.
- Not among buildings (`slopeAt`): the pavement comes up to the deck there, and the slope lay
  on top of it. Onto a road it slopes there too.
- What is drawn is driven on: the slopes are part of the sheet's surface for physics.
- A bridge railed end to end keeps its walls. It may be low over water.

`scripts/road-survey.mjs` looks for decks that tilt, and leaves these slopes out by their
paint weight.

## Trade-offs and things left undone

- On open ground the bank takes up to three metres that were grass. Nothing planted there is
  moved for it.
- Where the slope stops at a bridge's parapet it closes up within a few metres, which can be
  seen from close by.

## Verification

```
eslint src/world tests/world/roads scripts  # 0 errors, 271 warnings
tsc --noEmit                                # clean
vitest run                                  # 368 files: 4295 passed, 3 skipped
playwright @lean                            # 11 passed
road-survey, 8 interchanges                 # every total as before the change
```

Photographed at Vikdal, at the start in Nacka and in Hammarby, before and after.
