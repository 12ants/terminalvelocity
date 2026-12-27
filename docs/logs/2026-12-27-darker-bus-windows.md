# The bus has darker windows

Date: 2026-12-27
Branch: `claude/project-thread-fsymgo`
Worktree: none (in place)

## Scope

leonel: "the bus should have darker windows so less light gets in".

## What changed

- The glass in `scripts/build-sl-bus.mjs` is near black at 0.62 opacity, was grey-green at 0.33.
- `fixTrafficMaterial` held every vehicle's glass to 0.35, so the bus's own figure never
  reached the game. The bus's glass now says `tinted` in its material's extras and is left as it
  is. Every other vehicle is as before.
- Glass casts no shadow here (it left the saloon black by day), so a darker pane alone keeps no
  light out. The lining, floor, seats and poles are scaled to 0.65 of what they were, in linear
  light, to stand for it.

## Trade-offs and things left undone

- It is the same model everywhere, so the garage's SL bus and other players' buses are darker
  too, and their drivers are harder to see from outside.

## Verification

- Compared before and after in a standalone viewer by day and night, from outside and from two
  places inside, and seen from the rider's seat in the built game.
- Lint 0 errors, types clean, Vitest 460 files, 5112 passed, 3 skipped.
- Playwright: 18 passed (the `@lean` slice and the bus specs).
- Not looked at on a phone.

## Follow-ups

- None.
