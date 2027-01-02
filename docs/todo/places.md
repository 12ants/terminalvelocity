# Places to walk into

The abandoned filling stations, shops and diners off the map (`world/places/`,
`game/places/`, 2026-11-26). Part of the [backlog](README.md); anything finished moves to
[`progress/`](../progress/README.md) and gets a `logs/` entry. Why each was left is in
`logs/2026-11-26-abandoned-places.md`.

- What a player did in a place is saved by its id (`placeSave.ts`, 2026-11-27). A place
  whose id moves between sessions (a tile seam's copy of its building, a metre off) is met
  as found.
- A find is a stamina refill and a line. With an inventory, the story's errands (groceries,
  `docs/story/`) could point at a shop.
- Only a building that is all of its place becomes one. A shop on a block's ground floor
  would need the facade hollowed round a room, which nothing does.
- Of the 34 stations on the shipped tiles, 9 are not places: 2 stand in tall buildings, 7
  have no room for a canopy and a shop by the planner's rules (`ADDED_SHOP_SPOTS`).
- Interiors have no real light: emissive tubes and additive pools, as the bus fakes its
  saloon's, and lanterns whose light is baked over the fittings (`lootLights.ts`). Neither
  lands on the player. A torch-lit room at night is the ambient light and the torch.
- Past 500 m a place is not drawn at all: the skyline leaves its building out, and the
  place layer builds only within 420 m. Past 80 m its fittings are not drawn, so a lit
  shop seen from further looks empty through its windows.
- A station's gas is found once and never comes back, like the rest of the loot.
- The camera's boom stops at a place's walls, so a player inside near a wall is seen from
  close behind; the roof is cut away so the boom can rise, but not over the walls.
