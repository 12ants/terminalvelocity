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
  walking-pace car, bus, train and horse are still tinted boxes, so a rider looks like a box
  too: the horse's gait and the rider's pose would both follow from its speed.
- **Character choice and pose.** A remote walker is always the default boxman, with idle,
  run and sprint picked from its speed: not the character the player chose, and no jump,
  climb, swim, ball or blob form.
- **Passenger polish.** A passenger cannot fire from the seat. Doors do not open and the
  seated body does not lean with the vehicle's tilt. Only a driven vehicle can be boarded: a
  peer's parked one cannot be taken, by seat or by wheel.
- **A wreck vanishes for the others.** A wrecked vehicle is no longer sent as `c`, so other
  pages stop drawing it; a burnt-out look for peers needs a flag in the state.
- **Damage gaps.** The game's own Car takes no crash damage (it is not a gta vehicle). The
  ambient parked cars cannot be shot from this page, though crashes and peers' shots do
  wear them. A landing on a static deck or roof counts as an impact, where terrain does not.
- **Mixed builds in a room.** The library models are centred on their footprint since
  2026-12-05; a page from before draws a peer's motorhome 2.7 m off where it is.
- **A driven scattered car is two cars on other pages.** The traffic is seeded per page, so
  the car a peer drives still stands parked on yours beside the drawn one.
- **No real-room test of any of the vehicle work.** The Apinator secret is not in the
  container; the state, hit, seat, crash and run-over code is unit-tested against a fake
  service and a bare physics world only.
- **A hit that lands while its victim is not looking.** Hits ride the shooter's next state
  frame; a dropped frame drops them.
- **Chat and finding friends.** Done in the menu and the map's markers. Open: a chat box
  that is usable while driving (it lives in the game menu), friend
  markers that move while the map is open, and a marker on the minimap or compass.
- **Shared world state.** Time of day, traffic, enemies, places and quests are each
  player's own. Any of these needs an authority rule first.
