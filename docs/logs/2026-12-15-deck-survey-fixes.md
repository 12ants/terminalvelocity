# The whole road survey run, and its worst deck bumps and warps worked

Date: 2026-12-15
Branch: `claude/deck-survey-fixes` (open)
Worktree: none (in place)

## Scope

1. Run `pnpm road:survey all` on `main` after the deck fairing (2026-12-15).
2. Fix the worst bumps and warps it finds.

## The run

155 places, no errors: steps 0, steep 65, short 84, junctions off grade 47, buried 0, nan 0,
bumps 321, warps 1938.

## Warps that were never twists

The top warps, 467-617%, were all at Gullmarsplan, between ramps of a stacked interchange
several metres apart in height. The deck sheet (`bridgeDecks.ts`) joins ways only within
`SAME_LEVEL` (2 m) of each other, so nothing is blended between those to twist. The survey
now counts a warp only within that 2 m. Warps went from 1938 to 1345, and the worst from
617% to 84%.

## Paths that stepped where they began to follow

Following a carriageway (`followCarriageway`) moved each sample of a path on its own, so
a path beside a carriageway for part of its length stood off itself where it left it:
2.1 m in 2 m on a Gullmarsplan path (a 1.56 m bump, new with the fairing). The move is now
faded in and out over ±10 m along the path, and a sample more than 1.5 m from its target
isn't moved. Gullmarsplan's path went from 1.56 to 0.90 m. Fridhemsplan's (1.08 m) and Järva
krog's (1.0 m) dropped off the list.

## Left as they are

- **Gullmarsplan's trunk ramps** (1.45 m at -5477,959 and those beside it): ramps already
  at 32-37% up a rock 16 m high reach a span lifted to clear the ramp under them. The
  crest is a clearance, so it can't be lowered, and smoothing up to it would make the
  ramp steeper. It was 1.61 m before the fairing.
- **Spånga's paths** (1.22 m at -15762,-8210): bridge ends that come down onto ground
  rising at 20%. The knee is the end, held where it meets the ground.
- Warps went up from 1345 to 1381 with the fade, which is the partly-followed paths at the
  ends of each follow; their worst is unchanged.

## Verification

```
pnpm road:survey all   # 155 places: steps 0, steep 65, short 84, off grade 47, bumps 312, warps 1381
pnpm check             # lint 0 errors, tsc clean, Vitest 3996 passed, 3 skipped
pnpm test:lean         # @lean slice: 11 passed (6.6m)
```

## Follow-ups

- Gullmarsplan's stacked ramps want their ground (the rock the ramps climb) looked at
  before their decks.
