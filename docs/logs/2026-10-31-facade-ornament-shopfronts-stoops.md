# Facade ornament, street-level shopfronts, and stoops at the doors

Date: 2026-10-31
Branch: `ccr-746c7895-1baun6` (open)
Worktree: none (in place)

## Scope

"Update, improve and enhance the generation of buildings so the facade generation adds
some ornamentation and details and variation, maybe different window schemes for
storefronts etc. Also add some door details like stairs etc."

1. Ornament and detail on facades, varying building to building.
2. Storefronts with their own window schemes.
3. Door details, stairs among them.

Before this, every wall was one flat colour with a grid of identical framed openings.
A shop's "shopfront" was a row of big windows *above* its door, which stood in a blank
ground floor, and on every floor over that. A door had one 16cm slab in front of it.

## One period per building (`facadeOrnament.ts`, new)

`selectOrnamentStyle` reads each building as one of seven periods, from what is already
known about it: its family, its window archetype (villa, classic, slab, tower), its
height and its area kind.

- `classic`: the 1880-1910 stone city. Rusticated ground storey, belt course, surrounds with
  caps and keystones, pediments on the first floor, dentilled cornice, quoins, French
  balconies, a portal with a fanlight.
- `jugend`: lesenes (pilasters), arched portals, a plainer surround.
- `functionalist`: 1930s. Thin parapet, sill plates, light frames, a canopy over the door.
- `modern`: slabs and towers. Exposed floor slabs, a few with a concrete frame.
- `villa`: board-and-batten cladding, white corner boards and window trim, a stoop.
- `industrial` and `office`: piers, plinths, simple bands.

A **recipe** per period gives the chance of each feature. Every decision is a stable hash of
the building id and the feature's name (`ornamentUnit`), so all walls of one building
agree. A street of ordinary blocks gets a mix of periods, not one.

## Each feature only where it fits (`resolveWallOrnament`)

The shader never asks whether a cornice runs into a window. Each feature is admitted
against the wall's own solved grid before the shader sees it:

- a surround needs the gap between windows;
- a cap needs the gap to the next window and the wall over the top row;
- a pediment and a belt course need the floor line to clear the head stack;
- a quoin needs the margin between the corner and the first window;
- the cornice is cut to the wall left over the top row's dressing.

The new unit tests sweep floor heights from 2.7 to 4.2m to check this. They caught one
real bug on the way: on 2.7m floors the top row's cap stood above the wall top. Lintels
and surrounds now also check `topClear`.

**Corners.** Corners are dressed only where the footprint turns outward by 25 degrees or
more (`dressedCorners`). Two reasons:

- A footprint traced round a curve has a vertex every metre or two, and dressing each one
  striped it.
- The inside corner of an L is never quoined.

## Shopfronts at street level

A store is now flats over a shop, the commonest building in Stockholm's inner city.

- `store` joins the storey grid and the residential window modules.
- The ornament's `shopfront` takes the ground row's place.
- Its upper floors light like homes. Display glass glows from a shader constant
  (`SHOP_LIGHT`, `SHOP_GLOW`), whatever material the wall is batched in.
- Residential blocks, commercial and some offices get shopfronts by chance: 35% of
  four-storey-plus stone-city blocks, 60% of commercial.
- A shopfront runs along the door's wall, and along the other long walls half the time.

**Three schemes.**

- **Bays.** One display window under each column of windows, so a pier stands under the
  wall between the windows above, as on a real shopfront. Each has a stall riser, a
  transom bar and a mullion when wide.
- **Glazed.** Nearly continuous glass with slim mullions.
- **Arched.** Round heads, a stone archivolt and an optional keystone.

**Over the glass, from the top of the storey down** (`shopfrontLevels`): the belt course,
the fascia in a colour from `SIGN_PALETTE`, and lettering. The fascia is the same colour
as the shop's awnings.

**Behind the glass:** shelves of goods from the shared noise, per bay.

**Bays and the door.** Bays the door zone reaches are left out, and the shop door gets a
transom up to the glass. `solveShopfrontBays` is the CPU twin of the shader's bay test.
It places the awnings, and the tests use it.

**Minimum storey.** A shopfront needs a storey of at least 3.1m (`minStorey`). That fits
an at-grade door, a transom over it, the fascia and the belt course. On an explicit 3m
floor the fascia landed across the door top, so such a building has no shopfront.

**A one-storey shop** has no window row to take columns from. OMT's flat 5m default is
most of them. Its wall now keeps its columns (`solveFacadeColumns`) for the bays.

