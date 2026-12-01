# WAKE UP start screen, a cleaner HUD with symbols, and walks that face where they go

Date: 2026-10-31
Branch: `claude/game-web-app-ux-b89hk6` (open)
Worktree: none (in place)

## Scope

1. The start screen shows two buttons: a dim, symbol-only fullscreen toggle in the top
   left, and WAKE UP, which starts the game. The camera move that follows should be
   very smooth.
2. Clean up, simplify and organise the HUD. Make sure every relevant button can be
   pressed, and add symbols.
3. The walk off the bus should face the way the boxman is going.
4. Path finding for the boxman when getting into a vehicle or off the bus.
5. The GET OFF button jumped about on the door while the bus moved. Fix that, make it the
   same colour as ENTER, and give it a symbol and its key (E).

## Start screen (1)

During the opening hold the screen now has two buttons and nothing else:

- `.opening-fullscreen`: a 44 px target around a 20 px fullscreen symbol at 42 % opacity,
  in the top-left corner inside the letterbox bar.
- `.opening-start`: WAKE UP with a sunrise symbol, centred just above the bottom bar. It
  fades in and then glows slowly in and out.

WAKE UP no longer asks for fullscreen. Fullscreen is the separate symbol, which is still a
user gesture, so the Fullscreen API accepts it. X still starts the game. The HUD button in
the corner comes back once the hold is released.

The hand-over (`cameraBlend.ts`) changed in three ways:

- **The curve.** A smoothstep became a smootherstep, so both speed and acceleration are
  zero at the ends. With smoothstep, the acceleration started at full on the first frame.
- **The start frame.** The pass-by is a camera planted in the street. Its start was held
  in the bus's frame, so on the first frame the camera jumped from standing still to the
  bus's speed. A planted shot's start is now held in the world (`worldFixed`, set from
  `cinematicShotRef.current.planted`), so the camera sets off from rest. Shots that
  travel with the bus keep the moving frame.
- **The length.** 1.6 s became 2.2 s, and the letterbox now opens over 1.4 s on a matching
  ease-in-out instead of 0.6 s `ease`.

## HUD (2)

- `Icon.tsx` holds one line-drawn symbol set on a 24 px grid, stroked in `currentColor`
  and always `aria-hidden`.
- The action bar (`HudActions.tsx`) is four groups of symbol buttons:
  - travel: map, bus, random place
  - vehicles
  - tools: inspector, phone
  - the game: dev tools, settings, fullscreen

  Each button shows a short word under its symbol, with its key in the corner. On phones
  only the symbols show.
- Removed duplicates:
  - The CAR button. It is the vehicle menu's first entry.
  - The DEV MODE button. It is now a switch in the settings panel.
  - The panel's random-place, car and inspector rows. The panel now holds settings only.
  - The panel's pipeline list. It only shows in dev mode.
- The key legend moved into `ControlLegend.tsx`. Keys that act on a single press (E, B, C,
  N, G, V, Z) are now buttons on the same paths as their keys, so they can be clicked.
  Held keys (WASD, SHIFT, SPACE, X) stay labels, since a click cannot hold a key down.
- Symbols elsewhere:
  - the HUD menu button (sliders, or a close mark while open)
  - the HUD menu's rows, which are renamed for what they hide (Speed & clock, Action bar,
    Places & speech, Controls)
  - the time bar's pause/play and sun/moon
  - the settings panel's section titles

Accessible names are unchanged wherever a spec or a screen reader used them.

## Walk off the bus (3, 4)

The old walk had four problems:

- It went from the rider to a point behind the door, then forward to the door, from
  whichever end of the bus they started. A rider just ahead of the door walked away from
  it first.
- It stopped dead at each waypoint.
- Every route took the same 2.2 s.
- It faced the windscreen throughout.

`alightPath.ts` now plans a route once, when the doors open: down the aisle to level with
the door, out through the doorway, then 1.2 m along the pavement toward the front. Corners
are rounded with quadratic curves of radius up to 0.55 m. One smootherstep runs over the
whole length, so the walk only starts and stops at the ends.

- **Duration.** It comes from the route's length at 2 m/s on average, between 1.2 and 4 s.
  `advanceBusLifecycle` takes it as `alightSeconds`.
- **Facing.** It follows the direction of travel, read across a 0.4 m span so the corners
  turn smoothly. Over the first 18 % of the walk it turns, the short way, from whatever
  facing the rider had.
