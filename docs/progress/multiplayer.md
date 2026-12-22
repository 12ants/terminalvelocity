# Multiplayer

Part of the [progress folder](README.md). 

- Rooms of players who see each other: a `?room=` link or the game menu's Multiplayer
  section joins one, the address bar keeps it as the invite link, and the HUD says who
  joins and leaves. Peers are drawn as the boxman on foot and a tinted box of the
  vehicle's size otherwise, with a name tag, interpolated 300 ms behind. Transport is
  Apinator (a presence channel per room, `client-state` client events); joins are signed
  by `api/realtime/auth.ts`, which needs `APINATOR_APP_ID` and `APINATOR_SECRET` set. A
  first slice on a self-hosted Node relay was replaced by this the same day. See
  [`multiplayer.md`](../multiplayer.md) and
  [`logs/2026-12-05-multiplayer-rooms.md`](../logs/2026-12-05-multiplayer-rooms.md).
- Road trip (2026-12-05, updated 2026-12-06): the title screen's MULTIPLAYER hosts or
  joins a room and starts on foot at the start without spawning a sedan; chat in the game
  menu with incoming lines as HUD
  notices; GO TO a player; players as named markers on the teleport map; sedans,
  helicopters, airplanes and winnebagos drawn as their real models; a peer's ride changes
  when its position arrives. See
  [`logs/2026-12-05-road-trip.md`](../logs/2026-12-05-road-trip.md).
- Shared vehicles (2026-12-05): up to a vehicle's capacity (sedan 4, scattered cars by
  length) ride as one driver and passengers; peers are solid to each other's cars and
  walkers; the existing weapons hurt other players (applied by the victim's page); a peer's
  vehicle stays in the world when they get out, and its hull is no longer drawn. See
  [`logs/2026-12-05-shared-vehicles.md`](../logs/2026-12-05-shared-vehicles.md).
- Crashes and run-overs (2026-12-05): hard impacts cost a vehicle health by the closing
  speed shared by mass, and hurt the people in it; a vehicle that meets a walker hurts them
  on the walker's own page; shots at a peer's car hurt that car; a wreck hurts and ejects
  its driver and passengers. Boarding a peer's free seat has its own prompt and touch
  button. The garage now spawns all 15 library models (buses and motorhomes, which now
  drive) and the horse. See
  [`logs/2026-12-05-crashes-and-garage.md`](../logs/2026-12-05-crashes-and-garage.md).
