# Combat

The enemies and the weapons (`src/game/combat/`, 2026-11-27). Part of the
[backlog](README.md); anything finished moves to [`progress/`](../progress/README.md) and gets
a `logs/` entry. Built in
`logs/2026-11-27-enemies-and-weapons.md`.

- **No pathfinding.** A bearman heads straight for the walker and walks along a wall it is
  stopped by, turning back at a corner. That gets round a building but not out of a closed
  courtyard. A navigation grid from the building footprints would do it.
- ~~Boxes pass through vehicles, and a car cannot run one over.~~ Done 2026-11-27: vehicles
  block them, and a car, the bus or a train going faster than 4 m/s kills one it is in.
  Still open: they pass over anything lower than the controller's step (a bench, a kerb),
  since their height is the ground's, not the obstacle's.
- **The night's enemies** (2026-12-27): their speeds, damage and numbers have not been tuned on
  a phone, nor their cost measured there; the hazmat man (2026-12-28) has the most corners. A stalker behind a wall still counts as seen. In a room
  each player meets their own.
- **The zombie horde** (2027-01-02): its cost on a phone is not measured, and its size, speed and
  damage are first guesses (`HORDE` in `horde/hordeMind.ts`). It passes through lamp posts and
  other thin things, other players do not see it, and there are no waves or score.
- **In a vehicle, enemies still chase but neither spawn nor hurt.** Getting into a car is
  the way out of a fight (and now a way to fight back), which may not be what a story
  wants.
- **Each enemy is moved through the walker's character controller**, which walks every
  body's bounds on every call. Eight enemies cost what eight walkers would. The static
  broadphase grid item in [`play.md`](play.md) would fix both.
- **A prop shot loose rocks rather than settles on its side.** The engine turns a loose
  body about its origin, which the prop generators put at the base. Struck by a car, props
  behave the same; it shows more here, since a weapon hits a prop standing still.
- **The arms hold a weapon, but the body does not aim it.** Since 2026-12-28 the hands are on the
  weapon on foot; the back stays straight, the gun does not tilt with the aim, and the left hand
  falls short on the longest. The crowbar's swing is still the pivot's own rotation.
- **The heavy weapons' numbers are first guesses** (2026-12-28), and their cost on a phone has not
  been measured. A dropped one is not found again short of a new game: no place holds them.
- **Other players see neither a rocket nor its blast**, only what it does to them.
- **The touch weapon button walks through all eight.** The inventory draws one directly.
- **The reticle sits over the walker's head** for most aims. That is where a far aim
  point projects from a camera behind and above the chest. An over-the-shoulder camera
  while armed would move it off.
- ~~No sound.~~ Done 2026-11-27: shots, the swing and its thud, a box hit and killed, a
  prop broken, a vehicle wrecked and the walker hurt or knocked down, each made in the
  browser (`game/audio/combatSounds.ts`), with a Sound effects switch. Not placed in space:
  an enemy killed by a train down the street sounds as close as one at the walker's feet.
- ~~No ammunition, reloading or pickups.~~ Done 2026-11-27 with the inventory: guns are
  found in places and fed rounds, a shot spends one, and boxes drop ammunition. Still no reloading:
  a gun fires straight from what is carried.
- **Nothing combat does is saved.**
  - The damage ledger is per session: a lamp shot twice and reloaded needs three shots
    again.
  - Props knocked over are gone (after ten seconds) only for the session.
- **Not every vehicle can be hurt.**
  - The game's own car is shoved by shots but takes no damage; only the spawned gta vehicles
    have hit points.
  - The bus and trains are immune, as carried bodies.
- ~~Shader compiles on first sight.~~ Not so: the start-up warm-up's `renderer.compile`
  walks hidden objects too, and the combat meshes are in the scene before it runs, so the
  weapons, tracers, puffs and boxes are compiled with everything else.
