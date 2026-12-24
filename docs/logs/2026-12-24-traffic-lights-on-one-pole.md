# Traffic lights on one pole

Date: 2026-12-24
Branch: `claude/project-thread-pmav01` (merged to `main`, PR 152)
Worktree: none (in place)

## Scope

1. The traffic lights on a combined pole, and the street light just next to it gone.
2. Better traffic lights.
3. Better light and shadows from them.

The player's own shadow from lights and signs is another change, made beside this one.

## One pole

An island had four posts: a street lamp and a walk signal on one half, the mast with the car heads
and another walk signal on the other. Now it has one, at 2.25 m from the crossing's middle, beside
the gap people walk through: a head each way along the street, under them a walk signal each way
across it, and a push button at hand height facing the gap. The walk signals are part of
`TrafficSignal` and no longer a list of their own: what they show follows from the mast's own phase
(`resolveWalkAspect`), so the two cannot disagree. The other half of the island is bare.

The lamps along the kerbs light the crossing. Photographed at Stureplan and Hornstull, it is a
little darker than it was and still plainly lit.

## What it looks like

Rounded housings a lens each, hoods long above and cut away below, a rimmed board behind the car
heads, a grey pole on a wider dark foot. A lit walk figure stands on dark glass (12% behind the
figure, from 28%), where it used to drown in its own colour.

Everything was a mesh per part and per lens position, fifteen draws. It is two: the masts, lenses
and all, and their glows. Each instance carries what it shows and what it showed before, and the
shader works out the rest. A frame at Stureplan at night went from 284 draws to 242, the lamps and
poles that are gone among them.

The glow was 0.8 m across the lens and showed from every side, so the lens could not be read and a
light seen from behind had a coloured disc round it. It is 0.62 m with a smaller core, and fades out
as the lens turns away.

## Its light

The pool was one oval round the mast in the heads' colour, with a flat disc at the foot of each walk
signal. Now each lit face has its own pool in the lamp light map, out where it points: the heads'
over the lanes, 11 m out, the walk signals' over the stripes, in their own colour. They are recoloured
in place as before, under two ids (`walkSpillId`).

Knocking a traffic light over left its light on the road; it goes with it now.

## Its shadow

The sun gives the mast a shadow by day. At night nothing did: the lamps are baked pools, and the few
real lights shade only what moves. Neither lamps nor masts move, so `mastShadows.ts` lays a quad away
from each of the two lamps that light a mast most, and its shader finds the outline by similar
triangles: at a distance s past a mast d from a lamp H high lies the shadow of the mast at height
H s / (d + s). One draw for all, night only, at every quality with the lamps' light map. It is laid
along the street's slope, and goes when the mast or the lamp is knocked over.

## Trade-offs and things left undone

- The island's far half has nothing on it. A keep-right bollard is already on the list
  (`docs/todo/streets-and-night.md`).
- The mast casts no shadow in the light of an ad board or another traffic light.
- Not measured on a phone.

## Verification

```
tsc --noEmit            # 0 errors
eslint                  # 0 errors, 359 warnings
vitest run              # 396 files, 4534 passed, 3 skipped
playwright --grep @lean # 11 passed
```

Photographed before and after at Stureplan (18.07533, 59.33362) by day and night, and at Hornstull
(18.0340, 59.3157) by night.
