# Horses loose in the fields, in every coat, faster and able to jump

Date: 2026-12-25
Branch: `claude/project-thread-177cvk` (open)
Worktree: none (in place)

## Scope

"improve the horse aspect so they appear on field more often and have randomly generated fur
colors and make the walk around a bit and remove the saddles and make them faster and improve
their idle animations so they feel more active and add ability to jump with the horse instead
of slow walk"

"Remove the saddles" was read as all the tack: a bridle with nobody holding it looks wrong on
a horse loose in a field.

## Horses in the fields

`horseField.ts` cuts the map into 130 m cells and asks of each whether it has open grass with
24 m to spare round it: not a wood, pitch, graveyard, garden, road, water or house. Most that
do hold up to four horses. It depends on the map and the cell alone, so a field is the same
field however it is come to. Over the shipped tiles, there are more than twenty horses within
900 m of the Rosendal meadow, several of them in it.

`horseHerd.ts` keeps the nearest nine on models it uses again as the player moves. They are
stepped by the same `stepHorse` as the ridden one, so they slide off walls and refuse deep
water too. Getting on one swaps it with the player's own horse, and nothing moves.

A loose horse stands, wanders within 42 m, sometimes runs and leaps, stands still for somebody
walking up within 8 m, and bolts from a fast car or a shot.

## Coats

The model's six flat colours are repainted per horse from its seed (`horseCoats.ts`): eleven
coats, shaded a little differently each time, some with a blaze, white legs or pinto patches.
The horse the spawn menu brings has a new coat each visit.

## The ride

- W is a canter at 8.5 m/s (it was a trot), Shift a gallop at 15 m/s (7.5 before).
- Space or X leaps 1.4 m high. The touch buttons are JUMP and GALLOP; WALK is gone.
- A drop of more than 0.45 m is fallen down, where the horse used to be put at the foot of it.
- The rider vaults on, sits bareback and holds the mane.

## Trade-offs and things left undone

- Each player has their own loose horses, and others still see a box
  (`docs/todo/play.md`, `docs/todo/multiplayer.md`).
- A wall stops a leaping horse at any height below the wall's top.

## Lint ran out of memory

`eslint .` had crept up to its 4 GB heap as the code grew, and this change took it over: it
aborted on GitHub and, run with the same limit, here. `pnpm lint` now has 6 GB; 5 GB was enough
for all 380 warnings and no errors. `terminalVelocityRuntime.tsx` was the file named the first
time this happened (2 GB, log 2026-12-07-vehicles-dude-bearman), so splitting it is the way back.

## Verification

```
pnpm lint       # 0 errors, 380 warnings
pnpm typecheck  # clean
pnpm test       # 424 files, 4775 passed, 3 skipped
@lean e2e       # 12 specs passed, e2e/horse-riding.spec.ts (now with a jump) among them
```

Played on Djurgården: got on a loose horse, galloped, leapt, and photographed the meadow.

## Follow-ups

- Share the horses between players.
