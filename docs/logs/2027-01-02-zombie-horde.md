# A zombie horde that climbs over itself

Date: 2027-01-02
Branch: `claude/project-thread-bx60v9` (open)
Worktree: none (in place)

## Scope

leonel: "implement a new enemy mode that spawns hundreds of zombies that go after you and climb
over each other to get to you", and "it needs to be performant".

## What it is

Zombie horde in the menu switches it on and off. 300 come from 30-46 m away in about eight
seconds, and more as they die. It works by day and by night, with or without Enemies, and on foot,
on a horse or at the wheel. Every weapon works on them. Knocked down, the player gets six
seconds before they come again. It is off at every start, as the radio is. On a phone three
hundred zombies left on by mistake should not greet the player at the next load.

## Why they heap up

Nobody plans a heap. Each zombie runs along the way, stays a body's width from the others, climbs
onto one that has stopped in front of it, and stands still while someone stands on it
(`hordeMind.ts`). `heapCeiling` says how high the heap may be where one stands: steep against a
wall, low round a player on open ground. In simulation they got onto 2.5, 4 and 6 m
blocks after 11, 15 and 18 s.

Two things made heaps wrong at first. A zombie counted as standing on one that was climbing up
past it, which lifted whole heaps a layer at a time (4.3 m on flat ground). And a crowd kept
running at those in front, four to a place; one behind somebody who has stopped now slows down.

## Why it is cheap

- **One map for all** (`hordeField.ts`): 96 x 96 m, a square metre each, asked of the physics world
  a few hundred squares a tick, then remembered. The night's enemies each ask on every tick.
- **One search for all**: outward from the player, a slice a tick.
- **Half think each tick**, a quarter of those standing still. Nothing is allocated once all are up.
- **Three draws** (`hordeModels.ts`): near, far with a third of the corners, and the soft shade.
  The poses are baked once into a small texture that the vertex shader reads (`hordeBake.ts`),
  a few a frame. That is one more patched material, which the performance rules ask to keep few:
  plain instancing would take a draw for each frame of each clip, skinning one for each zombie.
- No real shadows, no lights, and none sent that the camera does not see.

Measured here, on a desktop-class processor, not a phone:

| | |
|---|---|
| Moving all 300, mean a tick, simulation alone | 0.3 to 0.4 ms |
| Asking the real world and moving them, in the game, under the profiler | about 1 ms a frame |
| Draws for the horde | 3 |
| Shader programs compiled when it starts | 0 (compiled with the rest at load) |

## Trade-offs and things left undone

- Numbers are mine: 300, 3.7 m/s, 45 health, 6 a blow and at most five blows a second.
- A square metre is the finest it sees, so they run through lamp posts.
- Water stops them. In a bus or a train they neither come nor hurt.
- They beat on a vehicle under 5 m/s until it is a wreck; over 4 m/s it runs them down, each
  taking a little of its speed.
- The count of those up is not in the HUD's reading: it would redraw the whole HUD forty times a
  second while they come.

## Verification

```
pnpm lint       # 0 errors
pnpm typecheck  # clean
pnpm test       # 498 files, 5396 tests, 3 skipped; the menu's list of buttons failed first, was
                # updated for the new one, and that file run again: 162 passed
playwright --grep @lean  # 13 passed
```

Looked at in the game by day at Rosendal, by night in town, and from a 4 m roof in Nacka, which
they heaped up to and over. No browser test of its own: the unit tests cover the heap, the way
round a house, the weapons, the car and the button.

## Follow-ups

- Time it on leonel's phone; `HORDE.size` is the number to change.
