# Nights from the bakes alone at low quality

Date: 2026-12-23
Branch: `claude/project-thread-xwhsd5` (open)
Worktree: none (in place)

## Scope

"Precompute and bake what is possible", after the first phone report
([log](2026-12-23-what-the-phone-said.md)): the wait for the graphics chip was the largest
part of a frame, and the report was a drive at night.

## What there was to bake

Loading is mostly precomputed already: the map areas and graded ground of the six presets, the
start area's surface planning, the lamps' pools, the sun's shadows of the city. What was still
worked out on every frame of a night drive:

- four real lights in the nearest lamps, over pools that are baked, each with a shadow map
  cleared and drawn again;
- the moon's shadow map, copied back from the baked city and drawn over with every body;
- the full surface model for each of fifteen spotlights at every pixel of the ground, the
  landuse and the models, lit or not.

## The changes

- **`bakedNight`**, at budget scales of 0.55 and under: the lamps' light is their baked pool
  alone, with the soft decal for the player's shadow that the tier without shadow maps already
  has. By moonlight nothing that moves is drawn into the shadow map, so the baked city is used
  as it stands (`setStillOnly`) until the map moves on. The switch is made where the sun and
  the moon trade places, at an intensity of nothing. Not with lamp light off, where there is no
  pool to fall back on, nor with live shadows.
- **`unlitLights.ts`** skips the surface model for a point or spot light that does not reach
  the pixel. The same picture, at every quality.

## Trade-offs and things left undone

- At low quality at night a car or the player is no longer lit up in passing a lamp, a lit
  sign or a signal, and has no moon shadow. Headlights are unchanged.
- By day the bodies' shadows are still drawn every frame: there they show.
- The other presets' surfaces could be planned at deploy as the start's are. It took about
  0.3 s off a 2.6 s build and nothing measurable off the load, so it was left.
- Finished geometry is still built on the device ([todo](../todo/loading-and-streaming.md)).

## Verification

The same night drive near Hornstull at 35% quality, builds taking turns, draws stubbed:

| | before | after |
| --- | --- | --- |
| Draws a frame | 285 | 202 |
| Script a frame, median | 7.0 ms | 5.8 ms |
| Shadow maps drawn, frames in which only bodies moved | 5 | 0 |

```
eslint             # 0 errors
tsc --noEmit       # clean
vitest run         # 376 files, 4,345 passed, 3 skipped
playwright @lean   # 11 passed
```

Three pictures each at two places by night, on foot and in a car, one of them beside a lamp:
the pavement under the lamp is slightly less orange, the rest looks the same. The full e2e
suite was not run, and nothing was measured on the phone.

## Follow-ups

- The next phone report, against the first one's 43 ms of waiting.
