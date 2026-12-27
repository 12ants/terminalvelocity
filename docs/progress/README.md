# Progress

What exists today, one file per change and one per area. Session-level detail lives in
[`logs/`](../logs/); this is the standing summary. Split on 2026-12-22 from what was
`docs/PROGRESS.md` (logs before that date still name it): every branch wrote to the top of
that one file, so any two of them conflicted.

## Adding progress

- **Each change gets a new file** in [`changes/`](changes/), named like its log:
  `changes/YYYY-MM-DD-slug.md`. A title, a `Date:` line, one short paragraph on what is
  different now with the numbers that matter, and a link to the log.
- **Do not list it here.** The folder sorts by date, and a shared list would bring the
  conflicts back.
- Edit an area file below only when a change makes something in it untrue. A new area gets
  a file of its own and a row here.
- Never gather entries into one running file again.

## Areas

| File | What is in it |
| --- | --- |
| [Play](play.md) | The bus ride, walking, the car, what the player can do. |
| [Player and vehicles](player-and-vehicles.md) | The walker's bodies and the spawnable vehicles. |
| [Wildlife](wildlife.md) | The gulls, the deer and the foxes. |
| [Stable and horse](stable-and-horse.md) | The stable, the tranquilizer, the horse, and the removed dog. |
| [Combat](combat.md) | Enemies and weapons. |
| [Inventory](inventory.md) | What is carried and how it is found. |
| [Places](places.md) | The filling stations, shops and diners to walk into. |
| [Story](story.md) | The story schema, engine and projects. |
| [Multiplayer](multiplayer.md) | Rooms, shared vehicles, crashes. |
| [Camera](camera.md) | Camera modes, the opening film, the follow camera. |
| [Interface](interface.md) | Title screen, HUD, prompts, touch, keys. |
| [Physics](physics.md) | The in-house engine, colliders and prop physics. |
| [World start](world-start.md) | Where the game starts and starting elsewhere. |
| [World data](world-data.md) | Tiles, elevation, seams, caches. |
| [Procedural generation](procedural-generation.md) | Scatter, rules and world settings. |
| [World richness](world-richness.md) | The 2026-12-01 and 2026-12-02 passes over props, roofs, waterways and doors. |
| [Roads, junctions and bridges](rendering-roads.md) | How roads are drawn and stood on. |
| [Road rules](road-rules.md) | How roads, bridges, kerbs, railings and lamps come together. |
| [Tunnels and rails](tunnels-and-rails.md) | Drivable tunnels, rail lines, trains. |
| [Buildings and facades](rendering-buildings.md) | Facades, shopfronts, doorsteps, the skyline. |
| [Ground, landuse and water](rendering-ground-and-water.md) | Ground patterns, grass, water and swimming. |
| [Light, sky and image](rendering-light-and-image.md) | Quality tiers, shadows, time of day, post effects. |
| [Street furniture](street-furniture.md) | Lamps, benches, signs, shelters and night visibility. |
| [Loading, streaming and speed](loading-and-speed.md) | First load, streaming at speed, what each pass gained. |
| [Performance measurement](performance-measurement.md) | The harnesses and the capture bridge. |
| [Verification history](verification.md) | Test counts up to 2026-10-25; later ones are in the logs. |
