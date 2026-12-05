# Multiplayer

Players in the same room see each other: on foot as the boxman, in anything else as a
box the size of what they ride, each with their name over them. Nothing else is shared.
There are no collisions between players, no shared vehicles, traffic, enemies or quests,
and no chat. What is left open is in [`todo/multiplayer.md`](todo/multiplayer.md).

## Pieces

| Where | What |
| --- | --- |
| `server/relay.mjs` | The relay: a `ws` WebSocket server. It keeps rooms apart, passes each player's latest state to the rest of the room, and turns away malformed or flooding clients. It simulates nothing. |
| `src/game/multiplayer/protocol.ts` | The wire format, client side, and its checks. The relay holds the other half: change both, and raise `PROTOCOL_VERSION`. |
| `src/game/multiplayer/multiplayerClient.ts` | One connection: hello, sending at 10 Hz (1 Hz while standing still), reconnecting with backoff, a `SnapshotBuffer` per peer. |
| `src/game/multiplayer/snapshotBuffer.ts` | Draws each peer 220 ms in the past, between the two states either side, as a pure function of the clock. |
| `src/game/multiplayer/remoteAvatars.ts`, `RemotePlayersLayer.tsx` | The peers in the scene: one frame callback beside `WorldScene`, not inside it. |
| `src/game/multiplayer/multiplayerConfig.ts` | The relay URL, the `?room=` link, room codes and the saved name. |
| `src/ui/components/MultiplayerPanel.tsx` | The game menu's Multiplayer section. |

The runtime's side is `TerminalVelocityRuntime.setMultiplayer(session | null)` and the
`onMultiplayer` callback; App drives it from the room in the URL and the menu.

Positions go over the wire as lng/lat, never local metres: every page measures from its
own `WORLD_ORIGIN`, and two players in one room can have booted onto different ones.

## Running it

```bash
pnpm mp:server   # the relay on ws://0.0.0.0:3001 (PORT to change it)
pnpm dev         # the game; open http://127.0.0.1:3000/?room=anything in two tabs
```

Without `VITE_MULTIPLAYER_URL`, a page looks for the relay on its own host at port 3001,
which is where `pnpm mp:server` is in development, and lets a phone on the LAN join a dev
server by its address.

## Deploying

Vercel serves the game as static files and cannot hold a WebSocket open, so the relay is
deployed on its own, anywhere that runs Node and keeps a process up (Fly.io, Railway,
Render, a VPS): `node server/relay.mjs` with `PORT` set, behind TLS, since an `https:`
page may only open a `wss:` socket. Then set `VITE_MULTIPLAYER_URL` (for example
`wss://relay.example.com`) in the Vercel project's environment variables and redeploy:
Vite bakes it into the build. Until then, the Multiplayer menu on the deployed site says it
lost the server and keeps retrying.

## Limits

The relay allows 32 players a room, 20 states a second a player and 1 KiB a message, and
drops a socket that misses a heartbeat (15 s) or never says hello (10 s). Room codes are
1 to 32 of `a-z`, `0-9` and `-`; names are cut to 20 characters. Anyone with a room's
code can join it: there are no accounts, and a room is only as private as its code.
