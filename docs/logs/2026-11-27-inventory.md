# An inventory: finds kept, guns found and fed, the phone shown

Date: 2026-11-27
Branch: `ccr-f911944d-s0mqm0` (open)
Worktree: none (in place)

## Scope

The user asked for "an inventory system".

- Asked what it was for, they chose "all three, basic": finds, weapons with ammunition,
  and the phone, in one item system with a slot grid.
- Asked where it lives, they chose the game runtime holding it, as it holds stamina.

They approved the design (`superpowers/specs/2026-11-27-inventory-design.md`) as written,
and chose to have it built in this session from the plan
(`superpowers/plans/2026-11-27-inventory.md`).

## The shape of it

- **`game/inventory/`.** `items.ts` is the catalogue, plain data. `inventory.ts` holds
  twelve slots and pure operations that return a new array and never change their input.
  `inventorySave.ts` holds its own key.
- **One writer.** The runtime keeps the inventory in a ref and is its only writer. Places
  (`PlaceLayer.use(target, t, take)`), combat (`hasWeapon`, `rounds`, `spendRound`,
  `take`) and the panel (`useItem`, `dropItem`, queued and applied once a frame) all go
  through it.
- **Change by identity.** Since an operation never changes its input, the runtime tells
  App the inventory changed by its identity alone (`onInventory`). App draws it and writes
  it through a throttle, as it does stamina.
- **All or nothing.** `addAll` takes a pistol and its six rounds together or not at all.
  A find with no room stays where it is, and its spot is left unsearched so the player
  can come back for it. That is why `pressSpot` asks `take` before touching the place's
  state.
- **The phone is not stored.** The story flag stays the one answer to whether the player
  has it, and the panel lists it apart, under key items. `normalizeInventory` drops one
  found in a save.
- **Not scoped to the origin.** Unlike the stamina and place saves, the inventory is read
  and written away from home: what is in a pocket does not depend on where the origin is.

## Places, combat, the panel

- **Places.**
  - A find is an item now: an energy drink, water, cola, chocolate or glucose.
  - A searched spot may hold more. A station's till has a pistol 30% of the time, a
    shop's 15%, and a diner's kitchen a shotgun 25% of the time.
  - Any till, kitchen or shelves can otherwise hold rounds (30%) or shells (20%).
  - A gun comes with its first rounds.
  - It is all hashed from the place and the spot, as the find and the lines are, so a
    place is the same on every visit.
- **Combat.**
  - A weapon key draws only what is carried ("No pistol." otherwise), and the touch cycle
    skips what is not.
  - A gun asks for a round after its cooldown, so an empty one clicks at its rate of fire.
  - A weapon dropped from the panel is holstered on the next tick.
  - A killed box leaves rounds or shells 35% of the time, for 60 s, picked up within
    1.2 m.
  - The HUD reads "PISTOL 12", or "PISTOL OUT OF AMMO".
- **The panel.**
  - A 4 by 3 grid with an icon by kind and a count. The picked slot's description sits
    under it, with Use (consumables), Draw (weapons) and Drop.
  - The phone opens from its key-item row.
  - I opens it in any mode: a drink can be had on the bus. Draw still refuses off foot.

## Rulings made while building

Every call the plan left open, or that differed from it, is below, with what it costs if
wrong:

- `removeSlot` returns its input for a no-op, so an empty slot dropped is not reported as
  a change.
- A spot's ammunition is drawn apart from its gun roll, so a till that missed its pistol is
  not likelier to hold rounds.
- `CombatSystem.pickups()` was added so the tests and the debug bridge can see what lies on
  the ground. The bridge also gained `give()` and `inventory()`.
- A refused pickup says "No room to carry it." once per time it is stepped on, not once
  ever.
- A box run over can drop ammunition too.
- Using ammunition says "It goes in as I shoot." with its gun carried, and "Carry a gun
  for it." without. Drawing off foot says "Not from here."
- The save slot takes App's in-memory inventory, not the throttled storage, which could be
  1.5 s behind.

## The whole-branch review

A fresh reviewer read the whole branch and found three things worth fixing before merge,
each fixed test first:

- **The shotgun could not be found.** A diner's kitchen is both where its cola is and the
  only place a shotgun can be. A find spot never rolled for anything else, so the plan's
  two tables, built as written, left the shotgun nowhere. The find spot now hands over its
  loot with the find, all or nothing.
- **An empty gun kicked and flashed.** The kick and the flash are drawn from the last attack
  time, which the cooldown set before the round was asked for. A dry click now puts it back.
- **NEW GAME could keep the inventory.** The start screen counted only story and stamina as
  progress. A player with only a pistol in their pocket (started from the map, searched a
  station) got the intro without the reset. Anything carried but the crowbar now counts.

The reviewer also found that, away from home, a place can be searched again after a
reload. I recorded that in [`todo/inventory.md`](../todo/inventory.md) rather than
changing how the places feature saves. Twelve minor points are in the PR for the user.

## Trade-offs and things left undone

- **This changes play for existing players.** Today's players have no inventory save, so
  they start with the crowbar alone. Their guns are now found, not given.
- **A dropped item is gone for good.** Nothing is left lying in the world.
- **The loot chances are first guesses.** Nobody has played through to see whether a gun
  turns up within ten minutes.
- **The icons** are coloured squares by kind.

All four are in [`todo/inventory.md`](../todo/inventory.md).

## Verification

```
pnpm check      # lint clean, tsc clean, 259 files, 3090 tests passed, 3 skipped
pnpm test:lean  # check as above, then 8 of 9 @lean specs passed (8.1 min), combat.spec.ts
                # and places.spec.ts among them
```

The ninth is `tunnels.spec.ts`'s rails-and-trains check. It ran last but one and waited
60 s for a sleeper that the street layer had not drawn yet. It passed alone straight
after, with its file's other two lean specs (45 s), and failed the same way once in the
combat work's lean run, before this branch existed. It is recorded in
[`todo/testing.md`](../todo/testing.md).

The first lean run had also failed one unit test: `trainLayer.test.ts` expected one update
to build its runs, against a wall-clock build budget that a loaded machine did not meet.
Starving the budget to zero reproduced it. The tests that expect a whole build in one
update now ask for an unbounded budget.

`e2e/combat.spec.ts` now gives the pistol and 24 rounds through the bridge before drawing
it. It checks the HUD's count, and the panel's "Slot 2: PISTOL, in hand" and the same
count of rounds.

`e2e/places.spec.ts` asserted full stamina after the fridge, which stopped meaning
anything once stamina starts full and a find no longer refills it. It now checks the
find is in the inventory beside the crowbar.

I also played it headless against `pnpm dev`:

- I gave items through the bridge and let a box land a hit (health 88).
- Using CHOCOLATE from the panel brought health to 100, the +40 capped, and the stack went
  from 2 to 1, with no page errors.
- The panel's screenshot shows the grid, the counts and Use and Drop.
