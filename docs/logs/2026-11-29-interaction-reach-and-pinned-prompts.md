# Longer reach for E, and floating prompts kept on screen

Date: 2026-11-29
Branch: `ccr-692cddf2-9lk41z` (open)
Worktree: none (in place)

## Scope

1. "Expand the areas that objects are interactible at."
2. "When an interaction prompt appears, make sure it is always visible on screen so it
   stops going off screen when it's relevant (no prompt)."

Asked to carry on without questions, so these were my calls: every press-E interaction
got a longer reach, by about half again where nothing nearby limits it and by less in the
bus and the camper, where the layout does. The automatic pickups (stamina crystals, the
phone) are not interactions with a prompt and were left alone. The camper's interior
doors open by themselves as the walker nears them and were left alone too.

## 1. The reaches

| E does | Where | Before | After |
| --- | --- | --- | --- |
| ENTER CAR | `CAR_ENTER_RADIUS` (nackaRuntime) | 4.5 m | 6 m |
| ENTER a spawned vehicle | `DRIVER_ENTRANCE_REACH` (gtaVehicleInteraction) | 2.4 m | 3.5 m |
| ENTER the camper | `CABIN_DOOR_REACH` (winnebagoCabin) | 1.8 m | 2.6 m |
| DRIVE / STEP OUT in the camper | `CABIN_ACTION_REACH` | 0.42 m | 0.6 m |
| MOUNT HORSE | `HORSE.mountRangeMeters` | 2.5 m | 4 m |
| BOARD TRAIN | `BOARD_REACH` (trainRide) | 2.5 m | 4 m |
| LISTEN at the fire | `LISTEN_RADIUS` (bonfireCamp) | 6 m | 9 m |
| Shop door | placeLayout spot | 1.7 m | 2.4 m |
| Lights, tills, shelves, fridge, kitchen | placeLayout spots | 1.1-1.4 m | 1.6-2 m |
| Fuel pump | placeLayout spot | 1.3 m | 2 m |
| GET OFF at the bus door | `BUS_DOOR_REACH` (busExit) | 0.6 m | 1 m |
| TALK TO DRIVER | `DRIVER_TALK_RADIUS` (busDriver) | 1.5 m | 1.8 m |

What each needed beyond the number:

- **Spawned vehicles.** Getting in starts with an `aligning` phase that carries the walker
  from where they stand to the door in a fixed 0.18 s. From 2.4 m that was already a jump;
  from 3.5 m it would be a teleport. It now takes the longer of 0.18 s and the distance at
  run pace (`MOVEMENT.personRunSpeed`), so short reaches feel as before.
- **The camper's cabin.** The seat and the inside of the door are 0.9 m apart, and
  `cabinAction` took the seat first, so the reach was kept under half that to stop the two
  overlapping. It is now the nearer of the two within 0.6 m, which covers nearly all the
  floor behind the front seats (the test samples it: over 90%), and a step down the
  corridor, no further. The outside door stops at 2.6 m because the scripted walk to it is
  a straight line, which from further round the front would cut through the cab's corner.
- **Shop spots and walls.** A spot is a distance test, so a longer reach carries through a
  wall: the light switch by the shopfront was already nearly in reach from the pavement
  outside (1.1 m against about 1.15 m), and at 1.6 m it was. `spotAt` now offers a floor
  spot other than the door only to a walker within the walls (`insidePlace`), asked once
  per place. A test stands outside the shopfront within the switch's reach and is not
  offered it, and fails without the guard.
- **The bus.** The door's reach is measured along the saloon; at 1 m it still stops 0.3 m
  short of where a ride starts the rider (z = 0) and well short of the opening's window seat.
  The band of aisle that offers TALK starts at the cab's back wall, 1.05 m from the driver
  (as close as the colliders let a rider get), so at 1.5 m it was under half a metre deep;
  at 1.8 m it is three quarters. 2 m came within 0.2 m of the front row of seats, and a
  rider walking up the middle of the aisle would have been offered TALK before z = 2.5,
  where `driver-dialogue.spec.ts` expects it.

## 2. Floating prompts held at the edge of the screen

ENTER, MOUNT, GET OFF and TALK are buttons the runtime floats over their object, and a
press one of them offers is not drawn a second time at the foot of the screen
(`hintPrompt.ts`). The runtime hid the button whenever its anchor left the view, so with
the car just behind the camera, in reach and enterable with E, there was no prompt at all.
That is the "no prompt" in the request.

`game/floatingButtonPlacement.ts` places the button from the anchor in clip space, before
the perspective divide:

- On screen, it stands on its anchor, pulled in whole as before.
- Off screen, it is walked along the line from the middle of the screen out to the anchor
  and stopped where that line crosses the screen's edge, then pulled in whole. Cutting at
  the screen's edge rather than at the box the button is clamped into means an object
  leaving the view slides the button along the edge from where it was, with no jump.
- Behind the camera, w is negative and dividing by it would mirror the point through the
  middle of the screen. The undivided clip x and y still point the way the object is, so
  they are used directly: a car behind and to the right is held at the right edge, where
  turning right brings it in. Straight behind, it goes to the foot of the screen.

The button says which edge in `data-edge`, and the CSS turns its arrow (the ▸ before the
word) to point that way: ◂, ▴ or ▾. The attribute is written only when it changes, and
cleared when the button hides. GET UP keeps its own fallback, low in the middle of the
frame: it is on the rider, and there is nothing to turn towards.

With the chase boom a few metres behind the walker, a car only goes behind the camera in
about the last metre of its 6 m reach; walking away from it, ENTER now follows to the edge
for that last metre instead of vanishing.

## Trade-offs and things left undone

- A button held at an edge can sit under other HUD at that edge (the minimap, the touch
  controls on a phone). Nothing moves out of its way.
- The reaches are per interaction, each with its reason beside it, rather than one global
  multiplier: several are bounded by geometry (the camper's spots, the bus aisle) that a
  multiplier would not know about.
- The stamina crystals' and the phone's pickup radii are unchanged.

## Verification

```
pnpm check     # lint clean, typecheck clean, 269 files, 3219 tests passed (3 skipped)
pnpm test:lean # the same, then 9 @lean specs passed (10.7 min), places.spec.ts's walk
               # through a filling station's door to its fridge and tunnels.spec.ts's
               # train boarding among them
pnpm exec playwright test e2e/vehicle-enter.spec.ts   # 1 passed (7.9 min)
```

`vehicle-enter.spec.ts` now also walks on past the spawned car until ENTER goes (out of
reach), backs into reach, and checks the button comes back held at an edge
(`data-edge`), whole on screen, and that clicking it still walks to the door and gets in.

A second run failed at that last step: still on foot after the spec's 60 s wait. Logged,
the game clock ran at about a twentieth of the wall clock under software WebGL (0.27 s of
game time a 5 s poll), and from the edge of the reach getting in took 4.1 s of game time,
the walk round to the door and then the clip: about 80 s. The 60 s had been sized for a
click beside the car. The wait is 240 s now, and the spec's budget 720 s.

## Follow-ups

- Judge the reaches in play, the bus driver's especially; each is one constant.
