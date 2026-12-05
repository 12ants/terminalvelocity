# Multiplayer

Players in the same room see each other: on foot as the boxman, in a sedan, helicopter,
airplane or winnebago as that model, in anything else as a box the size of what they ride,
each with their name over them. They can chat, find each other on the teleport map and
go to one another. Nothing else is shared: no collisions between players, no shared
vehicles, traffic, enemies or quests. What is left open is in [`todo/multiplayer.md`](todo/multiplayer.md).

The transport is [Apinator](https://apinator.io), a hosted WebSocket service, so there is
no game server to run. (The first slice had its own Node relay; it was dropped for this.)

## The road trip

The title screen's MULTIPLAYER (`StartScreen.tsx`) asks for a name and a room code. JOIN
ROAD TRIP joins that room; HOST A NEW ROAD TRIP makes a code. Either then starts as MAP's
DRIVE does (`App.startRoadTrip` over `startAt(null, 'drive')`): a sedan at the start, no
intro. Everyone starts at the same spot, each in their own car, and drives wherever. An
invite link (`?room=`) opens the title on this screen with the code filled in. The host's
HUD says the code; the game menu's Multiplayer section copies the link, chats, and has GO
TO for each player. The teleport map shows the other players as named markers (placed when
it opens).

Chat is the `client-chat` event, one line (140 characters, control characters stripped on
both ends) a second, accepted only from players the presence channel lists.

## Pieces

| Where | What |
| --- | --- |
| `src/game/multiplayer/multiplayerClient.ts` | One room: joins the presence channel `presence-tv-<room>`, sends the player's state as `client-state` client events, keeps a `SnapshotBuffer` per peer. Presence gives who is there and their names. |
| `api/realtime/auth.ts` | The Vercel function that signs a join. Presence channels need the app secret, which cannot be in the page. `pnpm dev` mounts the same handler (`vite.config.ts`). |
| `src/game/multiplayer/protocol.ts` | The channel name, the event name, the state, and its checks. |
| `src/game/multiplayer/snapshotBuffer.ts` | Draws each peer 300 ms in the past, between the two states either side, as a pure function of the clock. Each snapshot carries the mode and vehicle kind, a step rather than a blend. |
| `src/game/multiplayer/remoteAvatars.ts`, `RemotePlayersLayer.tsx` | The peers in the scene: one frame callback beside `WorldScene`, not inside it. |
| `src/game/multiplayer/multiplayerConfig.ts` | The Apinator app key and cluster, the `?room=` link, room codes and the saved name. |
| `src/ui/components/MultiplayerPanel.tsx` | The game menu's Multiplayer section. |

The runtime's side is `TerminalVelocityRuntime.setMultiplayer(session | null)` and the
`onMultiplayer` callback; App drives it from the room in the URL and the menu.

Positions go over the wire as lng/lat, never local metres: every page measures from its
own `WORLD_ORIGIN`, and two players in one room can have booted onto different ones.

## Sharing a vehicle, bumping into each other, shooting each other

Everything below rides the one `client-state` frame, so the 8-a-second budget does not grow.

- **Seats.** One player drives; the others sit in seats numbered from 1, a pair to a row behind
  the driver (`vehicleSeats.ts`). Capacity follows the vehicle: sedan 4, winnebago 6,
  helicopter 4, airplane 2, and the scattered cars by length (under 5 m 4, under 9 m 6,
  longer 10). A passenger walks up to a driven vehicle and presses E; the claim is `s: {o, i}`
  (driver's id, seat) on its own state. Nobody decides a contested seat: every page applies
  the same rule to the same claims, lowest id wins, and the loser steps out.
  A passenger is seated at the seat's world position of the vehicle **as drawn**
  (`seatWorldPosition`), the same call on every page, and gets out when the driver does.
- **The vehicle outlives the driver.** `c` is the vehicle last driven, standing where it was
  left, so a peer who gets out leaves the car in the world for everyone.
- **Tilt and model.** `p`/`l` are pitch and roll, `v` the scattered car's model (index into
  `TRAFFIC_MODELS`). The physics hull of a model is hidden when it is drawn for a peer.
- **Collisions.** Each page owns its own car and body. It gives the peers it draws a carried
  physics body (`peerBodies.ts`, as `trainBodies.ts` does for trains): its car, its walker
  and its props meet them as they meet a wall of their weight. A page only ever feels what
  it can see.
- **Friendly fire.** The shooter's page finds a peer with the same ray the weapons use and
  sends the damage in `x: [{t, a, w, n}]` on its next state; a shotgun blast is one hit.
  The **victim's** page applies it (`combat.receive`), after checking it is addressed to
  it, has a new sequence number, is at most 90 and within a per-sender budget of 150 HP a
  second. Only a walker can be hit: a vehicle is an obstacle, so a driver is never hurt by
  someone it has no way to shoot back at.

## Setting it up

The app key (`app_8ab6…`, cluster `eu`) is public and is the default in
`multiplayerConfig.ts`; `VITE_APINATOR_APP_KEY` and `VITE_APINATOR_CLUSTER` override it.
Joining needs the app's **secret** on the server, which the repository does not have:

1. In the Apinator console, copy the app's ID and secret.
2. Vercel project, Settings, Environment Variables: `APINATOR_APP_ID` and `APINATOR_SECRET`
   (and `APINATOR_KEY` / `APINATOR_CLUSTER` if not the defaults). Redeploy.
3. Locally, put the same two in `.env.local`, which `pnpm dev` reads for the auth endpoint.

Until they are set, `/api/realtime/auth` answers 503 and the Multiplayer menu says it could
not reach the sign-in for rooms. Then open `/?room=anything` in two tabs.

## Limits

A room is a presence channel, so Apinator's channel and member limits apply (check the
plan). Client events are sent at 8 per second, one per 125 ms, because the service's
client-event rate limit is not documented and ten a second per connection is the usual
ceiling; a standing player resends once a second. Room codes are 1 to 32 of `a-z`, `0-9`
and `-`; names are cut to 20 characters. Anyone with a room's code can join it: there are
no accounts, the id in the sign-in is a label rather than a credential, and a room is only
as private as its code.
