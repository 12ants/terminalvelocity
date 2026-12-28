# Multiplayer

Players in the same room see each other: on foot as the character each chose, in a car, helicopter,
airplane or winnebago as that model, in anything else as a box the size of what they ride,
each with their name over them. They can chat, find each other on the teleport map and
go to one another. Nothing else is shared: no collisions between players, no shared
vehicles, traffic, enemies or quests. What is left open is in [`todo/multiplayer.md`](todo/multiplayer.md).

The transport is [Apinator](https://apinator.io), a hosted WebSocket service, so there is
no game server to run. (The first slice had its own Node relay; it was dropped for this.)

## The road trip

The title screen's MULTIPLAYER (`StartScreen.tsx`) asks for a name and a room code. JOIN
ROAD TRIP joins that room; HOST A NEW ROAD TRIP makes a code. Either then starts as MAP's
WALK does (`App.startRoadTrip` over `startAt(null, 'foot')`): on foot at the start, no
intro and no car spawned. Everyone starts at the same spot and can grab a parked car or
spawn a vehicle from the garage. An invite link (`?room=`) opens the title on this screen
with the code filled in. The host's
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
  the driver (`vehicleSeats.ts`). Capacity follows the vehicle: winnebago 6,
  helicopter 4, airplane 2, and the scattered cars by length (under 5 m 4, under 9 m 6,
  longer 10). A passenger walks up to a driven vehicle and presses E; the claim is `s: {o, i}`
  (driver's id, seat) on its own state. Nobody decides a contested seat: every page applies
  the same rule to the same claims, lowest id wins, and the loser steps out.
  A passenger is seated at the seat's world position of the vehicle **as drawn**
  (`seatWorldPosition`), the same call on every page, and gets out when the driver does.
- **The vehicle outlives the driver.** `c` is the vehicle last driven, standing where it was
  left, so a peer who gets out leaves the car in the world for everyone.
- **Tilt and model.** `p`/`l` are pitch and roll, `v` the scattered car's model (`trafficVariantOf`:
  its place in `TRAFFIC_MODELS` plus 14, the older cars that stood before it). The physics hull of a model is hidden when it is drawn for a peer.
- **Boarding.** On foot within reach of a driven vehicle with a free seat, the prompt reads
  `E · RIDE WITH <NAME>` and the touch button `RIDE`; seated, `E · GET OUT` and `EXIT`.
- **Collisions.** Each page owns its own car and body. It gives the peers it draws a carried
  physics body (`peerBodies.ts`, as `trainBodies.ts` does for trains): its car and its props
  meet a peer's vehicle as they meet a wall of its weight, and its walker is blocked by a
  peer's walker or vehicle. A car passes through a peer's **walker**: it would otherwise stop
  dead against a body whose pose is overwritten each frame. A page only ever feels what it
  can see. A spawned library model is a box of its own length on other pages (a bus is 11 m).
- **Crash damage** (`combat/crashDamage.ts`). The physics reports every body-to-body contact
  closing at 3 m/s or more (`onImpact`; the ground is never one, so a landing is not a crash).
  The closing speed is shared between the two by mass, so a car hitting a wall takes all of
  it, two cars half each, a car hitting a bus almost all, and a lamp post that snaps off is
  as heavy as it is, not a wall. Past 6 m/s a vehicle loses 6 HP per m/s from the same pool
  gunfire wears down (`combat.damageVehicle`); past 12 m/s the people inside lose 3 HP per
  m/s. One crash counts once in 0.4 s. Only a page's own vehicles: a peer's car is charged
  on its own page, where the stand-in of this one met it.
- **Wrecks.** A vehicle wrecked with the player in it costs them 35 HP and puts them out
  beside it. Passengers are on their own pages, where the crash never happened, so the
  driver sends each a hit with weapon `crash` or `wreck`; their seat then ends with the drive.
- **Run over** (`combat/walkerStrikes.ts`). A vehicle that meets the walker at more than
  5 m/s along the contact normal (so a flank brushing past is nothing) takes 7 HP per m/s past
  that and throws them along its way; once a second per vehicle. Reckoned on the **walker's**
  page, from a peer's car's stand-in, a runaway car, the bus or a train.
- **Friendly fire.** The shooter's page finds a peer with the same ray the weapons use and
  sends the damage in `x: [{t, a, w, n}]` on its next state; a shotgun blast is one hit.
  The **victim's** page applies it (`combat.receive`), after checking it is addressed to
  it, has a new sequence number, is at most 90 and within a per-sender budget of 150 HP a
  second. A shot at a peer's **vehicle**, driven or parked, is addressed `t: "<id>:v"`, and
  its owner takes it off that vehicle's health; the people inside are not hurt by it until it
  wrecks. A suffix rather than a field of its own: a build from before it fails `t`'s id
  pattern and drops the hit, where a new field it ignored would have hurt the driver. At most
  four hits ride a frame (what a receiver reads); the rest go with the frames after.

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
