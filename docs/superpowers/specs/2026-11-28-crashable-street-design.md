# Crashable street: denser lamps, crossing islands, breakaway lamps, bigger hitboxes, debris

2026-11-28. Requested by the user in one line: "add more streetlights and add small plateaus
for them to stand on at the halfway point across a big street crossing. make sure that they
have a big collision box and can split into a few parts so that they are fun to crash into.
also expand the collision boxes of more props and a subtle effect when crashing into them."
Follow-ups the same evening: "make ad signs split into parts when collided with", and
"also update the bridge railings with more variation and less prevalens, and make the[m]
destructible".

## Intent

Make driving into street furniture fun. There should be more lamps to hit, some of them
standing in the middle of the road where a car meets them head on. A hit should connect
easily, and the lamp should come apart in pieces. Every crash should give a small visible
puff. The point is play, not realism. A lamp that is easy to hit and satisfying to break
beats one that is accurate.

## Decided with the user

- **Effect:** a debris puff, small bits that fly from the hit and fade. No sound, no camera
  jolt.
- **Hitbox:** one bigger box for everything that collides with props, the walker included.
- **Islands:** at the middle of every zebra crossing the game already paints, on primary,
  secondary and tertiary streets.
- **More lamps:** denser on the streets that already have them, plus higher caps per
  quality tier. Paths and squares stay unlit.
- **Fewer railings:** none on short bridges (culverts and stream crossings) unless they
  stand high, and ramps grow one only once about 1.2 m off the ground. Big bridges keep
  theirs.
- **Railing styles:** a concrete parapet and a motorway guardrail. Each bridge picks one,
  the same on every visit. The steel post-and-rail railing is retired from bridges.
- **Railing strength:** a section breaks off at about 25 km/h in a 1500 kg car. A car can go
  through and off the bridge.

## Goals

1. About 50% more street lamps. `STREET_LAMP_SPACING` 30 to 20 m, and the per-tier caps
   `streetLightInstances` 200/420/650 to 300/630/975.
2. A refuge island at the middle of each zebra crossing: a kerb-height plateau on the
   street's centreline with one post-top lamp standing on it.
3. Every street lamp, verge, deck and island alike, gets a big hitbox and breaks into
   pieces when knocked loose by a crash or by weapons. The base stays standing; the column
   and the head fly off as separate bodies.
4. The roadside ad boards (`noSigns.ts`, prop kind `no-sign`) break into pieces the same
   way: both pillars and the lit poster panel come off as three separate bodies.
5. Most props get bigger hitboxes. Mass and the strength holding them down stay what the
   drawn shape gives, so they are as easy to knock over as before.
6. A short debris puff wherever something hits a prop hard: bigger when it breaks loose,
   smaller when it holds (a mature tree, a fountain).
7. Bridge railings in two styles, concrete parapet and motorway guardrail, chosen per
   bridge with some variation inside each style. Fewer of them. Each 3 m section is a prop
   that breaks into pieces at about 25 km/h.

## Non-goals

- Breaking other props into pieces. Only lamps and ad boards split.
- Cutting the poster panel itself in two: its face is one quad sampling one poster cell, so
  halves would need new geometry and UVs for a part that already reads well whole.
- Lamps on footpaths, park paths or squares.
- Islands at junctions, or on residential, service or motorway roads.
- A kerb bump for the car. No kerb in the game is a collider: wheels roll through kerbs and
  a body on foot steps up through `PavementIndex.topAt` (`sidewalks.ts`). The island
  follows suit.
