# Multiplayer rooms: players see each other through a WebSocket relay

Date: 2026-12-05
Branch: `ccr-ab486531-hesdii` (open)
Worktree: none (in place)

## Scope

"Implement multiplayer mode." Asked before building, the requester chose:

1. Transport: our own Node WebSocket relay in the repository, hosted apart from Vercel.
2. Scope: players see each other (avatar or vehicle, name tag, smoothed movement); no
   shared physics, vehicles or quests, no chat.
3. Finding each other: room codes, by `?room=` link or the game menu.

## The relay (`server/relay.mjs`)

A `ws` server, plain JavaScript so it runs with `node` and no build or type-stripping
(`engines.node` still allows Node 20). It relays and does nothing else: each client is
the authority on its own body, so there is nothing for a server to decide yet. What it
does do is keep one client from hurting the others: every state is rebuilt field by field
(nothing a client tacks on is passed on), numbers are range-checked, a client is cut off
at 20 states a second (twice the send rate), messages are capped at 1 KiB, rooms at 32,
and a heartbeat drops sockets whose network vanished without a close, which would
otherwise sit in a room as a frozen player. `relay.d.mts` types it for the tests.

## The wire format: lng/lat, not metres

Each page measures from its own `WORLD_ORIGIN`, and two players in one room can have
booted onto different ones (one resumed in Stockholm, one somewhere else that then
travelled). Local metres would put them in the wrong place silently. The client converts
on receipt with `lngLatToLocal(WORLD_ORIGIN, …)`, rounded on the way out to 1e-7 degrees
(about a centimetre).

## Drawing peers: interpolated, a pure function of the clock

States go out at 10 Hz (1 Hz while standing still). Drawing the latest one hops 100 ms
at a time and stutters back on a late packet, so `SnapshotBuffer` draws each peer 220 ms
in the past (two send intervals and a bit), between the samples either side, coasting at
most 250 ms past the newest before holding. A jump over 60 m is a cut, not a streak.
`sampleAt` is a pure function of the buffer and the time, like everything else that
animates. Receive times are the local clock; the sender's is never compared.

## Where it sits in the runtime

`RemotePlayersLayer` is its own component under the `<Canvas>`, beside `WorldScene`, with
one small frame callback, rather than more code in the 7,500-line frame loop. The loop
only publishes three more fields next to `control.position` (height, heading, vehicle
kind). Joining and leaving go through `setMultiplayer` like every other runtime setter,
and the layer reads the client through a ref each frame so a join never re-renders the
scene. The getters are held in refs because `TerminalVelocityScene` passes fresh
closures each render; keyed on them, the layer's effect took every peer out and put them
back whenever the scene re-rendered.

Peers are the boxman on foot (loaded per peer, with idle/run/sprint picked from speed;
a capsule until it loads) and a tinted box of the vehicle's size otherwise: the real
vehicle loaders come bundled with the local player's physics. They are not in the
physics world. The name tag ignores depth on purpose, so a friend can be found behind a
building, and is sized without attenuation: the first size (0.04 of view height) was a
few unreadable pixels under the retro look's 448 lines; 0.085 reads at any range.

## Trade-offs and things left undone

- The relay is not deployed. Vercel cannot hold a WebSocket open; `docs/multiplayer.md`
  says how to host it and set `VITE_MULTIPLAYER_URL`. Without the variable a page looks
  for a relay on its own host at :3001, so the deployed site shows the room as retrying.
- A peer's mode is applied on arrival while its position is 220 ms late.
- Not the chosen character, no jump/climb/swim poses, no collisions, chat or shared state.
  All in `todo/multiplayer.md`.
- `e2e/multiplayer.spec.ts` is not `@lean`: two world builds under swiftshader.

## Verification

```
pnpm check                                  # lint clean, typecheck clean, 300 files, 3530 tests (3 skipped)
playwright test e2e/multiplayer.spec.ts     # 1 passed (1.9 min)
pnpm test:lean                              # check (300 files, 3532 tests) then 10 @lean specs passed (8.6 min)
```

Looked at in the browser: two pages in one room, Bo's view shows Ada's boxman 7 m ahead
with her name tag (screenshots taken locally, not committed).

## Follow-ups

In [`todo/multiplayer.md`](../todo/multiplayer.md).

## Update: moved onto Apinator (same day)

Asked to use Apinator instead of hosting a relay. Its client SDK only lets clients
trigger events on private and presence channels, and those need a server-signed auth
call using the app's secret, so "just the app key" cannot carry player state. The result:

- A room is the presence channel `presence-tv-<room>`; presence replaces the relay's
  welcome/join/leave and carries names. State is the `client-state` event, with the
  sender's id in the payload because the SDK's handlers get only the data.
- `api/realtime/auth.ts` (Vercel function, mounted by `vite.config.ts` under `pnpm dev`)
  signs joins, only for `presence-tv-` rooms, with the id and name from the auth URL's
  query (the SDK posts only the socket and channel). The secret is never in the page.
- The Node relay, `ws`, the relay tests and the two-browser spec were deleted. Peer ids
  are now strings (presence user ids, random per page load).
- Send rate 10 Hz to 8 Hz and the interpolation delay 220 to 300 ms: the service's
  client-event limit is undocumented, so this stays under the usual 10 a second.

Verification: `pnpm typecheck` and `pnpm lint` clean; new unit tests for the client (against
a fake Apinator), the protocol, config and the auth handler. A probe connected to
Apinator's eu cluster with the public app key and subscribed to a public channel.

## Update: run against the real service

With the app's credentials passed as environment variables to `pnpm dev` (never written to
a file; `.gitignore` now covers `.env.local` for anyone who does), two SDK clients joined a
room through `api/realtime/auth.ts`: both saw each other as members, 12 state events sent
at 8 a second all arrived, and the leave was announced. Two browsers running the game did
the same: the menu read "Connected, 1 other player" and the peer stood at the right spot.

That found a bug the unit tests could not: the auth handler only accepted all-digit socket
ids (Pusher's format), but Apinator's look like `node-eu-apinator-dp-eu-1.1144505`, so
every join was refused with a 400. Fixed, with a test on a real id.