- **Height.** The step down happens only through the door (`alightStepDown`). Lerping it
  over the whole walk had sunk the body into the floor along the aisle.
- **Animation.** The walk animation's speed follows the eased pace.

The pavement step is there for the camera. A walk that ended facing out of the door handed
a chase camera that sat inside the bus, looking out through the glass. Turned along the
pavement, it comes to rest outside, behind the player on the kerb (seen in a browser,
after 3 s of game time).

## Walk to a vehicle (4)

E on foot used to put the player in the seat from anywhere within reach, so on the far
side of a car the body simply vanished. `approachPath.ts` plans the shortest path to the
driver's door around the vehicle's footprint:

- **Method.** A visibility graph over the start, the door and the four corners of the
  footprint grown by the character's radius. Round one convex box, that is the true
  shortest path.
- **Steering.** The runtime walks it through the normal on-foot controller, by turning the
  body toward the next waypoint and holding W, so building collision still applies. It
  jogs while more than 3 m remain.
- **Ending.** It gets in at the door, or after 3.5 s if something it doesn't know about is
  in the way. Any steering of the player's own drops the walk.
- **No walk.** Curled into the ball, or swimming, the player gets straight in as before.
- **Where it stops.** For the snacka car the walk now ends 0.55 m off the side, by the
  front seat (`CAR_DOOR_STAND`), not at the 2.4 m set-down point.

## GET OFF button (5)

The jump was caused by stale matrices. Three only refreshes a camera's matrices in
`render()`, so each frame the buttons were projected through the previous frame's view,
and through its lens too, since the FOV is written later in the frame. With the camera a
metre from the door and the bus carrying it, that one-frame error was a large and uneven
step on screen.

Placement now runs after the lens is written, behind `state.camera.updateMatrixWorld()`.
In a browser, over a second of the bus driving, the button moved by at most 3 px.

Both floating buttons are also kept whole on screen. Their size is measured once per word,
not every frame. Before, a door at the edge of the view left half the button off it.

GET OFF now matches ENTER in its green, a door-out symbol (ENTER has door-in) and an E key
cap. E does what the button says while it is up (`busDoorInReachRef`, the same test the
button uses), and the hint reads `E · GET OFF`. The driver's prompt takes precedence, but
the two reaches are metres apart. The runtime writes only the `[data-floating-label]`
span, leaving the symbol and the key cap alone.

## Trade-offs and things left undone

- The walk to a vehicle knows only the vehicle's own box. Lamp posts and bollards are left
  to the give-up timer.
- The airplane's box is its fuselage, so the walk passes under the wing.
- The gta11 footprints are estimates.
- Mounting the horse is still instant.
- The hand-over from a shot outside the bus still passes straight through the bodywork on
  its way in.

All of these are in `docs/TODO.md`.

## Verification

```
pnpm lint       # clean
pnpm typecheck  # clean
pnpm test       # 175 files, 2182 tests passed
pnpm test:e2e   # 26 specs: 23 passed in the gate run; the 3 that failed there were
                # stale specs (below), fixed and then passed on their own (3 passed)
```
(NACKA_E2E_CHROMIUM=/opt/pw-browsers/chromium. This run covers both of the day's HUD and
boxman changes.)

Three browser specs still looked controls up the old way and failed until updated:

- `world-inspector.spec.ts` flipped the settings panel's inspector switch, which is gone.
  It uses the action bar's INSPECT now.
- `camera-modes.spec.ts` and `app-smoke.spec.ts` looked camera modes up by a name the
  legend's camera chip ("C CAMERA · CINEMATIC") now matches too. They are scoped to the
  panel's Camera mode group.

In a browser (software WebGL, `/?dev=1`), with screenshots:

- **Start screen.** The two buttons show; WAKE UP starts the game.
- **HUD.** It shows after Z.
- **GET OFF.** It showed at the door, and E pulled the bus in.
- **Walk off.** The facing went 0° → 180° (turning back toward the door) → about -96°
  (out through it) → 0° (along the pavement), and the camera settled outside.
- **Car.** Spawned from the vehicle menu, E walked to its door and got in.

## Follow-ups

- See `docs/TODO.md`: Interface (approach walk obstacles, footprints, horse) and Camera
  follow-ups (the hand-over's path through the bodywork).
