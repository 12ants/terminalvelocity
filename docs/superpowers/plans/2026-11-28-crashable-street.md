# Crashable Street Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the street fun to crash through. It gets denser lamps, a refuge island with a
lamp at each zebra crossing, and bigger hitboxes. Lamps, ad boards and bridge railings break
into pieces, every hard hit throws up a debris puff, and bridge railings become fewer, more
varied and breakable.

**Architecture:**
- Props stay one static body until they are struck loose. A loose prop takes its drawn
  colliders. A prop with `pieces` is then swapped by the prop layer for one dynamic body
  per piece, each moving its own instances.
- Islands are extra `SidewalkPiece`s.
- Railings become instanced sections registered as `'railing'` props instead of a merged
  mesh with bridge-layer frames.
- Debris is a pooled `InstancedMesh` in `src/game/`, driven by a new physics strike event.

**Tech Stack:** TypeScript, Three.js, the in-house physics (`src/physics/`), Vitest, pnpm.

**Spec:** `docs/superpowers/specs/2026-11-28-crashable-street-design.md`

## Global Constraints

- pnpm only. Prefix shell commands with `rtk`.
- `world/` must not import from `game/`. Imports: `@/...` across folders, `./x` within a
  folder. Tests mirror `src/` under `tests/`.
- Build work stays sliced: new work in `threeWorld` builds runs inside its generators and
  yields between pieces. Nothing is allocated per prop per tick. A split allocates only at
  the moment of a break.
- Anything that animates is a pure function of one clock: the debris reads
  `state.clock.elapsedTime`, never an accumulator.
- Comments say why, not what. No emojis or em-dashes in code or docs.
- Mass and anchor come from the drawn colliders. Hitboxes only widen x and z.
- Values from the spec:
  - Lamps: `STREET_LAMP_SPACING = 20`; caps 300/630/975.
  - Islands: 6 m long, 1.0 m wide, 0.8 m noses to 0.4 m, each lane at least 3.4 m; island
    lamp 2.3 m from the crossing's middle.
  - Hitbox margins: street-light 0.21, traffic-signal 0.18, mast 0.2, mailbox 0.12, tree
    0.18, small-furniture 0.12, no-sign 0.12, bench 0.06, bus-stop 0, fountain 0,
    railing 0.
  - Strikes: `PROP_STRIKE_MIN_SPEED = 3` m/s; debris pool 96, 4 to 10 bits, life 0.6 to
    0.9 s, 0.4 s cooldown per prop.
  - Railings: start lift 1.2, full 2.0, min span 15 m, section 3 m. Profile density 600,
    minAnchor 10 000. Prop layer `maxBodies` 1600.
- Done gate: `rtk pnpm check` and `rtk pnpm test:lean`, with counts reported. Never run
  `pnpm test:e2e` without asking.

## Review Focus

1. **A broken lamp across a street-layer rebuild.** A lamp split, then the street layer
   rebuilt round the player, must come back as its pieces where they lay, with the base
   standing and no whole lamp. Test in Task 2.
2. **A weapon break.** A lamp or board shot to pieces (`world.dislodge`) must split as a
   crash does. Test in Task 2.
3. **Hills on Real.** On a sloped street the island must follow the road and stand a kerb
   above it at every corner, not lie level. Test in Task 7, with `roadAt` sloped.
4. **A railing section on a ramp's fade.** A section whose ends have different heights must
   draw and collide at those heights, with no zero-height block where the fade starts. Test
   in Task 8.
5. **A dense interchange.** Railing props near Slussen must stay under the body cap without
   evicting the lamps beside the player. Measured in Task 10 with `pnpm perf:build`, with
   prop counts logged.

---

### Task 1: Hitboxes, and loose props on their drawn shape

**Files:**
- Modify: `src/world/props/propProfiles.ts` (add `'railing'` to `PropKind` and `KINDS`, add
  `HITBOX_MARGIN` and `propHitColliders`)
- Modify: `src/physics/propLayer.ts` (`bodyFor`), `src/physics/world.ts`
  (`breakAwayIfStruck`, `dislodge`)
- Modify: `src/game/combat/health.ts` (`PROP_HEALTH.railing = 80`)
- Test: `tests/world/props/propProfiles.test.ts`, `tests/physics/world.test.ts`,
  `tests/physics/propLayer.test.ts`

