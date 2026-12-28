# Combat

Part of the [progress folder](README.md). 

- Enemies and weapons, off until switched on (Settings > Game > Enemies, or K). Bearmen, two
  at most, spawn 24-40 m round the walker, dry and in the open, and close in. They walk along
  a wall that stops them and turn back at a corner, and hurt the walker on contact. At no
  health it is knocked down: the enemies are cleared, health comes back, and spawning
  pauses. 1, 2 and 3 draw a crowbar, a pistol and a shotgun; the left button or R attacks
  (touch: ARM and FIRE).
- At night, in some places, others come instead (`haunts.ts`, `nightMinds.ts`): zombies and a
  few stalkers on burial ground and round industry, railways, hospitals, quarries and building
  sites; stalkers and wolves in woods and parks. A stalker stands still while on screen and
  creeps up when not; a wolf wanders, bites whoever comes near and backs off. Hazmat men
  walk their rounds by industry, railways and hospitals, and come on without a pause once they
  see the walker (`hazmatShape.ts`, `logs/2026-12-28-hazmat-men.md`). By day the dead and the
  stalkers fall and the rest leave (`logs/2026-12-27-zombies-stalkers-and-wolves.md`).
- Shots aim along the walker, which a drag now turns while armed. They bend onto an enemy
  a few degrees off and dip onto something they can damage under the aim.
- Street furniture has hit points by kind and is torn loose at none, through the same
  dislodge a car crash uses, so it stays down where it fell. A spawned vehicle is wrecked:
  burnt out, thrown, and no longer boarded. A health bar, the weapon and the tally show
  while there is a fight (`game/combat/`,
  `logs/2026-11-27-enemies-and-weapons.md`).
- Animals and horses can be shot, struck and run over too, enemies or no enemies
  ([wildlife](wildlife.md)).
- The fight is heard, from sounds made in the browser (`game/audio/combatSounds.ts`, with
  a Sound effects switch), and vehicles take part: a parked one blocks the enemies, and a
  car, the bus or a train going faster than a walk runs one over.
