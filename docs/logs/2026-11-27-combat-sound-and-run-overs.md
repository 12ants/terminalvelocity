# The fight is heard, and vehicles block and run over the boxes

Date: 2026-11-27
Branch: `ccr-f911944d-s0mqm0` (open, PR #32)
Worktree: none (in place)

## Scope

A follow-up to [`2026-11-27-enemies-and-weapons.md`](2026-11-27-enemies-and-weapons.md).
The user's "continue", after the first PR was up, I took as: keep going on the combat
backlog. I picked the items that make it play most like a game:

1. Vehicles: a parked one blocks the boxes, and one driven into a box kills it.
2. Sound for the fight.
3. No shader compile the first time a weapon is drawn.

## Vehicles (`combatSystem.ts`, `characterController.ts`)

- **Blocking.** `resolveCharacterMovement` takes a new `movingSolids` category mask: dynamic
  bodies in it block as walls do. It defaults to none, so the walker is unchanged; it shoves
  what it walks into through its own physics body. The boxes have no body to shove with,
  so they pass `CATEGORY_CAR`.
- **Running over.**
  - Each tick, the vehicles going faster than 4 m/s are collected: the car and the spawned
    vehicles (`CATEGORY_CAR`), the bus and the trains, all of which carry a real velocity.
  - Each live box is then tested against them with the narrow phase, as a sphere probe of
    the box's size: the shape the controller moves it as, so what a car runs over is what
    would have stopped the box.
  - A box in a fast vehicle dies and is thrown on at 0.8 of the vehicle's speed.
  - 4 m/s is about a walk, so a car rolling to a stop among them nudges them aside instead
    (through the blocking above).

## Sound (`game/audio/combatSounds.ts`)

- **Made, not loaded.** Each sound is a recipe of noise or tone layers, each with a swept
  pitch or filter and an exponential decay. The pistol is a crack of band-passed noise
  over a falling thump, and the shotgun is longer and lower with a tail. A box hit is a
  square blip, and a box killed a falling square. Recipes are plain data; the tests check
  every sweep stays positive, which an exponential ramp needs, and every sound is under
  1.5 s. Nothing to fetch and nothing to decode, and the boxes are not realistic either.
- **What makes a sound.** `combatSystem.tick` returns the sounds heard that tick, each kind
  once. Eight shotgun pellets landing are one hit, and four boxes hurting the walker in one
  tick are one grunt. The runtime hands them to App (`onCombatSound`), which plays them,
  as it plays the music. A press anywhere makes the context, as it does for the music.
- **Volume and switch.** 0.35, under the music's 0.5. Settings > Game > Sound effects
  turns them off; the setting is saved.

## Shader warm-up: nothing to do

The backlog said the combat materials would compile the first time they were drawn. They
do not. The start-up warm-up compiles the whole scene with `renderer.compile`. In this
three.js (0.185) that walks every object, hidden or not (`scene.traverse`, not
`traverseVisible`), and the combat meshes are added to the scene before it runs. The
entry is struck through with the reason.

## Trade-offs and things left undone

- **Not placed in space.** A box run over by a train down the street sounds as close as
  one at the walker's feet. A panner per sound, from where it happened, would fix it.
- **Low obstacles still don't stop boxes.** They pass over anything lower than the
  controller's step (a bench).
- **I did not see a run-over in the browser.** It needs a box and a driven vehicle lined up
  under software rendering. The unit test runs a car through a box in a real physics world.

## Verification

```
pnpm check      # lint clean, tsc clean, 247 files, 2894 tests passed, 3 skipped
pnpm test:lean  # check as above, then 7 of 8 @lean specs passed (combat.spec.ts in 28 s)
```

The eighth, `tunnels.spec.ts`'s "draws the rails ... and runs trains on it", failed once in
that run. I lost its message to the output filter. It passed alone straight after, and
again in a run of the whole file. Its world has enemies off, so the combat tick does
nothing there. The same file's non-lean "gets off a ridden train at its next station"
failed too, and fails the same way on the untouched base (stashed and run). These train
timing checks are worth a look of their own; they are not this change's.

In a headless browser against `pnpm dev`, I fought with the pistol, the shotgun and the
crowbar. 16 attacks and 2 kills started 87 sound nodes, with no page or console errors.