**Interfaces:**
- Produces:
  - `HITBOX_MARGIN: Readonly<Record<PropKind, number>>`
  - `propHitColliders(kind: PropKind, colliders: Collider[]): Collider[]`. It returns the
    same array when the margin is 0, and new colliders otherwise.
  - The `userData.looseColliders: Collider[]` convention.
- `KINDS.railing`: `{ density: 600, anchorPerKg: 0, minAnchor: 10_000, friction: 0.6, restitution: 0.05 }`.

- [ ] **Step 1: Write the failing tests.**
  - propProfiles: `propHitColliders('street-light', streetLightColliders(8))[0]` has
    halfExtents x and z of 0.30 and y unchanged, while
    `propProfile('street-light', drawn).mass` is unchanged. `'bus-stop'` returns the same
    array.
  - world.test: a static body with `userData.looseColliders` struck above its anchor is
    dynamic with `colliders === looseColliders`. `world.dislodge` swaps them as well.
  - propLayer.test: a lamp prop's static body has a 0.30 half-extent collider, and its
    `mass` userData equals `propProfile('street-light', prop.colliders).mass`.
- [ ] **Step 2:** `rtk pnpm vitest run tests/world/props/propProfiles.test.ts tests/physics/world.test.ts tests/physics/propLayer.test.ts`. Expect FAIL.
- [ ] **Step 3: Implement.**
  - `bodyFor` builds the body from `propHitColliders(prop.kind, prop.colliders)` and sets
    `looseColliders: prop.colliders` when they differ.
  - Both promotion paths assign `looseColliders` to `body.colliders` before
    `setBodyDynamic`, which then works out the inertia from them.
- [ ] **Step 4:** Rerun the tests: PASS. Then `rtk pnpm typecheck`, because the
  `Record<PropKind>` users need `railing`.
- [ ] **Step 5:** Commit "Widen prop hitboxes; a loose prop lies on its drawn shape".

### Task 2: Props that break into pieces