- Tunnel parapets (the railings round a cutting's open top, `tunnelGeometry.ts`). They
  keep today's steel railing and static colliders.
- Railings shown over the full terrain radius. They stay clipped to the street layer's
  reach, as now.
- Saving broken lamps across reloads. Knocked-over props are per session, as now.

## Anti-goals (a failure even if it works)

- A loose prop resting on its oversized hitbox, so it floats tens of centimetres off the
  ground.
- Props that got harder to knock over because a bigger box gave them more mass.
- The bus knocking down every island lamp it passes.
- A railing section that stands in a lane, or one left hanging across a junction opening.
- Pushing bridges past the prop layer's body cap, which would leave the railing nearest
  the player without a body.
- Dropped frames from the extra lamps or the split. Builds stay sliced, and the split is a
  handful of allocations at the moment of a break, never per tick.
- A lamp standing on a zebra's stripes, in the walking line.

## Approaches considered

**Splitting a lamp**
- *A (picked):* one static body until it breaks. Then it becomes the whole lamp, dynamic,
  for the rest of that step, so the hit throws it. The prop layer then swaps it for one
  dynamic body per piece. Each piece starts with the whole lamp's velocity at its own centre
  plus a small kick apart. Each piece moves its own subset of the lamp's instanced parts.
  Fits the existing promotion path and the poses remembered by id.
- *B:* register each piece as its own anchored static prop, stacked. Rejected: the engine
  has no joints, so a head on a struck column stays hanging in the air.
- *C:* keep the lamp one body and fling the head off as a cosmetic particle. Rejected: the
  head passes through cars and walls, and nothing can push it again.

**The island**
- *A (picked):* an extra `SidewalkPiece`, built by `buildSidewalkPieceJob` with the
  island's own outline as its carriageway, so its whole rim is kerb. It is drawn with the
  pavements' material and lamp pools, draped on the ground like them, and joined to the
  pavement index. So the walker stands on it, and the island lamp's ground height is the
  island's top.
- *B:* its own mesh plus a static box collider, so the car hops it. Rejected: it is the only
  kerb in the game that kicks a car, and a chassis catching a 10 cm box at speed is a stop
  or a launch rather than a bump.

**The debris**
- *A (picked):* one pooled `InstancedMesh` of small boxes in `src/game/`. Each bit is
  ballistic, a pure function of its spawn record and the clock (`state.clock.elapsedTime`),
  stops at the ground it was spawned over, and shrinks away. Spawned from a new
  physics-world strike event.
- *B:* a physics body per bit. Rejected: dozens of bodies per crash for something that
  lives under a second.

**Hitboxes**
- *A (picked):* inflate each prop's box colliders sideways (x and z) by a per-kind margin
  when its static body is made. Mass and anchor come from the drawn colliders. The body
  carries the drawn colliders as `userData.looseColliders`, and promotion to dynamic swaps
  them in, so a loose prop rests on its real shape.
- *B:* store two collider sets on every `WorldProp` from the generators. Rejected: the same
  effect with every registration function changed.

## Design

### Lamps (`streetLights.ts`, `renderOptions.ts`)
- `STREET_LAMP_SPACING = 20`. Lamps still alternate sides, so each kerb gets one every 40 m.
- Caps: performance 300, balanced 630, high 975.
- Night pools overlap more at 20 m. Check the night look on real ground, and leave pool
  intensity alone unless the streets wash out.

### Crossing islands (`roadCrossings.ts`, `threeWorld.ts`)
- `RoadCrossing` gains an `island` when the street is wide enough: centre on the centreline
  at the crossing, the street's direction there, a length and a width. Size:
  - 6 m along the street: the 3 m crossing plus 1.5 m beyond each side of it.
  - 1.0 m wide, with each end tapering to a 0.4 m nose over its last 0.8 m.
  - None where `road.width - ISLAND_WIDTH < 2 * 3.4`, so each lane keeps at least 3.4 m.
    Primary (8.8), secondary (8.4) and tertiary (8.2) all qualify at the provider's default
    widths. A mapped narrower one gets none.
- The surface build hands the islands to the street layer through `StreetContext`. The
  street layer builds a `SidewalkPiece` for each island in reach. The ground is flat at
  `roadAt + KERB_HEIGHT`, the same kerb height as every other kerb. These pieces join the
  ground pieces before `sidewalkGeometryJob` and `buildSidewalkIndexJob`.
- Island lamp: one `'post'` lamp per island, on the centreline, 2.3 m from the crossing's
  middle toward the island's end in the street's own direction, so clear of the stripes. Its
  `y` is `streetGroundAt` (the island top), `yaw` the street's, `facing` across it. Island
  lamps join the walked lamps before `keepNearest`. They are not put in the occupancy: no
  verge post or tree stands in the carriageway, and kept out of it they do not crowd the
  verge posts across from them (`LAMP_MIN_SEPARATION`'s `through` test).
- The bus drives 1.9 m off the centreline and is 1.48 m half-wide, so its inner side is
  0.42 m from the centreline. The island lamp's hitbox reaches 0.30 m, which leaves 0.12 m.
  Its body passes over the 10 cm kerb as it passes over any kerb.

### Breakaway lamps (`streetLightMeshes.ts`, `propRegistry.ts`, `propLayer.ts`)
- A new `world:street-lights:bases` mesh: a 0.35 m casing at the column's foot, a little
  wider than the column, one instance per lamp as every part mesh holds. The column
  instance starts above it. What a broken lamp leaves standing is that casing, drawn only,
  with no collider, so a car rolls over it.
- `WorldProp` gains optional `pieces`. Each piece has an id suffix, the names of the meshes
  whose instances it carries, its origin in the prop's frame (its centre of mass: the engine
  turns a body about its origin), and colliders in its own frame at the drawn size. A
  street lamp has three:
  - `base`: the casing. Stays where it is, with no body.
  - `column`: the pole above the casing.
  - `head`: the arm, head, lens and halo together. The origin is at the lens, the collider
    a box round the head, plus the arm's length for an arm lamp.
- Split: when the dislodge listener sees a prop with pieces, it queues it. The next `sync`
  removes the whole body, creates the column and head bodies at the whole body's pose, and
  gives each `v + w x r` at its origin, plus a deterministic kick: the head 1.5 m/s on along
  the whole body's motion and 1 m/s up, with some spin. The piece poses are remembered by
  `${prop.id}#${piece}`. After a rebuild, a broken lamp gets no standing body: its pieces
  come back sleeping where they lay, and the casing is drawn in place.
- Weapon breaks go through `world.dislodge` and split the same way.
- A piece picks its parts by mesh name and, where a mesh holds more than one instance per
  item, by slot within the item: the ad board's `posts` mesh holds a left pillar (slot 0)
  and a right one (slot 1), and its `faces` mesh the front and back poster. The registry
  records each part's slot as `collectUniform` lays it out.
- An ad board has three pieces, none left standing:
  - `left` and `right`: each pillar, origin at its middle, collider the drawn pillar.
  - `panel`: the frame, both poster faces and the glow, origin at the frame's centre,
    collider the frame box (at the shelter walls' half-thickness, as now).
  - The panel gets a small kick back along the strike and a slow tumble; the pillars only
    carry the whole board's velocity at their centres, so they fall where they are hit.
  - Its anchor stays as it is (10 000 N s, a 1500 kg car at about 24 km/h).

### Hitboxes (`propProfiles.ts`, `propLayer.ts`, `physics/world.ts`)
- `propHitColliders(kind, colliders)` grows each box's x and z half-extents by
  `HITBOX_MARGIN[kind]`, a sideways margin in metres:

  | Kind | Margin | Result |
  |---|---|---|
  | street-light | 0.21 | 0.09 becomes 0.30, a 60 cm square column |
  | traffic-signal | 0.18 | |
  | mast | 0.2 | |
  | mailbox | 0.12 | |
  | tree | 0.18 | trunk and crown boxes |
  | small-furniture | 0.12 | |
  | no-sign | 0.12 | |
  | bench | 0.06 | |
  | bus-stop | 0 | its panels and bench are already the shelter's own size |
  | fountain | 0 | |

- `bodyFor` makes the static body from the hit colliders, takes mass and anchor from
  `propProfile(kind, prop.colliders)` (the drawn colliders, as now), and sets
  `userData.looseColliders` to the drawn ones.
- `breakAwayIfStruck` and `world.dislodge` swap `looseColliders` in before
  `setBodyDynamic`, which then works out the inertia from the drawn shape.

### Debris (`physics/world.ts`, `src/game/crashDebris.ts`, `nackaRuntime.tsx`)
- `PhysicsWorld.onPropStrike(listener)`: fired from the step's struck-prop pass for each
  manifold between a static prop (one with `userData.propKind`) and a dynamic striker
  closing at `PROP_STRIKE_MIN_SPEED` (3 m/s) or more. It carries the prop body, the
  striker, the contact point, the normal, the approach speed and whether the prop broke
  loose.
- `createCrashDebris(scene)`:
  - A pool of 96 tiny boxes (6 to 14 cm) with instance colours. Each strike takes 4 to 10
    bits by speed, more when the prop broke.
  - Colours by kind: lamp metal grey with a pale glass glint, tree bark and leaf, mailbox
    paint, otherwise a concrete grey.
  - Bits live 0.6 to 0.9 s, thrown up and away along the normal, and come to rest on the
    prop's base height.
  - Each prop is limited to one puff per 0.4 s, so a car pressing on a tree does not spray
    every tick.
  - Updated once a frame from `state.clock.elapsedTime`.
- The runtime subscribes once, owns the debris and disposes of it with the scene.

### Bridge railings (`bridgeRailings.ts`, `threeWorld.ts`, `propProfiles.ts`, `registerWorldProps.ts`)
- **Fewer.**
  - `RAILING_START_LIFT` 0.5 to 1.2 m, and `RAILING_FULL_LIFT` 1.6 to 2.0 m. A ramp
    grows its railing from 1.2 m.
  - A tagged bridge is floored to full height only when its span is at least
    `RAILING_MIN_SPAN` (15 m). Shorter ones get a railing only where their own lift earns
    one. Their lift is capped by span (`bridgeDeckLift`), so a culvert gets none.
  - The deck sheets already start at `RAILING_MIN_LIFT` (1.2 m), and their bridge
    flooring takes the same span test.
- **Sections, not prisms.** The placement walk (`sampleEdge`, the line walk, the junction
  openings, the lift fade) stays. Instead of pushing prisms into one merged geometry, it
  emits `RailingSection`s, one per pair of standing posts: the two foot points, the
  height there (already faded by lift) and the style. Posts are `SECTION_LENGTH` (3 m)
  apart for bridges. The surface build hands sections to the street layer in place of
  geometry, and no longer adds railing frames to the bridge layer.
- **Tunnel parapets** keep the old path. A `railingSectionsGeometry` turns sections into
  today's steel post-and-rail prisms, and its frames stay in the bridge layer, as now.
- **Styles, per bridge.** Seeded by a hash of the road's id, or the sheet's first
  carriageway's, so a bridge keeps its style on every rebuild.
  - Motorway and trunk: guardrail 80%, parapet 20%. Everything else: parapet 75%,
    guardrail 25%.
  - Concrete parapet: a solid wall 0.25 m thick, 0.85 to 1.05 m tall per bridge, in one of
    three pale-to-weathered greys. Each section is two 1.5 m precast blocks, so the seam
    between them reads as a joint.
  - Motorway guardrail: a 0.75 m post at the section's start and a corrugated (W-profile)
    beam 0.33 m tall at 0.55 m. On a motorway a second beam at 0.25 m. Galvanised steel.
- **Drawn instanced.** One `InstancedMesh` per part, per style, in the street layer, over
  the sections in reach. Parapet: `blocks`, 2 per section. Guardrail: `posts`, 1 per
  section; `beams`, 2 per section, the second zero-scaled where a bridge has one beam.
  Every mesh keeps a fixed number of instances per section, which `collectUniform`
  needs. Each instance is oriented as `pushPrism` orients a prism: square to the deck
  along the run, horizontal across it.
- **Props.** A new kind `'railing'`, registered per section through `collectUniform`. The
  origin is the section's middle foot and the yaw the run's. Colliders are the drawn
  blocks or post and beams, pitched with the run.
  - Profile `railing`: a "behaves as" density of 600 (a parapet section about 320 kg, a
    guardrail section about 60 kg) and `minAnchor` 10 000 N s, so a 1500 kg car breaks one
    at 6.7 m/s, about 24 km/h. Hitbox margin 0, since a railing is already a long wall and
    a bigger one would stand in the lane.
  - Pieces: a parapet's two blocks, or a guardrail's post and its beams. Nothing stays
    standing.
- **Body budget.** The prop layer's `maxBodies` rises from 900 to 1600, still nearest
  first. Check it against a dense interchange (Slussen) in `pnpm perf:build`: the number
  of railing props registered, and the reindex time when one breaks.
- **Debris:** concrete grey for a parapet, steel for a guardrail.

## Tests

Vitest, without WebGL:
- Island planning: present on each qualifying kind, absent on a narrow street, and its
  outline within the street.
- The island lamp stands on the island's top.
- Hit colliders are wider while mass and anchor are unchanged.
- A loose prop takes its drawn colliders.
- A struck lamp splits into column and head bodies whose poses are remembered, and a
  rebuild restores them. A struck ad board splits into its two pillars and its panel, each
  moving its own instances (slot-aware).
- Strike events fire at speed and not below it.
- The debris is a pure function of time: the same time gives the same pose, and every bit
  is gone after its life.
- Railings:
  - A short tagged bridge gets none, and a long one gets them end to end.
  - A ramp's railing starts at 1.2 m of lift.
  - The style is stable per road id, and motorways lean to the guardrail.
  - Sections leave the junction openings open.
  - Each section registers as one `'railing'` prop whose pieces split when struck at
    about 7 m/s and not at 5 m/s.
  - The tunnel parapet's geometry is unchanged.

Update the existing counts and pins for the new spacing, caps and part meshes.
`pnpm check` and `pnpm test:lean`.

## Left to the builder

- Exact nose shape and casing proportions, the debris colours and the kick values, all
  within the ranges above.
- Whether island pieces get a seam-free id per crossing or per tile.
