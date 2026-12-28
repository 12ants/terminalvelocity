# Grass like Breath of the Wild

Date: 2026-12-28
Branch: `claude/project-thread-650wil` (merged to `main`)
Worktree: none (in place)

## Scope

leonel, 2026-12-28, in the grass thread: "try and make it look like in "breath of the wild"".

The day before, leonel had brought the grass down to 1.4 m round the player and 7 cm tall. A field
is what makes that game's grass what it is, so I read this as replacing that choice. "Only while on
foot" is kept.

## What makes the look

- **Few, broad blades of flat colour.** Twenty tufts a square metre in place of two hundred, four
  blades each spread over the ground the tuft has, 3 cm across. A blade is two triangles, its third
  corner standing out on the side it bends away from: enough to look curved.
- **Turned part of the way to the camera** (`FACING`), so none is seen from its edge and fewer fill
  the field.
- **Height**: about 45 cm in a meadow, 35 in a park, a few on a pitch, whose lines still show.
- **Colour**: dark green at the root, a sunlit yellow green at the tip, as multiples of the ground's
  colour, so dry ground still grows dry grass. The ground itself keeps its muted tone, as leonel
  asked on 2026-12-24, so the blades go over into it from 4 to 15 m out.
- **Wind**: the gusts lean the blades over together and lighten their tips three times as much as
  before, which is the pale bands rolling across.

## Settings

The sliders are shares of the new grass, so Area is 1.6 to 48 m and Height goes to five times. Stored
grass sliders are put back to the defaults once (revision 16): thirty times the old area would be
480 m of the new. Whether grass is on is kept. At most 20,480 tufts are drawn, from 40,960, as each is twice the triangles.

## Trade-offs and things left undone

- **It costs more**, for the looks. Median of 60 frames each with and without the grass in one page,
  at 18.13032, 59.3266, 1280x720, software rendering, two runs:

  | | Tufts | Triangles | A frame without | The grass |
  | --- | --- | --- | --- | --- |
  | Before | 1,271 | 5,100 | 84, 85 ms | 2.5, 2.3 ms |
  | Now | 4,134 | 33,100 | 84, 81 ms | 23.3, 23.4 ms |
  | Now, Area at 50 % | | | | 12 ms |
  | Now, Area at 25 % | | | | 4 ms |

  A first version (17 m, all of it out to 6 m) drew 5,257 tufts and took 27 ms. Picking what is in
  view takes 0.4 ms, from 0.1 to 0.2. The render budget pulls the field in to 0.6 of its reach on a slow
  device. Not timed on a phone.
- Tried and taken out: lighting each blade at one corner alone through a flat varying. It changed
  nothing in software rendering, and I had no graphics chip to time it on.
- The field's edge shows in open country, since the ground past it is muted.

## Verification

Photographed at Djurgarden (18.13032, 59.3266 and 18.1145, 59.3259) by day, at dusk and at night,
with and without the PS2 look, and with Area at its widest. On a street in Södermalm (18.0757,
59.3150) three tufts are drawn.

ESLint 0 errors, types clean, Vitest 5,320 passed and 3 skipped. Playwright `@lean`: 13 passed.
The full Playwright suite was not run.