**Files:**
- Modify: `src/world/props/propRegistry.ts`, `src/world/props/registerWorldProps.ts`
  (`collectUniform` records each part's slot and passes `pieces` through)
- Modify: `src/physics/propLayer.ts`
- Test: `tests/world/props/propRegistry.test.ts`, `tests/physics/propLayer.test.ts`

**Interfaces:**
- Produces, in `propRegistry.ts`:
  ```ts
  export interface PropPieceSpec {
    name: string;
    /** Mesh names, and the slot within the item where a mesh holds more than one. */
    parts: ReadonlyArray<{ mesh: string; slot?: number }>;
    /** Centre of mass in the prop's frame: the body turns about it. */
    origin: THREE.Vector3;
    /** In the piece's own frame. */
    colliders: Collider[];
    /** Left where it stands, drawn only, with no body (a lamp's base). */
    stays?: boolean;
    /** Thrown apart at the split: m/s on along the whole body's motion, up, and rad/s. */
    kick?: { along: number; up: number; spin: number };
  }
  export interface PropPiece { id: string; parts: PropPart[]; origin: THREE.Vector3; colliders: Collider[]; stays: boolean; kick: { along: number; up: number; spin: number } }
  // PropEntry: parts gain `slot?: number`; adds `pieces?: PropPieceSpec[]`.
  // WorldProp: adds `pieces?: PropPiece[]`, whose parts' `local` is relative to the piece origin.
  export function applyPieceTransform(piece: PropPiece, position: THREE.Vector3, quaternion: THREE.Quaternion): void;
  ```
- The prop layer's piece bodies use the id `prop:${prop.id}#${piece.id}` and
  `userData.propId` `${prop.id}#${piece.id}`, with no `anchorImpulse`.

- [ ] **Step 1: Write the failing tests.**
  - propRegistry: a prop with two specs, each matching one of two meshes, finalizes to
    pieces whose parts are exactly those instances. Applying a piece transform at its origin
    pose reproduces the original instance matrix.
  - propLayer: these use a three-part prop (base `stays`, column, head) struck by the
    existing `striker(-2.2, 14)`:
    - `split into its moving pieces`: after 150 steps with `sync` there are bodies
      `prop:a#column` and `prop:a#head`, and no `prop:a`.
    - `leaves the base standing`: the base instance's matrix equals its build-time matrix.
    - `remembers the pieces across a rebuild`: `setProps([fresh])` and `update` restore
      both piece bodies, dynamic and sleeping, with no body `prop:a`.
    - `splits on a weapon break`: `world.dislodge(body)` followed by `sync` gives the same
      two piece bodies.
    - A prop without pieces still behaves as before: the existing tests stay green.
- [ ] **Step 2:** Run both test files. Expect FAIL.
- [ ] **Step 3: Implement.**
  - `finalize` resolves each spec by `mesh.name` and slot against the entry's parts and
    computes `local = inverse(origin) * partLocal`. Unmatched parts stay on the whole prop
    only.
  - `propLayer` keeps `props by id`. The dislodge listener queues a prop with pieces.
  - At the top of `sync` each queued prop is split:
    - Remove its body.
    - Draw `stays` pieces at the prop's original pose.
    - For the others, create bodies at `pose * origin`, with velocity `v + w x r` plus the
      kick along the whole body's horizontal velocity direction (+x of the prop if still),
      and angular velocity `w + spin` about the horizontal axis across that direction.
    - Record the piece poses in a `pieces` map and the prop id in `broken`.
  - `rebuildActive` skips the whole body for a broken prop and restores its piece bodies
    asleep. `dislodgedCount()` returns `dislodged.size + broken.size`.
- [ ] **Step 4:** Rerun: PASS.
- [ ] **Step 5:** Commit "Props that break into pieces".

### Task 3: Lamps break into base, column and head

**Files:**
- Modify: `src/world/props/streetLightMeshes.ts`. Add the `world:street-lights:bases`
  part: one instance per lamp, a casing 0.35 m tall, radius 0.11 (0.11 × girth). The pole
  instance starts at `y + 0.35` and is `poleHeight - 0.35` long.
- Modify: `src/world/props/propProfiles.ts`. Add
  `streetLightPieces(style: LampStyle, facingFromYaw: number): PropPieceSpec[]`.
- Modify: `src/world/props/registerWorldProps.ts`. `streetLightProps` passes
  `pieces: streetLightPieces(lamp.style, lamp.facing - lamp.yaw)`.
- Test: `tests/world/props/streetLightMeshes.test.ts`,
  `tests/world/props/registerWorldProps.test.ts`

**Interfaces:**
- Consumes `PropPieceSpec` from Task 2.
- The pieces:
  - `base`: bases mesh, `stays`.
  - `column`: poles mesh, origin at mid-column above the casing, collider at the drawn
    girth (half 0.09 × girth).
  - `head`: arms, heads, bulbs and halos, origin at the lens (`lampLensPosition` in the
    prop frame). The collider is a box round the head, and for an arm lamp is lengthened
    along the facing to cover the arm. Kick `{ along: 1.5, up: 1, spin: 3 }`.

- [ ] **Step 1: Write the failing tests.**
  - streetLightMeshes: `PART_NAMES` includes `bases`. Every part holds one instance per
    lamp. The top of a pole sits at `y + poleHeight` and its bottom at `y + 0.35`.
  - registerWorldProps: each lamp prop has three pieces named base, column and head, with
    base `stays`. The column piece's parts are only `world:street-lights:poles`.
- [ ] **Step 2:** Run. Expect FAIL.
- [ ] **Step 3:** Implement to the values above.
- [ ] **Step 4:** Run: PASS. Also run `tests/world/props/streetStages.test.ts` and
  `tests/world/threeWorld.test.ts` for part counts.
- [ ] **Step 5:** Commit "Lamps break into base, column and head".

### Task 4: Ad boards break into two pillars and the panel

**Files:**
- Modify: `src/world/props/propProfiles.ts`. Add `noSignPieces(): PropPieceSpec[]` from
  `NO_SIGN_SHAPE`.
- Modify: `src/world/props/registerWorldProps.ts`. `noSignProps` passes the pieces.
- Test: `tests/world/props/registerWorldProps.test.ts`

**Interfaces:**
- The pieces:
  - `left`: posts slot 0, origin at the pillar's middle, at x = -pillarOffset.
  - `right`: posts slot 1, at x = +pillarOffset.
  - `panel`: frames, faces slots 0 and 1, and glow. Origin at the frame centre, collider
    the frame box at `max(frameDepth/2, 0.08)`. Kick `{ along: 0.8, up: 0.6, spin: 1.2 }`.
  - The pillars have no kick.

- [ ] **Step 1: Write the failing test.** A board prop has the pieces left, right and panel.
  `left` holds exactly posts instance `2i` and `right` holds `2i+1`. `panel` holds both
  faces.
- [ ] **Step 2:** Run. Expect FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run: PASS.
- [ ] **Step 5:** Commit "Ad boards break into pillars and panel".

### Task 5: Strike events and the debris puff

**Files:**
- Modify: `src/physics/world.ts`. Add `PropStrike`, `onPropStrike` and
  `PROP_STRIKE_MIN_SPEED = 3`, fired from `dislodgeStruckProps`.
- Create: `src/game/crashDebris.ts`
- Modify: `src/game/nackaRuntime.tsx`. Create the debris with the scene, subscribe once,
  `update(state.clock.elapsedTime)` each frame, and dispose with the scene.
- Test: `tests/physics/world.test.ts`, `tests/game/crashDebris.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface PropStrike { prop: RigidBody; striker: RigidBody; point: THREE.Vector3; normal: THREE.Vector3; speed: number; broke: boolean }
  // PhysicsWorld.onPropStrike(listener: (strike: PropStrike) => void): void
  export interface DebrisBurst { key: string; kind: PropKind | undefined; point: THREE.Vector3; normal: THREE.Vector3; speed: number; broke: boolean; floorY: number }
  export interface CrashDebris { group: THREE.Group; burst(burst: DebrisBurst, now: number): void; update(now: number): void; dispose(): void }
  export function createCrashDebris(options?: { random?: () => number }): CrashDebris
  /** Where a bit is at `now`, or null once it has gone. */
  export function debrisPose(bit: DebrisBit, now: number, out: THREE.Vector3): THREE.Vector3 | null
  ```
- `normal` points from the prop toward the striker, so bits fly back toward the car.
- `floorY` is the prop body's `position.y` before the hit.

- [ ] **Step 1: Write the failing tests.**
  - world.test: a car at 8 m/s against an anchored lamp fires one or more strikes with
    `broke: true` on the tick it breaks. A car at 2 m/s fires none. A tree that holds fires
    with `broke: false`.
  - crashDebris:
    - A burst at 15 m/s with `broke` spawns 10 bits, and one at 4 m/s with no break spawns 4.
    - A second burst on the same key within 0.4 s spawns nothing.
    - `debrisPose` at the same `now` gives the same point.
    - No bit is below `floorY`.
    - Every bit is null 0.9 s after its spawn.
- [ ] **Step 2:** Run. Expect FAIL.
- [ ] **Step 3: Implement.**
  - Strikes fire for manifolds where the static side has `userData.propKind` and the
    approach is at least 3 m/s. The point is `points[0].point`.
  - The debris pool is 96 boxes of 6 to 14 cm, with `instanceColor`.
  - Colours by kind: street-light 0x3a3d40 and glass 0xe8eef0; tree 0x5a4632 and 0x4f7a3a;
    mailbox 0xf2c230; railing and no-sign by their own steel or concrete; otherwise 0x8d8a84.
  - Velocity is the normal × 1.5–3 + up 2–4, scaled by min(1, speed / 15). Gravity is
    -9.81, the floor is a clamp, and bits shrink over the last 40% of their life.
- [ ] **Step 4:** Run: PASS. Then `rtk pnpm typecheck`.
- [ ] **Step 5:** Commit "A debris puff where something hits a prop".

### Task 6: Denser lamps

**Files:**
- Modify: `src/world/props/streetLights.ts` (`STREET_LAMP_SPACING = 20`),
  `src/world/render/renderOptions.ts` (`streetLightInstances` 300/630/975)
- Test: `tests/world/props/streetLights.test.ts` (expect x = 0, 20, ..., 120 for the
  spacing test), renderOptions and any pins found by running the suite.

- [ ] **Step 1:** Update the spacing test's expectation. Run it: FAIL.
- [ ] **Step 2:** Change the constants.
- [ ] **Step 3:** `rtk pnpm test`. Fix each pinned count, and record why it moved in the
  commit.
- [ ] **Step 4:** Commit "Light the streets every 20 m".

### Task 7: Refuge islands with a lamp at zebra crossings

**Files:**
- Create: `src/world/roads/crossingIslands.ts`
- Modify: `src/world/roads/roadCrossings.ts`. `RoadCrossing` gains
  `island: CrossingIsland | null`, set in `buildCrossing`.
- Modify: `src/world/threeWorld.ts`:
  - `StreetContext.islands`.
  - The surface build collects the islands.
  - The street layer adds island pieces to the ground `pieces` before
    `sidewalkGeometryJob`, and island lamps to the lamps before `keepNearest`.
- Test: `tests/world/roads/crossingIslands.test.ts`,
  `tests/world/roads/roadCrossings.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface CrossingIsland { id: string; road: WorldRoad; x: number; z: number; dirX: number; dirZ: number; length: number; width: number }
  export function crossingIslandFor(id: string, road: WorldRoad, x: number, z: number, dirX: number, dirZ: number): CrossingIsland | null
  export function islandOutline(island: CrossingIsland): Polygon
  export function* islandSidewalkPieceJob(island: CrossingIsland, roadAt: (x: number, z: number) => number): Generator<void, SidewalkPiece, void>
  export function islandLamp(island: CrossingIsland, y: number): LampPlacement // style 'post', onDeck false
  ```
- The island lamp is not added to the occupancy (see the spec).

- [ ] **Step 1: Write the failing tests.**
  - An 8.8, 8.4 or 8.2 m street gets an island of 6 × 1.0, and a 7.6 m one gets null.
  - The outline lies within `road.width / 2` of the centreline, with noses 0.4 m wide.
  - On a `roadAt` sloping 5% along the street, every piece vertex is at
    `roadAt + KERB_HEIGHT` (within 1 mm), and the piece has kerb faces all round.
  - `islandLamp` stands on the centreline 2.3 m from the crossing along `dir`, outside the
    stripes (more than 1.5 m).
  - roadCrossings: a footway across a secondary street yields a crossing with an island.
- [ ] **Step 2:** Run. Expect FAIL.
- [ ] **Step 3:** Implement. The piece uses `buildSidewalkPieceJob([outline], [outline], ground, box)`.
  The ground's `paving.heightAt` is `roadAt + KERB_HEIGHT` and `contoursIn` returns no
  paths. The box is the outline's bounds plus 1 m. Wire it in `threeWorld`.
- [ ] **Step 4:** Run, then `rtk pnpm test`: PASS.
- [ ] **Step 5:** Commit "Refuge islands with a lamp at zebra crossings".

### Task 8: Fewer, varied railing sections (pure)

**Files:**
- Modify: `src/world/roads/bridgeRailings.ts`:
  - `RAILING_START_LIFT = 1.2`, `RAILING_FULL_LIFT = 2.0`, `RAILING_MIN_SPAN = 15`.
  - `railingHeightForLift(lift, start?, full?)`. Tunnel parapets pass the old 0.5 / 1.6.
  - Add the section walk, the look, and `SECTION_LENGTH = 3`.
- Modify: `src/world/roads/bridgeDecks.ts` (the bridge floor only on a span of 15 m or
  more), `src/world/roads/tunnelGeometry.ts` (pass the old lifts)
- Test: `tests/world/roads/bridgeRailings.test.ts`,
  `tests/world/roads/bridgeDecks.test.ts`, `tests/world/roads/tunnelGeometry.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface RailingFoot { x: number; y: number; z: number; height: number }
  export interface RailingSection { a: RailingFoot; b: RailingFoot }
  export type RailingStyle = 'parapet' | 'guardrail';
  export interface RailingLook { style: RailingStyle; height: number; tone: 0 | 1 | 2; beams: 1 | 2 }
  export function railingLookFor(id: string, kind: string): RailingLook
  export function roadRailingSections(road: WorldRoad, points: readonly LocalPoint[], elevations: readonly number[], lifts: readonly number[], profiles?: Map<string, RoadElevationProfile>, tilts?: readonly number[]): RailingSection[]
  export function* lineRailingSectionsJob(lines: ReadonlyArray<readonly RailingLinePoint[]>, minLift: number, open?: (x: number, y: number, z: number) => boolean): Generator<void, RailingSection[], void>
  ```
- Section `height` is the faded parapet height (0 to 1.15). The meshes scale it to the
  look's own height.
- Each of `a` and `b` has height at least `MIN_RAILING_HEIGHT`, and no section crosses a
  junction opening.
- `buildRoadRailingGeometry` is removed. `buildLineRailingGeometryJob` stays for tunnel
  parapets.

- [ ] **Step 1: Write the failing tests.**
  - A 10 m tagged bridge at 1 m lift has no sections. A 40 m one has sections end to end on
    both sides, spaced 3 m apart.
  - A ramp's first section starts where lift ≥ 1.2.
  - `railingLookFor` is stable per id, about 80% guardrail over 200 motorway ids and about
    75% parapet over 200 residential ids, parapet height in [0.85, 1.05], and beams = 2
    only on motorway.
  - A section's ends keep their own heights on a fade.
  - The existing junction-opening test is ported to sections.
  - The tunnel parapet geometry snapshot (vertex count) is unchanged.
- [ ] **Step 2:** Run. Expect FAIL.
- [ ] **Step 3:** Implement, sharing the sampling code between the section walk and the
  tunnel's geometry walk.
- [ ] **Step 4:** Run: PASS.
- [ ] **Step 5:** Commit "Fewer bridge railings, in two styles, as sections".

### Task 9: Railings drawn instanced, as breakable props

**Files:**
- Create: `src/world/roads/railingMeshes.ts`
- Modify: `src/world/props/registerWorldProps.ts`. Add `railingProps`.
- Modify: `src/world/props/propProfiles.ts`. Add `railingPieces(look)`.
- Modify: `src/world/threeWorld.ts`:
  - `StreetContext.railings` holds `{ road, look, sections, along }`.
  - The surface build no longer pushes railing frames.
  - The street layer builds batches for the railings in reach and registers their props.
- Modify: `src/physics/propLayer.ts` (`maxBodies` default 1600)
- Test: `tests/world/roads/railingMeshes.test.ts`,
  `tests/world/props/registerWorldProps.test.ts`, `tests/physics/propLayer.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface RailingItem { id: string; x: number; y: number; z: number; yaw: number; section: RailingSection; look: RailingLook }
  export interface RailingBatch { group: THREE.Group; items: RailingItem[] }
  export function createRailingBatches(entries: ReadonlyArray<{ id: string; look: RailingLook; sections: readonly RailingSection[] }>): { parapet: RailingBatch | null; guardrail: RailingBatch | null }
  export function railingProps(batch: RailingBatch, anchorX: number, anchorZ: number): WorldProp[]
  ```
- The meshes:
  - Parapet: `world:railings:blocks`, 2 per section, one per 1.5 m half, 0.25 m thick,
    tones 0xb9b6ae / 0xa7a59f / 0x8f8c84 by `instanceColor`.
  - Guardrail: `world:railings:posts`, 1 per section, a 0.75 m post of 0.1 × 0.1 at foot
    `a`. `world:railings:beams`, 2 per section: a W-profile 0.33 m tall, 0.08 deep, at
    0.55 m and 0.25 m. The second is zero-scaled when `beams === 1`.
  - Galvanised 0x9aa0a4 for the guardrail steel.
- Each instance is square to the run (pushPrism's basis). The prop origin is the foot
  midpoint and its yaw is `atan2(dx, dz)`. Colliders are the drawn boxes in the prop
  frame, pitched with the run.
- Pieces:
  - Parapet: `a` and `b`, one block each, kick `{ along: 0.5, up: 0.4, spin: 1 }`.
  - Guardrail: `post`, and `beams` with kick `{ along: 1, up: 0.8, spin: 2 }`.

- [ ] **Step 1: Write the failing tests.**
  - A parapet section of 3 m on a 5% slope gives two block instances whose tops follow the
    slope.
  - A guardrail with `beams: 1` has its second beam's scale at 0.
  - `railingProps` gives one `'railing'` prop per section. Its pieces are a and b, or post
    and beams.
  - A car at 7 m/s breaks a parapet section and one at 5 m/s does not (`propLayer` +
    world).
  - With `maxBodies` omitted the layer holds up to 1600.
- [ ] **Step 2:** Run. Expect FAIL.
- [ ] **Step 3:** Implement and wire into `threeWorld`, sliced: a yield per railing entry
  while building instances.
- [ ] **Step 4:** `rtk pnpm check`: PASS.
- [ ] **Step 5:** Commit "Bridge railings drawn instanced and breakable".

### Task 10: Verify, measure and document

**Files:**
- Create: `docs/logs/2026-11-28-crashable-street.md` from `docs/logs/TEMPLATE.md`
- Modify: `docs/PROGRESS.md`, `docs/todo/streets-and-night.md` and `docs/todo/play.md`
  (what is open)

- [ ] **Step 1:** `rtk pnpm perf:build` before (main) and after. Report the build-time
  change and the counts of lamp, island and railing props, and check that the slice 95th
  percentile has not grown.
- [ ] **Step 2:** Run the dev server and take screenshots by day and night, Hills on Real,
  at a zebra island and at a bridge with each railing style (`pnpm screenshot`). Look at
  them.
- [ ] **Step 3:** `rtk pnpm check` and `rtk pnpm test:lean`. Record the counts.
- [ ] **Step 4:** Write the log and update the docs. Commit and push.
