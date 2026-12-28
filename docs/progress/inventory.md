# Inventory

Part of the [progress folder](README.md). 

- Twenty-four slots of what the player carries (`game/inventory/`), held by the runtime and
  shown by I, the game menu and a legend chip (`InventoryPanel.tsx`).
- **Finds are kept.** A place's find (an energy drink, water, cola, chocolate, glucose) is
  kept rather than drunk on the spot, and used later for stamina, health or both.
- **Guns are found**, besides the one of each, with ammunition, that a new game carries. A station's till or a diner's
  kitchen now and then holds a pistol or a shotgun, with their first rounds, and searched
  spots hold ammunition. Boxes drop it too, to be walked over.
- **Ammunition is spent.** A shot spends a round, an empty gun clicks, and the combat HUD
  shows what is left.
- **Gas cans** (2026-12-24) come from filling stations, and rarely from a shop's or diner's
  shelves or a parked car. POUR, in the inventory or on the gauge, empties one into the
  vehicle driven or stood by.
- **Meat** (2026-12-27) is cut from killed animals and horses, and gives back half the health
  and a little stamina ([wildlife](wildlife.md)).
- The phone shows as a key item. The inventory is saved across reloads, away from home
  too, and in save slots; NEW GAME resets it.
