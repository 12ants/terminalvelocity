# Lights on what can be searched

Date: 2027-01-02
Branch: `claude/project-thread-weylt1`
Worktree: none (in place)

## Scope

leonel: "make lootable places stand out more with lights, out and in". Read as the places to walk
into (`world/places/`): filling stations with their pumps, shops and diners.

## What is lit (`world/places/lootLights.ts`)

- **Outside:** a green lamp over the door with its light on the wall and the ground, the sign's
  own face, and the windows. Street lamps are amber, so a lamp of any warm colour was lost among
  them; green is the emergency exit's. Its glow is twice a street lamp's, and never shrinks below
  2% of the screen's half height.
- **Inside and on the pumps:** an amber lantern on each till, fridge, shelf, kitchen top and pump
  nobody has searched. It goes out when its spot is searched, and with the last of them so do the
  door lamp, the sign and the windows: the lights mean "something left here", not "a shop". It
  is the spot being unsearched that lights it, not what it holds, which would give the find away.
  A spot with no room in the pockets for its find stays lit. All of it follows the saved places.

## Why no real lights

The number of lights in the scene is compiled into every lit program (`render/fewLights.ts`).
What a lantern lights is instead worked out once, when the place is built: the faces within 4 m,
cut into 0.75 m cells, laid 6 mm over the ones they light and added to them. So shelves, floor and
walls are lit in their own colours, in one draw a room. The light is placed where the player
stands to search, not in the lantern, which stands on the very thing it should show.

It takes no fog, which would add the haze's colour, so on the ground and the pumps it fades out at
110 to 150 m; the door lamp, the sign and the windows carry on from there.

## Cost

- Draw calls at night, headless, five views each: 157 to 187 before and 168 to 199 after at the
  Ingo station; 139 to 150 before and 147 to 159 after at Medborgarplatsen.
- Building the largest station tried: 1.4 ms before, 8.5 ms after, in slices of at most 0.8 ms.
  The first version took 4 ms in one slice turning lists into typed arrays.
- About 6,700 triangles at that station, 4,300 of them drawn only within 80 m.
- Not timed on a phone.

## Trade-offs and things left undone

- The light lands on the place, not on the player or a car in it.
- Shops in a block's ground floor are not places, and are not lit.

## Verification

```
pnpm lint                 # 0 errors
pnpm typecheck            # clean
pnpm test                 # 492 files, 5346 tests passed, 3 skipped
playwright --grep @lean   # 13 passed, in two shards
```

Photographed by night and day at the Ingo station (18.17649, 59.31211) and the diner at
Medborgarplatsen (18.0718, 59.3148), from the door, 28 m, 90 m and inside.
