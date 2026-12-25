# The player sits on the horse, shoots from it, and climbs on and off

Date: 2026-12-25
Branch: `claude/project-thread-177cvk` (open)
Worktree: none (in place)

## Scope

"make the horse riding aspect better so the player character sits on top of the horse and is
able to shoot from it. add more animations and transitions to the horse, like idle, player
mount/unmount etc." Starting a new game on Djurgården, with a horse in the field, was asked
for in the same message and is another branch.

## A skeleton for the horse

The old model was one gallop of 15 morph targets. A morph target can only play back what was
drawn, so there was no way to a walk, a lowered head or a leg at rest. `scripts/rig-horse.mjs`
takes that mesh, scales it to metres, gives it 29 bones and adds the tack. The file went from
182 KB to 52 KB, since the morph targets were most of it. Rebuild it with:

```
git show 38fc2c2:src/assets/models/animals/horse.glb > /tmp/horse-src.glb
node scripts/rig-horse.mjs /tmp/horse-src.glb
```

The gaits are worked out rather than keyframed: each foot follows its own beat of the stride
and the leg is bent to reach it (`solveLeg`), so hooves do not slide at any speed between two
gaits. Stride phase follows the ground covered; the idle is a pure function of the clock.

## The rider

None of the characters' 34 clips straddles anything. The rider is posed by where the hips,
hands and feet are, in the horse's frame, and `riderRig.ts` bends the arms and legs there after
the clip has played. That is why every character fits the same saddle, whatever its height.
Mounting and dismounting are the same poses in a row, mirrored for the horse's right side.

E walks the player to the nearer stirrup first, through the same walk the car door uses.
Getting off pulls the horse up first and picks a side that is not a wall or deep water.

## Shooting

The combat system took its origin from a body on foot. `mounted` raises the chest to 2.05 m and
starts the shot past the horse's neck, or a shot forward hit the ground beside its head. The
chest turns at most 2.2 rad, so straight back the arm crosses the body.

The camera waits 4 s after a shot before it swings back behind the horse, so a target to
the side can be kept in view.

## The ride itself

The horse went from 0 to a canter in one tick and through walls. It now gathers speed at
4.5 m/s2, pulls up at 7 and slides along buildings, props and cars.

## Trade-offs and things left undone

- Other players still see a box (`docs/todo/multiplayer.md`).
- A street lamp's shadow of the horse has no rider in it (`docs/todo/camera.md`).
- Like every other body, the horse and rider hold still while the free camera is on.

## Verification

```
pnpm lint       # 0 errors, 364 warnings, as before
pnpm typecheck  # clean
pnpm test       # 414 files, 4714 passed, 3 skipped
@lean e2e       # 12 specs passed, e2e/horse-riding.spec.ts among them
```

Looked at in the game on Djurgården, standing, mounting, seated and aiming, and five
of the eight characters in the saddle on a bench page.

## Follow-ups

- Draw the horse and its rider for other players.
