# The repository's start

Date: 2026-10-28

Started from the world generation and game of an earlier repository,
without its Author Studio. `src/` is organized as `game/` (camera, vehicles, player,
quests), `world/` (terrain, roads, buildings, props, render, providers, procedural) and
`ui/`; world styling rules moved out of the game folder so the scene builder no longer
depends on it.
