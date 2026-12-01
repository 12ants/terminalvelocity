# Wider intro lens, a gentler hand-over, WAKE UP centred, portrait lens

Date: 2026-10-31
Branch: `claude/game-web-app-ux-b89hk6` (open)
Worktree: none (in place)

## Scope

1. Use a wider field of view in the intro scene.
2. Make the start of the hand-over out of the cinematic camera much smoother.
3. WAKE UP comes in after a few seconds, in the centre of the screen, with straight edges
   and a dim black background.
4. The chase camera adapts its field of view to the screen's orientation.

## Intro lens (1)

The director's lenses (flank 40, crane 50, pass-by 30) are long on purpose, for its use
behind the player's own cinematic mode. The opening film now has its own,
`OPENING_SHOT_FOV`: flank 62, crane 68, pass-by 52. The director's shot positions are
unchanged, so the bus is smaller in frame and the street round it shows. This also makes
WAKE UP's zoom out to the player's 95 a smaller change. Only the opening uses these; the
cinematic mode picked later keeps the long lenses.

## Hand-over (2)

The blend was 2.2 s on the quintic smootherstep. That is flat in speed and acceleration
at both ends, but its acceleration rises at full jerk from the first frame. The move goes
from out in the street into the cabin, so it covers a lot of ground in its middle, and
the first second read as a lurch.

- **Curve.** Now the degree-7 smoothstep, which is also flat in jerk. 5% in, it has moved
  1/35 as far as the quintic had.
- **Length.** Now 3.4 s. The rider can walk from the first frame, so the length costs no
  waiting.

## WAKE UP (3)

The button is in the middle of the screen, with square corners on `rgba(0,0,0,.45)`. It
fades in over 1.6 s after a 2.6 s delay. The fade animates `visibility` along with
opacity, so the button cannot be clicked while it is invisible. X still works from the
first frame. The breathing glow starts once the button is in.

## Lens and orientation (4)

three's `fov` is vertical, so a lens tuned in landscape kept its vertical angle when the
phone was turned upright. At 390×844, 95° vertical is 53° across: a slot onto the road.

- **The rule.** `fovForAspect` leaves landscape as dialled. Upright, it keeps
  `tan(v/2)·√aspect` constant (the angle across the screen's mean side), capped at 120°
  vertical. At 390×844 that is 116° up and 73° across.
- **Why not hold the angle across?** That would need 134° up, which is fisheye.
- **Continuity.** The rule is continuous at a square screen.
- **Where it applies.** The runtime reads the camera's aspect every frame, so turning the
  phone re-frames at once. It applies to every follow mode, to the speed dolly that keeps
  the subject's size under the FOV kick, and to the opening film's lens. The player's
  cinematic mode keeps its long lenses.

## Trade-offs and things left undone

- The opening's shots are framed at the old distances with wider lenses. If the bus
  should stay as large in frame, the director's radii want scaling for the opening too.
- The cap (120°) and the √aspect rule were judged by eye on one phone size.

## Verification

In a browser (software WebGL, 844×390 and then 390×844, touch):

- **Before the fade.** WAKE UP was attached but not visible.
- **After the fade.** It was centred and square.
- **The hand-over.** It went smoothly into the cabin.
- **Portrait.** Turning to portrait showed the cabin wide, aisle and both window rows.

Two changes to `e2e/opening-cinematic.spec.ts`:

- **The wait.** It now waits up to 30 s for WAKE UP to be visible; under software WebGL
  the fade's clock ran about 8 s.
- **The stray click.** Its "a stray click does not end the film" click went to the middle
  of the screen, which is now where WAKE UP is, so the gate run caught it starting the
  game. It clicks a quarter of the way down now.

```
pnpm lint       # clean
pnpm typecheck  # clean
pnpm test       # 177 files, 2206 tests passed
pnpm test:e2e   # 30 specs: 29 passed in the gate run; the click spec above failed
                # there, was fixed, and passed on its own (2 of 2 in its file)
```
