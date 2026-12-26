# Wildlife

Part of the [progress folder](README.md).

Gulls, roe deer and foxes, in `src/game/wildlife/` (2026-12-26,
[log](../logs/2026-12-26-gulls-deer-and-foxes.md)).

- `wildlifeSites.ts` (pure) says where they live, the same for everybody: gulls off a shore
  and on it, deer on grass near trees, a fox anywhere not built on.
- `wildlifeMind.ts` (pure) is what they do: rest, watch, wander and flee; sit, circle and land.
- `animalShapes.ts` makes the three shapes in code and `animalPose.ts` (pure) moves their joints.
- `wildlifeLayer.ts` keeps up to 16 gulls, 6 deer and 2 foxes near the player and draws them
  all as one mesh, with a second for the soft shade under them.
- `__TERMINALVELOCITY_BUS_RIDER__.get().wildlife` lists them under `?dev=1`.
