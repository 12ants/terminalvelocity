# Zombies, stalkers and wolves at night

Date: 2026-12-27
Branch: `claude/project-thread-rk52zt` (merged to `main`)
Worktree: none (in place)

## Scope

leonel: "create more enemy types like zombies and stalkers and spawn them at night in certain types
of locations", then "add wolves to that roam around too, not too overwhelming". Asked, leonel chose
that they come only with the Enemies switch on.

## Where they come

`haunts.ts` reads the map's land use at the point on the spawn ring, not at the walker, so an enemy
stands in its own kind of place. A haunt that holds all it may (6 zombies, 2 stalkers, 2 wolves)
is not filled up with boxes. Streets and squares keep the boxes and bearmen, as does every place by
day. Night is the sky's own `nightFactor`, with a gap between coming (0.5) and going (0.25) so dusk
cannot flick them on and off.

## How they behave

`nightMinds.ts` says which way and how fast; `stepEnemies` moves them as it moves the rest.

- Zombie: 1.5 m/s, weaving, 2.6 in the last 7 m. Slower than a walk, but they come in number.
- Stalker: hides from the view, not from the walker's nose, since what counts is being on the
  screen. After six seconds of being stared at it comes anyway, or a standoff would never end.
- Wolf: at most two. It wanders, leaning back toward the walker past 45 m so it is met at all, goes
  for whoever comes within 13 m, bites for 10 and backs off, and runs for good at 45% health. It
  leaves meat rather than ammunition.

## How they are drawn

As the wild animals are: jointed shapes in code, all written into one mesh, two draws however many
are up. The second is the shade under them and their eyes, unlit, so the eyes show in the dark. No
real shadows: a moving caster has the whole shadow map drawn again.

## Trade-offs and things left undone

- Not measured on a phone.
- A stalker behind a wall counts as seen: a ray per stalker per tick was not worth it.
- Each player in a room meets their own, as with all enemies.

## Verification

In the running game at 23:00: zombies, a stalker and, off the churchyard, a box by Katarina church;
two wolves and two stalkers at Rosendal.

```
pnpm lint            # 0 errors, 453 warnings
pnpm typecheck       # clean
pnpm test            # 467 files, 5165 passed, 3 skipped
playwright @lean     # 12 passed
```

## Follow-ups

Mirrored in `docs/todo/combat.md`.
