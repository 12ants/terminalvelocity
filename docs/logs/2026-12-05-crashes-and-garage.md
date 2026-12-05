# Crashes hurt, cars run people over, shots hurt cars, and every vehicle is in the garage

Date: 2026-12-05
Branch: `ccr-ea5d1029-dxo953` (merged to `main` in PR #7)
Worktree: none (in place)

## Scope

A follow-up to [`2026-12-05-shared-vehicles.md`](2026-12-05-shared-vehicles.md), asked as:

1. Players get a ride in a free seat of each other's vehicles.
2. Players, cars and the rest collide and damage each other.
3. Weapons damage players.
4. Every vehicle in the repository can be spawned and driven.

Choices asked for and answered: **all hard impacts** hurt (walls, parked cars, peers'
vehicles, a walker struck by a vehicle, the people in a wreck); **shots at a peer's vehicle**
damage that vehicle; the garage gets **all 15 library models and the horse**.

Items 1 and 3 were mostly done in PR #7 already. What was missing for 1 was a way to find
it: boarding was E with no prompt, so touch players could not board at all. For 3, a
peer's car could not be hurt.

## Impacts (physics/world.ts)

The physics gains `onImpact`. It fires for every body-to-body contact this step closing at
3 m/s or more, before the solver separates the pair. It runs on the manifold list before
the ground's manifolds join it, so a landing is never a crash. The suspension already
handles landings, and treating one as a crash would charge every kerb drop.

A velocity-delta detector was the alternative. It was turned down because it can't tell
what was hit: braking and boost would need their own allowances, and a teleport or origin
reload would need a reset. Contacts have none of those problems.

## Crash damage (combat/crashDamage.ts)

- **The impact is shared by inverse mass** (`impactShare`): a wall gives the car all of the
  closing speed, two cars half each, a car into a bus almost all, and a car into a walker a
  sliver.
- **A breakaway prop** is static until torn loose, but the runtime weighs it by its own
  `userData.mass`. A snapped lamp post is not a wall.
- **The vehicle** loses 6 HP per m/s past 6 m/s. A 20 m/s wall is 84, a sedan's 150 in
  two. This comes from the same pool gunfire wears (`combat.damageVehicle`, the same
  ledger), so a shot-up car goes sooner.
- **Occupants** lose 3 HP per m/s past 12 m/s. A 25 m/s wall is 39.
- **One crash counts once in 0.4 s.** A hit lasts several contact steps, and a car wedged on
  a wall must not be ground down.
- **Only this page's own vehicles.** A peer's car is reckoned on its own page, from the
  stand-in of this one.

A wreck with the player inside costs them 35 HP and puts them out at once (the forced
exit, retried until there is room).

Passengers are on their own pages, where the crash never happened. The driver sends each of
them a hit with weapon `crash` or `wreck`. With a 10-seat bus that is 18 hits in one tick,
and receivers read at most 4 a frame. So the client now sends 4 a frame and keeps the rest
for the following frames; it had been sending them all at once, so most were lost. The
pending cap rises from 8 to 24.

## Run over (combat/walkerStrikes.ts)

A peer's walker stand-in no longer collides with vehicles (`WALKER_MASK` in
`peerBodies.ts`). Hit as a body, it was 80 kg the solver could not move, because its pose is
overwritten every frame: the car stopped dead and took a wall's crash damage. Now the car
passes through. The **walker's** page reckons the strike, because that is where the walker
is a real body in the car's way.

How the check works:

- The probe is a box at the walker, from the knees up (standing on a moving roof is not
  being struck), and wider than the walker. The character controller has already pushed the
  walker out of the solid before this runs, so a strict test would only ever see them
  touching.
- Speed is measured along the **contact normal**, not from the vehicle's centre. Measured
  from the centre, a walker beside a train's nose is ten metres ahead of the centre and read
  as hit head-on. A unit test covers this case.
- Only known movers are scanned (spawned and ambient cars, peers' stand-ins, train cars, the
  bus), not every body in the world each step.
