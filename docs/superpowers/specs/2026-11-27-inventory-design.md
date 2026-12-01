# An inventory: finds, weapons with ammo, and the phone

Status: proposed, 2026-11-27.

**What the user decided**

- They asked for "an inventory system".
- Asked what it should be built around, they chose "all three, basic": one item system with
  a slot grid, holding finds, weapons with ammo, and the phone, each kept simple.
- Asked where the items live, they chose the game runtime holding them, as it holds
  stamina, with the HUD showing them.

Everything else below is the builder's call, marked as such.

## Intent

Today nothing is carried.

- A place's one find (an energy drink, water, cola, a chocolate bar, glucose tablets) is
  used on the spot to refill stamina.
- The three weapons are always in hand, with endless ammunition.
- The phone is a story flag.

An inventory makes the city something to scavenge. What a place gives up is kept for
when it is needed, and a gun is a thing found and fed rather than a key press. It also
gives the story's phone-for-GPS trade the notion of inventory the backlog says it is
waiting on.

## Goals

- **Items.** One item system, `src/game/inventory/`. Every item is one of four kinds:
  - **consumables:** the five finds;
  - **weapons:** crowbar, pistol, shotgun;
  - **ammunition:** pistol rounds, shotgun shells;
  - **key items:** the phone now, a GPS later.
- **Twelve slots.** Each slot holds one stack of one item. A weapon or a key item is a
  stack of one; a consumable stacks to 5; rounds stack to 48 and shells to 24. With no
  room, a find stays where it is ("No room to carry it.") and the place does not count it
  as taken.
- **Finds are kept.** Searching a place's find puts it in the inventory instead of
  refilling stamina at once.
- **Using a consumable** restores stamina, health, or both (builder's numbers):

  | Item | Stamina | Health |
  | --- | --- | --- |
  | Energy drink | full | none |
  | Cola | full | none |
  | Water | half | +20 |
  | Chocolate bar | none | +40 |
  | Glucose tablets | half | +25 |

  Health is the combat health (`combat/health.ts`).
- **Weapons are carried.** 1, 2 and 3 draw a weapon only if it is in the inventory; with
  none, the key does nothing and a hint says so.
  - A gun spends one round or shell per shot. A shotgun shot is one shell, however many
    pellets.
  - Empty, the trigger clicks, nothing fires, and the HUD says OUT OF AMMO.
  - The crowbar needs nothing.
- **Where weapons and ammunition come from** (builder's calls):
  - A new game starts with the crowbar, so combat is reachable from the first minute.
  - A place's search spots other than its find have a chance of a weapon or ammunition,
    decided per place by its id, as its find already is, so it is the same on every
    visit. A pistol is most likely at a filling station's till, and a shotgun in a diner's
    kitchen. Rounds and shells can turn up in any spot. Taken once, it is gone.
  - A box killed has a chance of dropping a small ammunition pickup. It lies on the ground
    and is collected by walking over it, as a stamina item is. It lasts 60 s.
- **The phone** shows in the inventory as a key item whenever the story says the player
  has it. Using it opens the phone (as T does). The story flag stays the one truth of
  whether the player has it, so there is no second owner.
- **The screen.**
  - **I** opens and closes the inventory, an overlay like the other panels: a grid of the
    twelve slots, each with its item's name, count and a small drawn icon.
  - Selecting a slot shows what it is, with Use (consumables, the phone), Draw (weapons)
    and Drop. Drop discards: there is no item lying in the world afterwards.
  - Touch reaches it from the game menu.
  - While it is open, movement input pauses, as it does for the other panels. The world
    does not: enemies still come.
- **The combat HUD** shows the ammunition left in the gun in hand ("PISTOL 12").
- **Saving.**
  - The inventory is kept across reloads under its own key (`nacka.inventory.v1`), written
    through a throttle as stamina is.
  - It is copied into save slots. A slot saved before this loads with the new-game
    inventory, the crowbar.
  - NEW GAME resets it to the crowbar, and Reset clears it.
  - It is not scoped to the origin: what is carried is carried anywhere, unlike the
    places.

## Non-goals

- Weight, durability, equipping into body slots, crafting, trading, shops, money.
- Items lying in the world other than the ammunition a box drops: no dropping into the
  world, no world model for a consumable.
- A GPS item. The kind exists for it; nothing hands one out yet.
- Drawing consumables in the hand.

## Anti-goals

- **An inventory the quiet game has to pass through.** Walking, riding and the story
  never need it. Nothing forces a pickup, and the HUD shows nothing new to a player who
  never searches a place or presses I.
- **Two owners of a count.** Ammunition is spent in the game tick and nowhere else; the
  HUD only shows what the runtime reports.

## Approaches

1. **The game holds it (chosen).** A pure inventory module, owned by the runtime as
   stamina is:
   - pickups go straight in, and a shot spends its round in the same tick;
   - the HUD gets the contents on change, through a callback like `onCombat`;
   - App loads and saves it as it does stamina.
2. **The HUD holds it.** The inventory lives in React state, and the runtime reports
   every pickup and shot. Rejected: it gives the ammunition count two owners, and a shot
   can be fired with a round the HUD has already spent.
3. **Items as story flags.** Rejected: flags cannot count (ammunition, three colas)
   without bending the story engine.

## Shape of the build (for the plan to refine)

- `src/game/inventory/items.ts`: the catalogue (id, kind, label, stack size, effects),
  pure data.
- `src/game/inventory/inventory.ts`: slots and the pure operations: add (with what did
  not fit), remove, use, has, count, spend ammunition, and the new-game inventory.
- `src/game/inventory/inventorySave.ts`: normalizing and storing, as `staminaSave.ts`
  does.
- **Places.** `placeState.ts` says what a search turned up as an item id, not as a
  refill. The runtime adds it, and marks it taken only if it fitted.
- **Combat.**
  - `combatSystem` asks the inventory for a weapon before drawing it, and spends
    ammunition before firing.
  - A killed box may leave an ammunition pickup in the world, drawn and collected in the
    combat layer.
- **Runtime API:**
  - `useItem(slot)`, `dropItem(slot)`;
  - `onInventory(reading)`, fired on change;
  - `initialInventory` in the options, as `initialStamina` is.
- **App.** The I key and the inventory overlay (`ui/components/InventoryPanel.tsx`), the
  save throttle, save slots, and NEW GAME and Reset.

## Settled in the builder check (builder's calls)

- **Existing players.** One with no inventory save, today's every player, starts with the
  new-game inventory: the crowbar. The guns they could draw before now have to be found.
- **Dropping the weapon in hand** holsters it.
- **Where items can be used.** A consumable or the phone can be used in any mode: in a
  car, on the bus. Drawing a weapon is on foot only, as it is now.
- **A full inventory.** An ammunition pickup walked over when there is no room stays on the
  ground, with the same hint as a find.
- **"Half" stamina** is half the current maximum, capped at it.
- **Tests.** The dev bridge (`?dev=1`) gains `give(item, count)`, so the combat e2e spec can
  arm the walker without a place to search.

## Left to the builder

- The icons: small drawn shapes, not image files.
- The chances of a weapon or ammunition in a spot, and of a box dropping ammunition. Tune
  them so a player who searches a few places has a gun within ten minutes.
- How many rounds a pickup holds (builder's start: rounds 6–12, shells 4–8).
