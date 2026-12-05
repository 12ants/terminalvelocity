# Multiplayer

What the multiplayer slice ([`../multiplayer.md`](../multiplayer.md), 2026-12-05) left out.
Ordered roughly by what a room of friends would ask for first.

- **Set the secret in Vercel.** `APINATOR_APP_ID` and `APINATOR_SECRET` (and
  `APINATOR_KEY`, `APINATOR_CLUSTER`) in the project's environment variables, then
  redeploy; until then the deployed game cannot join a room. The join, state exchange and
  leave were run against the real service locally on 2026-12-05.
- **Check Apinator's client-event rate limit and the plan's limits.** Sending is 8 a
  second on the assumption of the usual 10; if the service allows more, raising it and
  shortening the interpolation delay (`INTERPOLATION_DELAY_MS`) tightens movement.
- **An end-to-end spec.** The first slice's two-browser spec ran against its own relay and
  went with it. A new one needs the secret in CI, or a fake service.
- **Vehicle models for remote players.** A peer in a car, bus or helicopter is a tinted
  box of its size. The real models need their loaders split from the local player's
  physics bodies.
- **Character choice and pose.** A remote walker is always the default boxman, with idle,
  run and sprint picked from its speed: not the character the player chose, and no jump,
  climb, swim, ball or blob form.
- **Mode switches lead the position.** A peer's mode is applied as it arrives, while its
  position is drawn 300 ms late, so a box can appear a moment before they reach the car.
  Carry the mode in each snapshot.
- **Collisions between players.** Remote bodies are not in the physics world.
- **Chat**, and a way to find a friend: a marker on the map, or teleport to them.
- **Shared world state.** Time of day, traffic, enemies, places and quests are each
  player's own. Any of these needs an authority rule first.