- Damage is 7 HP per m/s past 5 m/s. The walker is thrown along the vehicle's way, once a
  second per vehicle.

## Shots at a peer's vehicle

A peer's vehicle stand-in carries `userData.peerVehicle`. The combat system sums damage per
shot, as it does for walkers, and sends a hit addressed `t: "<id>:v"`. The owner applies it
to the vehicle it drives, or else the one it left parked.

The target is a suffix in `t` rather than a new field on purpose. A build from before this
reads only `t`, so with a new field it would have taken the hit as one on the driver. With
the suffix, `t` fails its id pattern and the hit is dropped. A test pins that down.

## Boarding prompt

On foot, within reach of a driven vehicle with a free seat, the hint reads `E · RIDE WITH
<NAME>` and the touch ENTER button reads RIDE, floating over the vehicle. Seated, they read
`E · GET OUT` and EXIT. The prompt makes the same choice as the E key: the nearest of a
peer's seat, a spawned vehicle and the car.

## The garage

- **Library models.** All 15 `TRAFFIC_MODELS` are in the spawn menu, two buses included,
  each named apart (`libraryModelNames`: "SL bus II") and with its seat count.
  `spawnVehicle('traffic', index)` builds a model the way an ambient car is built, but keeps
  it with the hand-spawned vehicles, so streaming never drops it. A long model is parked
  further ahead. Other pages size its stand-in by the model's length.
- **The horse.** It is recalled rather than duplicated, as the car is, and is loaded the
  first time it is summoned (`HORSE_ENABLED` is still off: the world does not open with one).

A test that drives every library model on real physics found that **none of the five
models 5 m or longer moved**. There were two causes:

- **The motorhomes are authored with the origin at the back bumper.** The body's centre of
  mass sat there and the vehicle tipped onto its tail. Fix: `prepareTrafficScene` centres
  the model over the origin.
- **The synthesized hubs were placed a height-scaled tyre radius up (up to 0.52 m), but the
  gear's tyre is 0.34 m.** On tall models the springs could not reach the road, and the
  hull (which reached to 5% of the height off the floor) sat on the ground. Fix: hubs are a
  fixed 0.34 m off the floor (`TRAFFIC_WHEEL_RADIUS`), and the gear is mounted as the
  Winnebago's is, so at rest each hub is where the model has it. The hull's floor is kept at
  least 0.18 m off the road.

This also changes the ambient parked cars. They now stand on their own floor rather than a
few centimetres into the road, and they are centred.

## Trade-offs and things left undone

- Nothing here has run in a real Apinator room: the secret is not in the container.
- The game's own Car takes no crash damage. Ambient parked cars can't be shot locally,
  though crashes and peers' shots wear them down.
- A landing on a static deck counts as an impact; terrain does not.
- A wrecked vehicle stops being sent, so it vanishes for peers.
- Pages from before the centring draw a peer's motorhome 2.7 m off.
- No firing from a seat.

All of these are in [`../todo/multiplayer.md`](../todo/multiplayer.md).

## Verification

```
pnpm check      # lint and types clean; 307 files, 3619 passed, 3 skipped
                # (at 707b820; the follow-up commit adds 2 tests, and its multiplayer,
                #  combat and vehicle files pass: 67 + 7 + 399)
pnpm test:lean  # 9 passed, 1 failed: app-smoke timed out waiting for the opening film
                # to lift (worldReady.ts:70); passed on its own rerun
e2e, one at a time (TERMINALVELOCITY_E2E_CHROMIUM=/opt/pw-browsers/chromium):
  app-smoke, gta-vehicle-interaction (4), vehicle-enter   # passed
  winnebago       # failed at winnebago.spec.ts:86 (the walk down the cabin corridor),
                  # twice; fails identically at 386455c, before this work
```

Not run: the rest of the full suite (most of an hour; not asked for).

`rtk` is not installed in this container, so commands ran bare.

## Follow-ups

- A burnt-out flag in the state, so a wreck stays drawn for peers.
- Firing from a passenger seat.
- A real-room session to tune the crash and strike thresholds against snapshot jitter.
