# Traffic lights: better heads, walk signals at junctions, island masts, and the light they cast

Date: 2026-12-18
Branch: `claude/nifty-dirac-65fsem` (open)
Worktree: none (in place)

## Scope

"Improve the traffic lights", narrowed by asking first, then two follow-ups during the
work:

1. **Better-looking heads**, including a second head facing the far side.
2. **Pedestrian heads at junctions**, not only at mid-block crossings.
3. **Keep it performant.**
4. "Improve the lights they cast": a shaped throw, more heads casting, a soft colour
   change, and light on the head itself (all four chosen).
5. "In between two zebra crossings there should be a traffic light": the refuge island
   between a crossing's two halves (chosen over a junction corner or a mid-block pair).

## The heads (`trafficLights.ts`)

Housing, backplate, a light border, a dark skin behind the border, a hood per lens and
two brackets to the pole are **one merged, vertex-coloured geometry** (`buildSignalHeadGeometry`),
so the whole head is still one instance in the one `housings` mesh. The draw-call count
of a batch is unchanged (vehicle 9, walk signals 6, the latter up by its new pools). The
border is behind the plate and a little larger, so from the front it shows only as a rim.
The dark skin behind it is there because without it the back of every head read as a
light board. The housing is now centred on the middle lens (it used to sit 9 cm low) and
hangs 0.2 m in front of the pole instead of having the pole through its middle.

Lenses are 14-segment discs, not 8x6 spheres. Triangles per signal: a mid-block head 252
→ 162; a junction signal with its far-side head 324; a walk signal 172 → 108.

**Far-side head.** A junction mast stands beyond the junction from the traffic going the
other way along the same street, which is in the same phase, so a head on its back is
that traffic's far-side signal. Every mesh in a batch must hold the same number of
instances per signal for `registerWorldProps.ts` to give a knocked-over signal all its
parts. So every signal gets two head slots, and a mid-block crossing's second slot is
collapsed to zero scale at its mast. Its glow stays off as well: the halo shader sizes
from the instance position alone, so a lit hidden slot would draw a glow at the mast.
Instance indices of lenses, halos, pools and housings are now `2 * signal + face`; the
tests that read them are updated.

**Walk figures.** The walk lenses carry a standing (red) and walking (green) figure, a
32 px brightness mask rasterised from strokes in code (`pedestrianFigure`). It is a
`DataTexture` rather than a canvas, because tests and workers have no canvas, and it is
shared by every batch for the page's lifetime.

## Walk signals at junctions

`findSignalJunctionsJob` is the junction search returning the junctions as well as the
heads (`findTrafficSignalsJob` wraps it, so the bus and the world still share one search).
`junctionPedestrianSignalsJob` puts a head at each end of the crossing over each arm,
just outside the other street's edge (measured square to it for an off-square junction),
facing the far kerb. A crossing whose two ends cannot both stand clear of the roads, the
vehicle masts (1.4 m) and `canPlace` gets no heads: one head looks across at nothing.
Timing: `junctionGroup` is the phase of the traffic running alongside, and walk is green
for the first `JUNCTION_WALK_SECONDS` (8) of that 12 s green. So it is never green while
the crossed traffic shows anything but red (tested over two cycles, both groups).

## Refuge-island masts

`CrossingSignalSite.island` carries the island (threeWorld fills it from
`RoadCrossing.island`). A signalled crossing with one gets a mast on the island's
centreline at `ISLAND_LAMP_OFFSET` from its middle, the end its lamp does not take, with
`island: true`. That gives it the far-side head, so it faces both directions of traffic.
It skips the road test every other pole must pass, since it stands in the carriageway by
design. A bus 1.9 m off the centreline clears the head by more than half a metre.

## The light they cast

- **Throw.** A vehicle head's pool is a 5.4 x 10 m quad from 0.4 m in front of the mast,
  shaped in the pool shader (`uThrow`): narrow under the head, widening and fading down
  the lane. Walk signals use the old round shape (`uThrow` 0), small (1.6 m) and dim.
  The far-side head throws at half strength into the junction.
- **Fade.** `signalAspectTiming` / `pedestrianAspectTiming` give the aspect, the one
  before it and its age. The lens snaps (an LED head does), while the cast light and the
  head glow cross from the old colour over `SIGNAL_LIGHT_FADE_SECONDS` (0.35). It is still
  a pure function of the clock. A head first painted mid-aspect (a rebuild) shows the
  settled colour, not a fade it never made. Only heads mid-fade are rewritten each frame.
- **Head glow.** An `onBeforeCompile` patch to the head's standard material adds
  emissive round the lit lens, from a per-head `aHeadGlow` (colour, and lens height).
  It is limited to the housing's face (front-facing fragments in its plane) and the
  inside of the hood (back faces in front of it); a first version lit the sides and the
  hood's outside red. It is chained under the LOD fade, which wraps `onBeforeCompile`
  rather than replacing it.

## Real light and shadow, like the street lamps (follow-up)

"Have them cast light and shadow like the street lights." The lamps do it two ways, and
the signals now take part in both:

- **Real lights** (`lampLightRig.ts`). The four shadow-casting spot lights that move to
  the lamps and lit boards nearest the player now consider the vehicle heads too
  (`world.getTrafficSignals()`, the standing heads; a knocked-over one drops out as a
  lamp does). A head's light comes from just in front of its face, aimed at the middle
  of its throw. Its colour is `signalLightColor`, the same function the pool on the road
  uses, so the two never disagree mid-fade. It is written every frame rather than on
  assignment, so a red that turns green relights the waiting body without the shadow map
  being redrawn. 9 cd, 16 m: a first try at 4.5 lit the ground too faintly for the
  shadow in it to show.
- **Heads may take at most two of the four lights** (`MAX_SIGNAL_LIGHTS`, a per-group cap
  added to `selectLights`). A junction is four masts among its lamps; ranked by distance
  alone, all four lights went to signals and the lamps round a junction stopped shading
  anything. A group past its cap does not set the hand-over fade, since it would never
  have had the light.
- **Shadow decals** (`lightShadows.ts`, the tier without shadow maps):
  `trafficSignalShadowSources` adds each head over its throw, at 0.45 of a lamp's
  strength (`LightShadowSource.strength`).

Walk signals are not given real lights: their light is a small kerb pool, and every
light they took would be one a lamp did not have.

## Trade-offs and things left undone

- No junction crossing is painted between the new walk signals (the zebra planner works
  from mapped footways). This is written into `docs/todo/streets-and-night.md`.
- The far-side slot of a crossing head still costs its vertices (zero-scale) and its
  instance; a per-kind batch would save it at the price of two layouts.
- The throws still lie flat at the mast's ground height (the existing open item, updated).
- Checked visually in a throwaway page rendering one junction and one island crossing
  with the real batch code (not committed), by day and at night.

## Verification

```
pnpm check      # lint 0 errors (224 warnings, all pre-existing); typecheck clean;
                # Vitest 343 files, 4047 passed, 3 skipped
@lean slice     # 11 passed (6.7m), browser pointed at /opt/pw-browsers/chromium
# after the real-light follow-up:
pnpm check      # lint 0 errors (224 pre-existing warnings); Vitest 343 files, 4050 passed, 3 skipped
@lean slice     # 11 passed (8.4m)
```

## Follow-ups

- Paint a crossing between each junction's walk signals.
- Walk heads on the refuge islands, for walkers waiting halfway.
- The real signal lights recolour the facades and the road they reach as well as the
  bodies, which is what a real light does; it was not tuned against the cinematic tier's
  baked lamp map, which does not know the signals.
