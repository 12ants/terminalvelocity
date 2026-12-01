# Enemies that close in, and a crowbar, a pistol and a shotgun

Date: 2026-11-27
Branch: `ccr-f911944d-s0mqm0` (open)
Worktree: none (in place)

## Scope

The user asked for:

1. Rudimentary enemies that spawn as squares and move in on the player.
2. A weapon system: melee (a crowbar) and guns, which hurt and kill enemies and damage
   property.

I asked why they wanted it now. The answer was "continue", so I made these choices and
stated them before building:

- Off by default (Settings > Game > Enemies, or K), so the quiet city is unchanged for
  anyone who does not ask for a fight.
- Red boxes spawn 24–40 m out and chase the walker. Touching it hurts it. At zero health
  the walker is knocked down: the enemies are cleared, health refills, and nothing spawns
  for 6 s. There is no game over.
- 1 crowbar, 2 pistol, 3 shotgun, and the same key again puts it away. The left mouse
  button (still the look drag) or R attacks; touch gets ARM and FIRE.
- Property is street furniture and the spawned vehicles. Buildings take no damage.

## Where it lives: `src/game/combat/`

- `weapons.ts`: the weapon table, the cooldown, the shotgun's scatter, the aim assist
  and the crowbar's arc. Pure.
- `enemies.ts`: spawn ring, chase, wall detours, contact damage, death and pruning.
  Pure, over an injected `groundAt` and `move`.
- `health.ts`: the walker's health and regeneration, hit points for each prop kind and
  vehicle kind, and the damage ledger by id.
- `combatSystem.ts`: the glue the runtime ticks. It resolves attacks against the physics
  world and applies what a hit does to whatever it lands on.
- `combatModels.ts`: what is drawn. One instanced mesh for the boxes, box-built weapons in
  the hand, tracers, puffs, a muzzle flash and the reticle.
- `combatDebugBridge.ts`: `window.__NACKA_COMBAT__` under `?dev=1`, for the e2e spec.

`nackaRuntime.tsx` holds only the wiring:

- the system is built beside the prop layer;
- it is ticked once per fixed step, before `physics.step`, so a prop shot loose falls in
  that same step;
- it is drawn once per frame on the simulation clock;
- weapon requests are queued in `control`, like every other setter, because the scene
  mounts a microtask after the runtime.

## What a hit does

- **Enemy:** loses health and is shoved along the hit.
- **Prop:** loses health against `PROP_HEALTH[kind]` (a post box 45, a lamp 70, a tree 160;
  a fountain is immune). At zero it is torn loose through a new `PhysicsWorld.dislodge`,
  the same promotion and listeners an impact uses. So the prop layer remembers it lying
  where it fell, across rebuilds, exactly as it does for a car crash. The prop's kind now
  rides in its body's `userData.propKind`.
- **Spawned vehicle:** wrecked at zero (`wreckGtaVehicle`). Its materials are copied and
  darkened: they are shared by every vehicle from the same GLB, and darkening them in
  place would burn out every sedan in the street. It is thrown up, and
  `nearestGtaVehicleInReach` skips it, so it cannot be boarded.
- **Anything else loose:** shoved, capped at 4 m/s of its own mass, so a pistol barely
  rocks a car.
- **Buildings, ground, bus, trains:** a puff only. The bus and trains are carried, and
  their pose would overwrite a shove.

## Aiming

- **Horizontal: the body is the aim.** With a weapon drawn, the look drag turns the walker
  itself instead of swinging the camera off it, so a shot goes where the view looks. The
  look yaw is folded into the heading each tick.
- **Vertical.** Shots leave from the chest (1.3 m), and the chase camera gives no way to
  aim down. The first real-game test fired 34 pistol shots over a parked sedan without
  touching it. So a shot dips, nearest the aim first, onto the first thing it can damage
  within 14° under the aim. The old shooters' vertical auto-aim worked the same way. A
  wall in front still stops it, because only a ray whose first hit is a target counts.
- **Onto enemies.** A shot bends onto an enemy within a few degrees of the aim
  (`assistCone`). The cone widens with the box's own width up close.
- **The reticle** is a ring at the point a shot would land, red when it is on an enemy.
  It is updated 30 times a second rather than every tick: it takes up to seven raycasts,
  and each walks every body.

## Enemies in the street

- **Wall detours.** A box makes no headway against a wall between it and the walker. In
  the first real run several stood at the same coordinates for half a minute.
  - A box stopped while chasing now walks square to the walker's bearing for 1.2 s.
  - If it is stopped again more than halfway through, it is in a corner and turns the
    other way.
  - The flip waits half a detour because the box is still turning off the wall at first,
    making no headway either. Without the wait it flipped every tick and stood still.
- **Spawn points.** A spawn point must be dry, have no roof over it (a ray down from
  200 m), and need no push from the controller.
  - The roof check exists because the controller only pushes a box out of a wall it is
    near. Well inside a building the nearest face is the floor, so the push is vertical
    and was ignored.
- **Movement** goes through `resolveCharacterMovement`, the walker's own controller, at a
  box's size.

## Drawing

- **No lights.** A muzzle flash that was a `PointLight` would change the scene's light
  count on every shot, and three.js recompiles every lit material when that happens. The
  flash is an additive mesh.
- **Puff colours from the start.** The puffs' instance colour is set when they are made: an
  attribute appearing on the first hit would recompile the shader mid-fight.
- **Weapons out to the right.** They are held out to the right, a size up, and the guns
  turned 0.3 rad outward. Held at the chest they were behind the walker's own back from a
  chase camera, and a gun pointed straight away from the camera is only its back end.

## Trade-offs and things left undone

All of these are in [`todo/combat.md`](../todo/combat.md).

- **No pathfinding.** A box can still be lost in a courtyard.
- **Collision gaps.** Boxes ignore vehicles and pass over obstacles lower than the
  controller's step.
- **Loose props rock.** A prop shot loose rocks rather than settles on its side. The
  engine turns a loose body about its origin, which is at its base. That is not new.
- **Weapons don't follow the animation.** They sit at a fixed point by the hand, not on
  the arm bone.
- **No audio, ammo or reload.**

## Verification

```
pnpm check      # lint clean, tsc clean, 246 files, 2882 tests passed, 3 skipped
pnpm test:lean  # check again, then 8 @lean Playwright specs passed (6.1 min), the new
                # e2e/combat.spec.ts among them (24.9 s)
```

`e2e/hud-mobile.spec.ts` fails 5 of 6, and it fails the same 5 on the untouched base
(stashed and run). That is the known start-menu issue in `todo/testing.md`.

Played headlessly against `pnpm dev` with scripts in the session scratchpad:

- The pistol killed a box spawned ahead, and the crowbar one at arm's length.
- Two boxes left alone knocked the walker down at 24.6 s of game time, which cleared the
  rest.
- Boxes got round obstacles.
- A sedan spawned on the open street was wrecked in 7 pistol shots, the last at a dip of
  0.17 rad (`lastHit` on the bridge).

## Follow-ups

See [`todo/combat.md`](../todo/combat.md).
