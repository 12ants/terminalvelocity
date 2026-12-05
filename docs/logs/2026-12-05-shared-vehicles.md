# Shared vehicles, player collisions and friendly fire

Date: 2026-12-05
Branch: `ccr-ea5d1029-dxo953` (PR #6 merged the wire and the drawing; the runtime wiring is the follow-up)
Worktree: none (in place)

## Scope

1. Four people in one vehicle, one driving: capacity to match the vehicle, scattered cars too.
2. Players collide with each other (each page owns its own car; peers are obstacles).
3. Friendly fire with the existing weapons.
4. The car's hitbox must not be visible.

## The hitbox

Two bugs under one report. The GLB's collision hull node was hidden only on the local
vehicle, because `readGtaVehicleMetadata` is what hides it and the peer copy never called
it. And a peer's vehicle was a child of its avatar, so it vanished when the peer got out;
it now has its own slot, state field (`c`) and snapshot buffer.

## Seats

No seat messages. A passenger's claim is a field of its own state; the seat rule
(`standingClaims`) is a pure function of the claims every page sees, so pages agree
without a round trip. A passenger is placed at the seat's position on the vehicle **as
drawn** (300 ms in the past), the same function for local and remote, rather than on the
passenger's own report, or it would slide against the car.

## Physics

No shared simulation. Each page puts a carried body at each peer's drawn pose, as trains
are, in `CATEGORY_TRAINS` because the walker already resolves against it. Raised 0.3 m so
the box does not rest on the ground; updated once per frame, since the avatars move once
per frame. Only a walker has a `peerId`.

## Friendly fire

The shooter's page casts the weapon's own rays; a body with a `peerId` is a target
(`hitBody` checks it **before** the carried-body early-out, or every shot at a peer was
swallowed as a wall). Damage is summed per target per shot and sent once. The victim's page
validates (addressed to it, new sequence, cap, per-sender budget) and queues it for the next
combat tick, because health regenerates on the simulation's clock.

## Trade-offs and things left undone

See `docs/todo/multiplayer.md`: no boarding prompt, no firing from a seat, the scattered
car a peer drives is still parked on other pages, and nothing was run against a real room.

## Verification

```
pnpm check      # lint, typecheck clean; 304 files, 3574 tests passed, 3 skipped
pnpm test:lean  # 10 @lean specs passed (7.7m), with TERMINALVELOCITY_E2E_CHROMIUM=/opt/pw-browsers/chromium
```

No spec touches the runtime's seat code, and nothing ran against a real Apinator room (no
secret in the container). Boarding, seat carry and hit delivery are covered by their pure
parts (`seatStatus`, `standingClaims`, `receiveHit`, `peerBodies`, combat) only.
