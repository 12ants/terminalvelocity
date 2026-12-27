# Animals and horses can be killed for meat

Date: 2026-12-27
Branch: `claude/project-thread-qpyc87` (merged to `main`)
Worktree: none (in place)

## Scope

leonel: "make them and the horses killable and lootable for meat", "them" being the gulls, deer and
foxes of 2026-12-26. Read as: any weapon and the player's own driving kills them, they lie where
they fall, and the meat is something to eat.

## What it takes to kill one

`src/game/hunting/quarry.ts` has the numbers in one table: a gull or a fox is one pistol shot, a
deer two, a horse four, or two close shotgun blasts. The horse was 125 points first, five shots; it
bolts at the first one, and the last landed out of range.

Animals have no physics body. Combat is handed them as a list (`CombatWorld.quarry`) and tests a ball
for each, as it does for the boxes. Bodies for up to 33 animals would have been walked by every ray
and every collision step, for something only a shot asks about.

Aim assist bends onto an enemy first, then onto an animal that can be seen, unless something else
that can be shot stands nearer. Without that order a gull going over drew fire off the box in front of
the player. One more than about 43 degrees over the aim is left alone.

Only the vehicle the player drives runs them over. With all traffic doing it, a horse left by a road
would be dead when its rider came back. A horse costs the car a quarter of its speed, a deer 6%.

Hitting one without a shot also frightens the rest, by the same signal a shot gives.

## Where the dead are kept

In the lists they were already in. That keeps their place from bringing in another beside them,
and both are put away with distance as before (380 m for horses, 420 m for the rest), after which the
field fills again. The cost is that a dead one counts towards how many are out.

The player's own horse is handed to the herd when it dies, model and all, and the player then has
none until they walk up to another or call one. The one being ridden cannot be shot by its rider.

## The meat

Gull 1, fox 1, deer 3, horse 5, which is one full pocket. It gives 50 health and a quarter of the
stamina. A piece is taken at a time until the pockets are full, and the rest stays on the animal.

## Trade-offs and things left undone

- No blood but the red puff a hit already had, and a carcass looks the same with its meat gone.
- Animals are each player's own, so nobody else sees one fall.
- Nothing is saved: a reload brings them back.

## Verification

In the built game, by script: a horse, a deer, a fox and a flying gull shot, the player's own horse
killed with the crowbar and another called and mounted after, a horse run over in the sedan, meat
taken from horse, gull and fox, and a piece eaten.

```
pnpm lint            # 0 errors, 391 warnings
pnpm typecheck       # clean
pnpm test            # 446 files, 4966 passed, 3 skipped
playwright @lean     # 12 passed
```

## Follow-ups

Mirrored in `docs/todo/wildlife.md`.
