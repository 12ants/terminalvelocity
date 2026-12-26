# Coarser streets far off

Date: 2026-12-26
Branch: `claude/project-thread-xwhsd5`
Worktree: none (in place)

## Scope

What [the last round](2026-12-26-nothing-too-small-to-see.md) left: road surfaces and pavements
past 200 m, which lie flat under everything and so cannot be left out.

## What was done

- **A far version of the streets.** `render/coarseRuns.ts` takes 256 triangles at a time through
  meshoptimizer's simplifier, which three ships, and gets the same vertices back with fewer
  triangles. No edge lies more than 15 cm off its place, and it is drawn from where that is a
  quarter of a pixel: 176 m under the PS2 look, further in a sharper picture.
- **Heights are held 30 times closer than edges**, to half a centimetre, or a road would sink into
  the ground where it goes over a hill.
- **Vertices in one place are made one first.** A street is laid in pieces with vertices of their
  own, and the simplifier leaves alone a corner that two of them share: with that, pavements kept
  47% of their triangles, without it 22%. What tells two surfaces apart (a kerb's stone, a
  polygon's colour, a deck's top and side) is kept apart, by `keep` in `userData.viewDetail`.
- The same for landuse and for bridges and ramps.
- **When it is made:** 512 triangles a frame, once the world stands and all of it is measured. Until
  then, and where WebAssembly does not run, the full version is drawn. The simplifier (55 kB) is
  fetched only then.

## What it gave

Triangles a picture at 18.0645, 59.3357 by day, 1300 x 731, over eight headings:

| | Before | After |
| --- | --- | --- |
| All | 136 700 | 118 500 |
| Road surfaces | 12 700 | 6 900 |
| Pavements | 19 700 | 14 100 |
| Bridges and ramps | 12 900 | 9 400 |

Photos from 40 to 120 m up, over the city and Djurgården, differ in the film grain, and in tree
shadows that differ between two runs of one build as well. Software WebGL shows no change
in the time a picture takes: it spends that on pixels. A graphics chip is still to be timed.

## Left

- The triangles near by: pavements within 176 m are now most of what is left of them.
- The kerb's rounded pieces and the ground itself are not made coarser.

## Checks

Type-check and lint clean; Vitest 4921 passed, 3 skipped (one time limit missed with everything running at once,
passed alone). The `@lean` slice: 12 passed.
