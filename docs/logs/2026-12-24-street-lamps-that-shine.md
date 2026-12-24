# Street lamps that shine

Date: 2026-12-24
Branch: `claude/project-thread-pmav01` (merged to `main`, PR 122)
Worktree: none (in place)

## Scope

"Also improve how the street lights render." How lamps' light lands on the player, vehicles
and buildings is being done in another branch; this is the lamps themselves, their glow, and
their pools on the ground. Photographed at Hornstull, Nacka and Slussen by night, dusk and
day first, to see what was weakest.

## What was weak, and what changed

- **Lamps vanished 125 m from the player and their pools did not.** The halos dissolved with
  the posts (`applyLodFade`), so a road was lit in patches with nothing over it. The glow is
  now left out of that fade: past it a lamp is a point of light, up to where lamps are placed.
  The same draws as before, since a cell's halos were drawn and thrown away pixel by pixel.
- **The metal was black beside its own lens.** No light in the scene falls on it. Each vertex
  now carries how much of its lamp's light reaches it (`withGlow`), added as emission: most
  under the cap, some at the top of the column, a little off the ground. It follows the lens
  through dusk, flicker and being knocked over, because it reads the same attributes.
- **Heads were boxes.** One tapered cap serves every style, a hat over a lantern and a long
  luminaire on an arm. The arm springs from the column and levels out. Main roads' columns are
  galvanised grey, lanterns dark green, by instance colour, so it is still one material.
- **A globe was a flat white disc** with eight corners. It is rounder, and warmer at its rim.
- **The glow** has a faint wide bloom round the old core and skirt (0.9 to 1.6 m). The least
  size on screen grew with it, or a distant lamp's core would have shrunk to nothing.
- **Main roads' pools lay on their pavements.** All pools were round and 15 m. A road lamp's is
  now an oval, 21 m along the road and 13 m across, centred 4.5 m out; a lantern's is round
  and 13.5 m (`LAMP_POOL_SHAPE`). The light map's format, range and peak are unchanged.

## Trade-offs and things left undone

- `lightShadows.ts` and `lampLightRig.ts` still take a pool to be round and 15 m
  (`LAMP_POOL_RADIUS`, `LAMP_POOL_REACH`): the strength of a body's soft shadow is a little off
  at the ends of a road lamp's pool.
- A glow is a larger square to fill, and a far one is no longer discarded. Not measured on a
  phone.
- On the Performance quality lamps have no glow and no pools, as before.

## Verification

```
pnpm check       # 0 errors, 377 files, 4354 passed, 3 skipped
playwright @lean # 11 passed
```