**`shop=*` is now always a store.** `getFacadeFamily` matched the tag's value against a
word list, so `shop=clothes` and `shop=hairdresser` were plain residential.

## Doors

**Stoops** (`doorstep.ts`). A residential door gets one to three risers, by period:

- the step becomes a `stair` with a 0.75m landing and 0.3m treads;
- the door is raised onto it. A stoop in front of a door at grade hid the bottom half
  metre of the door;
- if the stoop would run into a neighbour or water, it falls back to a single step before
  giving up;
- a shop door gets a landing at grade.

**Door assembly** (`resolveDoorOrnament`). The door can get:

- a portal frame;
- a square or arched fanlight;
- a little cornice over it;
- a lamp over that, lit at night;
- or a slab canopy.

Each is tried richest first and pared back until it fits under the next window row, the
belt course or the fascia. `doorZone()` is that whole assembly. The shader drops any
window cell it overlaps, as it already did for the door alone, so a fanlight never cuts
a window in half.

**Door leaf.** It has a lock rail and a kick plate.

## Rendering

**Attribute budget.** The facade program binds position, uv and the instance matrix's
four columns. WebGL2 guarantees 16 attribute slots, and the program used 15. To make room:

- `aGridOrigin` and `aGridCount` are one `aGrid`;
- `aWallSize` became `aWallShape`, which carries the cornice and plinth heights;
- one new `aOrnament` carries the feature bits, trim tone, ground storey top, and
  shopfront scheme plus sign swatch.

The count stays at nine attributes and 15 slots. `aOrnament` is a `flat` varying: its
`.x` is a bitfield. three r185 compiles every ShaderMaterial as GLSL ES 3.00, so integer
bit ops are available.

**Shader constants.** They are generated from the TypeScript ones: the bits, the metrics,
and the wall overlaps, which moved to `facadeQuad.ts`. The shader used to carry a
hand-copied `4.0` for the base sink.

**Aliasing.** Window cells are now centred on their window, so a surround or pilaster
past the opening still belongs to its own cell. Detail finer than a few centimetres
fades to the tone it averages to (`fine`) before it can alias: glazing bars, balusters,
joints and dentils.

**New instanced draws**, one each:

- stoops, per step count, with a handrail down each side;
- door canopies;
- awnings, which are now sloped and striped, coloured per shop through `instanceColor`,
  and hung over each display bay as well as the door.

Awnings are capped at 96, taken nearest-first.

## Trade-offs and things left undone

- **Shopfront placement.** Shopfronts come from the family and a roll, not from the map's
  storefront POIs. Neon signs already match POIs to walls; doing the same for shopfronts
  would put shops where OSM has them.
- **Neon signs** still hang at 5.6m. Over a shopfront's fascia that is the first floor's
  wall, sometimes over its windows. They are matched to walls without the facade records,
  so they cannot see where those windows are.
- **Stoops, canopies and awnings have no colliders**, as the doorstep had none. A walker
  passes through a three-step stoop.
- **No balconies with depth.** Slab blocks would gain most from them.
- **Shader cost.** The facade shader does more per pixel: decoding bits, a few bands, two
  more noise taps on shop glass only. It is unmeasured on a real GPU. Every figure we have
  is SwiftShader.
- **The `store` profile no longer has big windows, a 0.95 lit ratio or extra glow.** Those
  were for the old above-the-door "shopfront". Its tests now assert the shop storey
  instead.

## Verification

```
pnpm lint       # clean
pnpm typecheck  # clean
pnpm test       # 178 files, 2226 tests
pnpm test:e2e   # 29 passed, 1 failed; the failure passes alone (below)
```

The e2e ran with `NACKA_E2E_CHROMIUM=/opt/pw-browsers/chromium` because this sandbox
ships its own Chromium. The one failure was `app-smoke`, the suite's first spec. On a cold
dev server, the WAKE UP start screen had not gone 5s after `x` was pressed. Re-run alone
on this branch, it passed in 18.9s.

Visual checks with a throwaway preview page (not committed). It renders synthetic streets
through `createThreeWorld` under SwiftShader at 13:00, 15:00 and 22:00:

- stone-city blocks;
- a falu-red villa row;
- a 5m shop pavilion;
- an office with a glazed front;
- a restaurant with bay awnings;
- a distant view, which showed no shimmer.

## Follow-ups

- Match storefront POIs to facade walls, and drive both the shopfront and the neon sign's
  height from that.
- Colliders for stoops.
- Balconies as instanced geometry on slab and tower blocks.
- Measure the facade shader on a real GPU.
