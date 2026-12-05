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
- **Remaining vehicle models for remote players.** Sedans, helicopters, airplanes and
  winnebagos are drawn as their models (static: no spinning rotors, wheels, doors). The
  walking-pace car, bus, train and horse are still tinted boxes.
- **Character choice and pose.** A remote walker is always the default boxman, with idle,
  run and sprint picked from its speed: not the character the player chose, and no jump,
  climb, swim, ball or blob form.
- **Collisions between players.** Remote bodies are not in the physics world.
- **Chat and finding friends.** Done in the menu and the map's markers. Open: a chat box
  that is usable while driving (it lives in the game menu, with the game paused), friend
  markers that move while the map is open, and a marker on the minimap or compass.
- **A shared car.** Everyone starts together but rides their own car; seats in one
  vehicle need an authority rule for its physics.
- **Shared world state.** Time of day, traffic, enemies, places and quests are each
  player's own. Any of these needs an authority rule first.
