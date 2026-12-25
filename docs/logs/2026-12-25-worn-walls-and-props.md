# Walls and street furniture that have stood a while

Date: 2026-12-25
Branch: `claude/project-thread-hcsx10` (open)
Worktree: none (in place)

## Scope

"Subtly make buildings and props feel a bit more worn down."

## Walls (`render/wear.ts`, `WALL_WEAR_GLSL`)

Soot run down from the eaves, a damp and splashed foot, and a slow swing between pale and dark
patches. Each wall has its own amount, from 40% up: what looks old is that no two houses are
equally dirty. The facades and the skyline call the one function with the same metres and the
same key, so a wall keeps its stains across the fade between them. It is laid before the shop,
windows and doors are drawn, so glass and lit windows stay clean.

Up close only (`buildingFacade.ts`): plaster fallen off in patches within about 3 m of the
plinth, not on boarded houses; runs from the ends of window sills; scuffed door feet.

The first strengths (runs 0.3, foot 0.26, patches 0.2) could hardly be seen from the street.
They are now 0.4, 0.34 and 0.26.

## Roofs (`render/roofPattern.ts`)

Moss where the stain noise is lowest, on tiled and flat roofs. It reuses the one noise a roof
pixel already pays for. The skyline's roofs stay plain, as they were.

## Props (`withWear`)

Lamps, traffic lights, benches, bins, bicycle stands, bus shelters, post boxes, playgrounds,
ad pillars, railings, balconies, doorsteps, foundations and chimneys. Dust greys dark paint and
soot dulls pale paint: one dirt colour did nothing on Posten yellow, being as light as it.
Painted steel gets spots of rust.

One program for all, differing in uniforms, and no attribute. A prop that can be knocked over
carries its pattern in its own metres, or it would crawl over a post lying in the street. What
is built in place takes the world's, or every length of a parapet would show the same stain.
A railing is both: knocked loose, its pattern slides.

Left alone: parked cars, artworks and the abandoned places, which are worn already.

## Cost

Software rendering, Gamla stan, 800x450, old and new builds measured in turn, four rounds:

| View | Before | After |
|---|---|---|
| Street, mostly walls | 430 ms (398-455) | 459 ms (443-486) |
| Over the roofs | 361 ms (320-389) | 342 ms (326-358) |

So up to about 7% where walls fill the view, close to the spread between rounds. At a low
automatic quality the noise is skipped, with the other matte shading. Not measured on a phone.

## Verification

```
eslint           # 0 errors
tsc --noEmit     # clean
vitest run       # 425 files, 4782 passed, 3 skipped
playwright @lean # 11 of 12 at first, then the 12th 6 times of 6 (below)
```

The filling station test (`e2e/places.spec.ts`) failed in 2 of 3 runs here and 1 of 6 on `main`
without this change, at the same line: after its reload it asked once to stand the player at the
fridge, sometimes before the player was on foot. It now asks until it takes.

Photographed before and after at Medborgarplatsen and Gamla stan at 14:00, fair weather. Not
looked at: night, rain, the PS2 look and places outside Stockholm.

## Follow-ups

In `docs/todo/facades.md`.
