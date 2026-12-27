# Bridges go through the low houses in their way

Date: 2026-12-27
Branch: `claude/project-thread-pmav01` (open)
Worktree: none (in place)

## Scope

Left over from [the town bridges](2026-12-27-streets-level-over-the-ones-below.md): the bridge over
Sveavägen at Sergels torg ran into a house.

## What was wrong

In life that street crosses the roof terrace between two of the Hötorget high-rises. The map has the
terrace as one house 8 m tall, and the bridge is 2 to 4.5 m up where it meets it. Counting every
bridge against every house at 40 places found two more, at Tegelbacken, blocked by houses of 5 m.

## The rule

A house of up to 9 m that a bridge runs through has a gap there. Short town bridges still take the
whole house away, as it would stand across the street below.

- The heights of bridges are not known yet where houses are read, so it goes by the way along the
  bridges to the ground: past 110 m the road is over the roof. That leaves the houses under
  the viaducts at Liljeholmen, Gröndal, Gullmarsplan and south of Gamla stan whole.
- Pieces narrower than 4 m go. The others are painted as one house.

## Railing posts

With the house at Tegelbacken gone, a bunch of six posts showed in the guardrail behind it. Sections
are cut short round a corner and each had a post. They stand at least 1.2 m apart now. The first
version of this crashed the building of the whole street layer, as a section without a post could not
be made breakable. The unit tests passed; a photograph showed the empty ground. There is a test now.

## Left

- Where a ramp without a pavement becomes a street with one, the pavement begins square, with a
  notch of asphalt beside it (Tegelbacken, local -6580, -2212). In [the backlog](../todo/rendering.md).
- Two metres of the trunk road at Skeppsbron (-6157, -1233) still touch the house over the tunnel's
  mouth there.

## Verification

`pnpm lint` (0 errors), `pnpm typecheck`, Vitest (5,103 passed, 3 skipped, 459 files) and `@lean`
(12 passed). `scripts/road-survey.mjs` at 40 places gives the same ride as before. The full
Playwright suite was not run. Not timed on a phone.
