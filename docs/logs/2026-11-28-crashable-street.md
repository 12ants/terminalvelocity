# A street to crash through: denser lamps, refuge islands, props that break apart, bigger hitboxes, debris, and fewer, breakable bridge railings

Date: 2026-11-28
Branch: `ccr-3aada378-v5u0vw` (open, PR #37)
Worktree: none (in place)

## Scope

The user's words, in order:

1. "add more streetlights and add small plateaus for them to stand on at the halfway point
   across a big street crossing. make sure that they have a big collision box and can split
   into a few parts so that they are fun to crash into. also expand the collision boxes of
   more props and a subtle effect when crashing into them."
2. "make ad signs split into parts when collided with"
3. "also update the bridge railings with more variation and less prevalens, and make the[m]
   destructible"

The answers that set what was built:
- The effect is a debris puff.
- Everyone hits the bigger hitbox, the walker included.
- The plateaus go at zebra crossings.
- Lamps are denser on the streets that already have them.
- Railings drop on short bridges and ramps.
- Railing styles are a concrete parapet and a motorway guardrail only.
- A railing breaks at about 25 km/h.

The design is `docs/superpowers/specs/2026-11-28-crashable-street-design.md` and the plan
`docs/superpowers/plans/2026-11-28-crashable-street.md`.

## 1. Hitboxes wider than drawn, mass as drawn (`propProfiles.ts`, `propLayer.ts`, `physics/world.ts`)

`propHitColliders` widens each box sideways by `HITBOX_MARGIN[kind]` when the static body is
made:

| Kind | Margin | Result |
|---|---|---|
| street-light | 0.21 | a 0.18 m column becomes 0.6 m |
| traffic-signal | 0.18 | |
| mast | 0.2 | |
| tree | 0.18 | |
| mailbox, bins, no-sign | 0.12 | |
| bench | 0.06 | |
| shelter, fountain, railing | 0 | |

The mass still comes from the drawn colliders. Mass is volume times density, and taking it
from the hitbox would have made every prop heavier and harder to knock over for being easier
to hit. The body carries the drawn colliders in `userData.looseColliders`.
`breakAwayIfStruck` and `world.dislodge` swap them in before `setBodyDynamic`, so a loose
prop lies on its real shape. On its hitbox a fallen post floated a hand's breadth over the
road.

## 2. Props that break into pieces (`propRegistry.ts`, `propLayer.ts`)

A prop can carry `pieces`. Each piece spec names its meshes, and its slot where a mesh
holds two instances per item. It also gives an origin at the piece's centre of mass, since
the engine turns a body about its origin, its own colliders, `stays` and a kick.

Once the prop is struck or shot loose, the whole prop is dynamic for the rest of that step,
so it takes the blow. At the next `sync` the prop layer swaps it for one body per moving
piece:
- Each leaves moving as its point of the whole was (`v + w x r`), plus its kick along the
  whole's horizontal motion and a tumble over it.
- A piece that stays is drawn back where the prop stood.

Piece poses are remembered by `${prop}#${piece}` and restored after a rebuild. A broken prop
then gets no whole body.

The split also runs at the top of `setProps` and `update`. Without that, a lamp knocked
loose in the same frame a new street layer landed stood back up beside its own pieces (a
test pins it).

The pieces:
- **Lamp:** a new dark casing at the foot (`world:street-lights:bases`, 0.35 m), which stays
  and has no collider; the column above it; and the head (arm, luminaire, lens, halo),
  thrown on past the column.
- **Ad board:** both pillars, and the panel with both posters and its glow.
- **Railing section:** a parapet's two blocks, or a guardrail's post and beams.

## 3. Debris (`physics/world.ts`' `onPropStrike`, `game/crashDebris.ts`)

The world reports each contact between a standing prop (one with `userData.propKind`) and
a dynamic body closing at 3 m/s or more, broken loose or not. The runtime throws 4 to 10
small boxes back off the prop:
- More for a hard hit, and more again when the prop breaks.
- They are coloured by what the prop is made of.
- They come to rest on the ground the prop stood on and shrink away inside 0.6 to 0.9 s.
- One pooled instanced mesh of 96 holds them all.
- Each bit is a pure function of the simulation clock, the one the combat effects use, so a
  paused game holds them still.
- Each prop puffs at most once per 0.4 s, since the physics reports a hit every step it
  lasts.

## 4. Lamps every 20 m (`streetLights.ts`, `renderOptions.ts`)

`STREET_LAMP_SPACING` went from 30 to 20 m. The per-tier caps went from 200/420/650 to
300/630/975, half as many again, so the cap still reaches as far down the street. On the
start area's street layer that is 522 lamps where there were 353. One fixture moved with
the posts: the cross street in the furniture-clearance test now runs west, so the street
whose post it tests is walked first and keeps it.

## 5. Refuge islands (`roads/crossingIslands.ts`, `roadCrossings.ts`, `threeWorld.ts`)

At each zebra crossing on a two-way street wide enough to keep 3.4 m lanes beside it, a 6 m
by 1 m island, pointed at both ends, goes down the centreline.

The island is a `SidewalkPiece` whose own outline is its carriageway, so its whole rim is
kerb. It stands at kerb height over the road all across. It joins the street layer's ground
pieces, so it is drawn, draped and indexed like the pavement. A walker steps up onto it,
and a wheel rolls through it as through every kerb here. A post-top lamp stands 2.3 m along
from the crossing's middle, clear of the stripes. It is left out of the pavement occupancy,
where it would have crowded the verge posts across from it.

Looked at in a Node build: every island near the start stood on one carriageway of a
divided road, which the map draws as two one-way ways. That put one island down the middle
of each, two to a road, in its lanes. Now:
- A one-way way gets none of its own.
- The two crossings over a divided road's carriageways are paired, if they run opposite ways
  within 12 m past their half-widths, however near: the default widths often overlap.
- Each pair gets one island at the midpoint, in the median.
- Islands near the start went from 7, on the lanes, to 9, in the middles; Sergels Torg has
  31.

## 6. Bridge railings (`bridgeRailings.ts`, `bridgeDecks.ts`, `roads/railingMeshes.ts`)

**Fewer.**
- A ramp grows its railing from 1.2 m of lift, up from 0.5, and reaches full height at 2 m,
  up from 1.6. Every approach ramp in town had a fence from knee height.
- A tagged bridge is railed end to end only from 15 m long (`railsWholeSpan`). OpenStreetMap
  maps every culvert and stream crossing as a bridge, and those stood parapets mid-street.
  Their lift is capped by span, so they now get none.
- The tunnel parapets keep the steel railing and its old ramp (`STEEL_RAILING_RAMP`).

**As sections.** The same edge and line walks emit `RailingSection`s, 3 m stretches between
two standing ends, in place of merged prisms. The bridge layer no longer holds railing
frames.

**Two looks, one per mapped bridge** (`railingLookFor`):
- Motorways and trunk roads: guardrail 80%.
- Other streets: parapet 75%.
- Footbridges: always the parapet. 85 of Gamla Stan's sections had been guardrails along
  footways.
- A parapet is 0.85 to 1.05 m tall, in one of three greys, and drawn as two precast blocks a
  section.
- A guardrail is a 0.75 m post and a corrugated W-beam, with two beams on a motorway.
- The look is keyed on the mapped way, not the road id: the id carries the tile it was cut
  from, and a bridge over a seam changed look at the seam.

**Breakable.** Each section is a `'railing'` prop: density 600 ("behaves as", or a section
outweighed the car), anchor 10 000 N s, so a 1500 kg car breaks one at 6.7 m/s. The prop
layer now holds 1600 bodies, up from 900. The shader warm-up world gains a motorway bridge,
so the guardrail's program is compiled along with the parapet's.

## 7. A settled prop is drawn again when it is woken (`propLayer.ts`)

Found in the final review. A loose prop or piece stopped being written to its instances as
soon as it fell asleep, and was let go of there. A car driving into a post already lying in
the road woke it and pushed it along, drawn where it had stopped. With lamps breaking into
pieces there is far more lying in the road to drive into, so it showed. Each loose body is
now kept, written while it moves and once more as it falls asleep, and again from the
moment anything wakes it (`followBody`). The whole-prop half of this was older than the
branch.

## Trade-offs and things left undone

- Islands only where the map's footpath crosses the street (`roadCrossings.ts`), on
  primary, secondary and tertiary streets. Junctions get none.
- The bus drives 0.12 m from an island lamp's hitbox. A bus off its line can knock one over.
- A median island at a wide grass median stands on the grass at kerb height over the road.
- Only lamps, ad boards and railing sections break into pieces. A lamp's light pool stays
  baked on the ground after the lamp is down, as before.
- Railing debris cannot tell which look it came off: it mixes concrete and steel.
- No sound and no camera jolt: the user picked the debris only.
- A tree is climbed on its widened hitbox, so a climber hangs 0.18 m off the drawn trunk.
- Railings and islands were looked at from the air in the browser, by day and night, at
  the start (`lookFrom`). The flat world's positions are not the hilly world's for every
  bridge, so the guardrail was framed with Hills at 0.

## Verification

```
rtk pnpm typecheck     # no errors
rtk pnpm lint          # clean
rtk pnpm test:lean     # check: 263 files, 3155 passed, 3 skipped; @lean Playwright: 9 passed (9.9m)
```

`node scripts/bench-world-build.mjs --runs 2`, start area, against `main` in a worktree:

| | build 1 / 2 (ms) | street legs (ms) | lamps per leg | props, leg 1 |
|---|---|---|---|---|
| main | 3232 / 2086 | 316, 172, 153 | 353, 293, 241 | |
| branch | 3260 / 2155 | 302, 154, 128 | 522, 427, 348 | 1382 (tree 602, railing 380, street-light 357) |

Gamla Stan's worst build slices (70 to 78 ms on this branch) are already there on `main`
(77 to 102 ms). Its street layer holds 366 to 457 props, well under the cap.

## Follow-ups

- Islands at large junctions, and a keep-right bollard on an island's nose.
- Break traffic signals into pole and head the way lamps are.
- A broken lamp's pool of light could go out with it.
