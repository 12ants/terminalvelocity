# Inventory

What the player carries (`src/game/inventory/`, 2026-11-27). Part of the
[backlog](README.md); anything finished moves to [`PROGRESS.md`](../PROGRESS.md) and gets
a `logs/` entry. Built in [`logs/2026-11-27-inventory.md`](../logs/2026-11-27-inventory.md)
from [`superpowers/specs/2026-11-27-inventory-design.md`](../superpowers/specs/2026-11-27-inventory-design.md).

- **No GPS.** The `key` kind exists for one, but nothing hands it out, and the bonfire's
  phone-for-GPS trade is unbuilt. When it is, the phone stays a story flag: the trade
  clears the flag and adds the GPS.
- **Drop throws away.** Nothing is left lying in the world, so a dropped pistol is gone for
  good. Dropping into the world would need a pickup for every kind of item, not only the
  ammunition the boxes leave.
- **Loot tuning is first guesses.** The chances are a pistol in 30% of station tills, 15%
  of shop tills and a shotgun in 25% of diner kitchens. Nobody has played through to see
  whether a gun turns up within ten minutes, as the design wants.
- **The touch layout is not tuned.** The panel is the same panel on a phone, reached from
  the game menu. No e2e looks at it at a phone's size.
- **The icons are coloured squares by kind.** An icon per item would read faster.
- **Using a consumable says nothing.** The meters move, but there is no line and no sound.
- **Away from home, a place can be searched again after a reload.** The places feature
  neither reads nor writes place memory away from home, while the inventory keeps what was
  taken, so loot outside greater Stockholm can be had over and over. Keeping that place
  memory under its own origin-scoped key would close it.
- **Old place saves forfeit their loot.** A till searched before 2026-11-27 answers
  "Nothing else here." and never gives the pistol it may now hold.
