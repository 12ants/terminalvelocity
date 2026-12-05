# Multiplayer

What the first multiplayer slice ([`../multiplayer.md`](../multiplayer.md), 2026-12-05)
left out. Ordered roughly by what a room of friends would ask for first.

- **Host the relay.** Nothing is deployed: pick a host for `server/relay.mjs`, put it
  behind TLS, and set `VITE_MULTIPLAYER_URL` in the Vercel project. Until then the
  deployed game can join no room.
- **Vehicle models for remote players.** A peer in a car, bus or helicopter is a tinted
  box of its size. The real models need their loaders split from the local player's
  physics bodies.
- **Character choice and pose.** A remote walker is always the default boxman, with idle,
  run and sprint picked from its speed: not the character the player chose, and no jump,
  climb, swim, ball or blob form.
- **Mode switches lead the position.** A peer's mode is applied as it arrives, while its
  position is drawn 220 ms late, so a box can appear a moment before they reach the car.
  Carry the mode in each snapshot.
- **Collisions between players.** Remote bodies are not in the physics world.
- **Chat**, and a way to find a friend: a marker on the map, or teleport to them.
- **Shared world state.** Time of day, traffic, enemies, places and quests are each
  player's own. Any of these needs an authority rule first.
- **An end-to-end run of the relay in CI.** `e2e/multiplayer.spec.ts` starts the relay on
  port 3001 itself and is not in the `@lean` slice (two world builds).
