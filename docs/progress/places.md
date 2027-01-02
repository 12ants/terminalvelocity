# Places to walk into

Part of the [progress folder](README.md). 

- The map's filling stations are places to walk into, abandoned. A station is a shop
  with a door and windows (glazed, smashed out or boarded) and a canopy over pump islands
  in front of it. Inside are a till, fridges, looted gondolas (one over on its side),
  fallen ceiling tiles and litter, all seeded by the place, so it is the same mess every
  visit. So are shops and diners where their POI stands in a low building of its own. A
  café in a block's ground floor stays a facade. On the shipped tiles that is 25 of 34
  stations, 36 shops and 195 diners (`world/places/`).
- E opens and closes the door, tries the lights (most have no power; the rest stutter on
  and flicker), searches the shelves, fridge, till or kitchen, and tries the pumps:
  every station has two gas cans, and some of its other pumps one more (2026-12-24). One
  find a place refills stamina. The roof is cut away over a player inside
  (`game/places/`). Speech lines now show in zen mode, since each answers a press. How
  each place was left is saved across reloads, in save slots, and erased by NEW GAME
  (`placeSave.ts`, 2026-11-27).
- Lights say where there is something left to search (`world/places/lootLights.ts`,
  2027-01-02): a green lamp over the door, the sign and the windows outside, and an amber lantern
  at each unsearched spot and pump. A searched spot's lantern goes out, and with the last of them
  the place goes dark.
