# Multiplayer

Players in the same room see each other: on foot as the boxman, in anything else as a
box the size of what they ride, each with their name over them. Nothing else is shared.
There are no collisions between players, no shared vehicles, traffic, enemies or quests,
and no chat. What is left open is in [`todo/multiplayer.md`](todo/multiplayer.md).

The transport is [Apinator](https://apinator.io), a hosted WebSocket service, so there is
no game server to run. (The first slice had its own Node relay; it was dropped for this.)

## Pieces

| Where | What |
| --- | --- |
| `src/game/multiplayer/multiplayerClient.ts` | One room: joins the presence channel `presence-tv-<room>`, sends the player's state as `client-state` client events, keeps a `SnapshotBuffer` per peer. Presence gives who is there and their names. |
| `api/realtime/auth.ts` | The Vercel function that signs a join. Presence channels need the app secret, which cannot be in the page. `pnpm dev` mounts the same handler (`vite.config.ts`). |
| `src/game/multiplayer/protocol.ts` | The channel name, the event name, the state, and its checks. |
| `src/game/multiplayer/snapshotBuffer.ts` | Draws each peer 300 ms in the past, between the two states either side, as a pure function of the clock. |
| `src/game/multiplayer/remoteAvatars.ts`, `RemotePlayersLayer.tsx` | The peers in the scene: one frame callback beside `WorldScene`, not inside it. |
| `src/game/multiplayer/multiplayerConfig.ts` | The Apinator app key and cluster, the `?room=` link, room codes and the saved name. |
| `src/ui/components/MultiplayerPanel.tsx` | The game menu's Multiplayer section. |

The runtime's side is `TerminalVelocityRuntime.setMultiplayer(session | null)` and the
`onMultiplayer` callback; App drives it from the room in the URL and the menu.

Positions go over the wire as lng/lat, never local metres: every page measures from its
own `WORLD_ORIGIN`, and two players in one room can have booted onto different ones.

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
