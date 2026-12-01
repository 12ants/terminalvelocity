# Backlog

Open work, split by topic on 2026-11-09 from what was `docs/TODO.md` (logs before that
date still name it). The files are listed roughly in the order their work is worth
doing; within each, items keep the order they had. Anything finished moves to
[`PROGRESS.md`](../PROGRESS.md) and gets a [`logs/`](../logs/) entry; a done item is
struck through where it stands until the file is next tidied.

> Carried over from the nacka repository when this repository was split from it as snacka
> (2026-10-28). Links to logs, specs, plans and guides not present here refer to nacka,
> where that history lives; onana's own logs start in [`logs/`](../logs/).

| File | What is in it |
| --- | --- |
| [Hosting](hosting.md) | Workers Builds, production deploys, the osmik.se domain. |
| [Performance](performance.md) | Frame time, build slices, draw calls, shadows, measurement gaps. |
| [Loading and streaming](loading-and-streaming.md) | First load, the tile and snapshot caches, Hills reloads. |
| [Known gaps](known-gaps.md) | Structural debts: the runtime file, the e2e sandbox, heuristics. |
| [Rendering](rendering.md) | Roads, junctions, water, signals and neon: what is drawn wrong or not at all. |
| [Streets and night](streets-and-night.md) | Pavements, lamps, relief and the night town. |
| [Door paths](door-paths.md) | Linking every door to the road network: pavements, paths, stairs. |
| [Real elevation](elevation.md) | The Mapterhorn ground and what still assumes a flat world. |
| [Tunnels and rails](tunnels-and-rails.md) | What the drivable road tunnels and the rail lines leave open. |
| [Facades](facades.md) | Facade layout, shopfronts and ornament. |
| [Procedural world](procedural-world.md) | Placement and generation follow-ups. |
| [Play](play.md) | Scripted content, interaction, audio and the ground physics stands on. |
| [Places](places.md) | The abandoned filling stations, shops and diners: saving, finds, what is not a place. |
| [Bus](bus.md) | The bus: its saloon, suspension, blinds and touch controls. |
| [Vehicles](vehicles.md) | The spawnable gta11 vehicles: seats, water, saving, pointer lock. |
| [Ball and stamina](player-forms.md) | The ball and blob forms, stamina, and colliding with the parked bus. |
| [Combat](combat.md) | Enemies and weapons: pathfinding, collision gaps, the weapon models, sound and saving. |
| [Inventory](inventory.md) | What is carried: the GPS, dropping into the world, loot tuning, the panel on touch. |
| [Camera](camera.md) | Camera rigs, the opening film and sightlines, with a few items filed beside them. |
| [Interface](interface.md) | Boarding the car, the boxman's clips, shadow redraws and the HUD notice. |
| [Testing](testing.md) | Test coverage and the e2e harness. |
| [Roadmap and proposals](roadmap.md) | The accepted game-systems roadmap and proposals awaiting review. |

Where an item belongs to two topics it lives in one and the other links to it. New work
goes in the file for its topic; a topic that does not fit any of these gets a file of
its own and a row here.
