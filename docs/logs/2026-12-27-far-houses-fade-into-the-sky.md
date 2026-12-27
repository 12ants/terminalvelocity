# Far houses fade into the sky behind them

Date: 2026-12-27
Branch: `claude/project-thread-xwhsd5`
Worktree: none (in place)

## Scope

"Sometimes the horizon flickers and is visible through buildings."

## What it was

The haze is one colour, the sky's at the horizon (`render/skyFog.ts`). That is what lies behind the
ground and the foot of a house. Behind a tall one's upper floors is the blue over the horizon, a
cloud or the sunset, so past the haze it stood as a pale slab of the horizon's colour, like a gap in the sky.
What the haze has whole is not drawn, and the haze goes by view depth, so the slab came and went as the
camera turned. It has been so all along, but the shorter view of the day before (450 to 380 m,
[log](2026-12-27-a-steadier-picture.md)) brought it nearer.

Ruled out on the way, in software WebGL:

- The reversed depth: with it and with the logarithmic one, no pixel of a standing picture had the
  sky, the water or the paint drawn over a wall.
- Missing walls: 1,100 frames of flight over the city, against the buildings' shadow volumes, had
  none.
- The sky drawn over walls in the finished picture: 1,175 frames by day and night with the sky
  painted magenta had none.

## What was done

- `render/skyColor.ts` holds the sky's colour in a direction (gradient, the sun's glow, clouds), which the
  dome is now drawn with too, and `hazeBehind`: the fog's colour, and over eye level the sky's own
  by when the haze is whole. One set of uniforms, set by the dome.
- Walls (`buildingFacade.ts`), the skyline (`buildingSkyline.ts`) and roofs (`roofPattern.ts`) end on it.

Nothing changes nearer than half a haze (120 m) or under eye level.

## Trade-offs and things left undone

- A pixel of a far wall over eye level costs up to three texture fetches more, as the sky it stands
  before does.
- The sun's disc, the moon and the stars are not in it: one behind a far tower comes out as the tower goes.
- Trees and rooftop chimneys still end on the plain fog colour. They stand little over the horizon.
- Not seen on leonel's computer, so that this is the flicker meant is judged from photos.

## Checks

Type-check and lint clean; Vitest 5014 passed, 3 skipped. The `@lean` slice: 12 passed, before the last
merge of main. Photos by day, at a low sun and at night from 34 m over 18.0757, 59.3150, and from the street at
18.0649, 59.3326. Frame times differed more between two runs than between the two builds.
