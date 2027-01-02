# An AK-47, a sniper rifle, an RPG, grenades and a chainsaw

Date: 2026-12-28
Branch: `claude/project-thread-8nzomy`
Worktree: none (in place)

## Scope

leonel: "add more weapons to the game like ak47 and sniper rifle and rpg and grenades and a
chainsaw". Everything else below was chosen while building, not asked for: the keys, the numbers,
that they are carried from the start, that a player's own blasts hurt, and that the chainsaw needs
no fuel.

## The five weapons

| Key | Weapon | Damage | Range | Starts with |
| --- | --- | --- | --- | --- |
| 4 | AK-47 | 18 every 0.1 s | 120 m | 200 rounds |
| 5 | Sniper rifle | 140 | 400 m | 30 rounds |
| 6 | RPG | 280 at the middle | 7.5 m blast | 10 rockets |
| 7 | Grenade | 190 at the middle | 6.5 m blast, 2.4 s fuse | 10 |
| 8 | Chainsaw | 12 every 0.1 s | reach | no ammo |

- **Weapon kinds are letters only** (`launcher`, not `rpg-7`): the multiplayer protocol accepts
  nothing else as a weapon's name.
- **Flight and blast are their own file** (`explosives.ts`), without Three.js, so they are tested
  as numbers. A rocket goes off 0.1 m short of what it hits: on the surface itself the wall it hit
  counted as cover, and sheltered everybody from the blast.
- **The shooter takes a third of their own blast**, so a rocket at the feet costs something and one
  across a street does not.
- **No light for a blast.** Changing the number of lights recompiles every shader in view, which is
  a stop at the moment of the bang. The fireball is additive squares, the smoke ordinary ones, two
  draw calls while something burns and none otherwise (`blastModels.ts`).
- **Each weapon is one merged mesh** with vertex colours and a shared material.

## The scope

Q, the right mouse button or SCOPE on a phone. It narrows the view to 11 degrees, slows the look by
the same share, and hides the character. The health strip moves to the bottom while it is up,
because on a phone held sideways it lay over the cross.

## Hands

The long weapons floated beside straight arms. `riderRig.ts` got `reach`: each arm is bent so that
its hand comes to the weapon's grip, on foot.

## Inventory and old games

The bag went from 12 to 24 slots, since eight weapons and their ammo fill twelve. A save from
before is handed the heavy weapons once. AK rounds turn up in a tenth of the ammo spots.

## Trade-offs and things left undone

- Numbers are first guesses, and the cost on a phone is not measured.
- Other players see neither a rocket nor its blast, only what it does to them.
- The new weapons were not looked at from horseback.
- The touch weapon button walks through all eight.

## Verification

Played in headless Chromium by day at Rosendal and at 23:00: all five fire, ammo falls, the scope
opens and closes, explosions fell trees. The phone layout was looked at 844 by 390.

After merging `origin/main`:

```
pnpm check                    # lint 0 errors (484 warnings), tsc clean, Vitest 487 files, 5,359 passed, 3 skipped
playwright test --grep @lean  # 13 passed (two shards)
```

## Follow-ups

In [`docs/todo/combat.md`](../todo/combat.md).
