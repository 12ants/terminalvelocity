# Inventory

Part of the [progress folder](README.md). 

- Twelve slots of what the player carries (`game/inventory/`), held by the runtime and
  shown by I, the game menu and a legend chip (`InventoryPanel.tsx`).
- **Finds are kept.** A place's find (an energy drink, water, cola, chocolate, glucose) is
  kept rather than drunk on the spot, and used later for stamina, health or both.
- **Guns are found.** A new game carries only the crowbar. A station's till or a diner's
  kitchen now and then holds a pistol or a shotgun, with their first rounds, and searched
  spots hold ammunition. Boxes drop it too, to be walked over.
- **Ammunition is spent.** A shot spends a round, an empty gun clicks, and the combat HUD
  shows what is left.
- The phone shows as a key item. The inventory is saved across reloads, away from home
  too, and in save slots; NEW GAME resets it.
