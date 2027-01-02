# Facades

Facade layout, shopfronts and ornament. Part of the [backlog](README.md); anything
finished moves to [`progress/`](../progress/README.md) and gets a `logs/` entry.

From `logs/2026-11-01-stoops-off-the-carriageway.md`
and the four logs before it:

- **Canopies, awnings and balconies have nothing to stand on or bump into.** All three
  are overhead, so only a jump or a wall climb meets them, and both pass through.
  Stoops are stood on (`doorstepSurfaceAt`), but a stoop's side does not stop a walker,
  who steps up onto it as onto a kerb.
- **The drawn road is wider than the real one.** The provider widens every class past
  OSM's lanes for driving, so in an old-town lane the road covers the pavement and the
  doorsteps that stood on it go too. The tiles carry no per-way width or lane count, so
  giving them back means narrowing a street where buildings stand close on both sides.
- **The ornament bitfield is full.** `ORNAMENT_BITS.signBoard` is bit 23, the last a
  float32 carries exactly. What a wall is made of and painted in goes in `aFacadeParams.w`
  instead (`packFinish` in `facadeFinish.ts`), which has three bits left.
- **A shop in a storey under 2.85m** still gets its shop door and its neon above the
  ground storey, but no display glass. Real ones are rare; a 2.8m floor is a tagging
  artefact as often as not.
- **Measure the facade shader on a real GPU.** It does more per pixel than before, and since
  2026-12-27 it draws every building in sight
  ([log](../logs/2026-12-27-one-facade-from-the-haze-in.md)). Every
  figure so far is SwiftShader. Since 2026-11-29 so does the skyline under Matched, and
  both discard pixels over the fade band between them (`lodFade.ts`). On 2026-12-01 the
  facade shader added a 55 m distance LOD skipping fine procedural ornament and unlit-window
  noise lookups, and Performance moved to Distant buildings Simple and Full facades Near.
  On 2026-12-02 `Simple` and `Matched` skylines were unified onto `solveBaseFacadeGrid`
  with edge-cell context upgrade, smooth `detailFade`, Bayer phase decorrelation against the
  retro pass, `WALL_OUTWARD_STANDOFF` subtraction, instanced `withLodFade`, and roof-slit
  closure.
- **Dirt and rain on housefronts are off for now** (leonel, 2026-12-27): `WEATHERED_FACADES` in
  `render/wear.ts` brings them back ([log](../logs/2026-12-27-one-shadow-a-building.md)).
- **Wear has only been looked at in Stockholm, and its cost not on a phone.** Walls, roofs, props
  (`render/wear.ts`) and the ground (`render/groundWear.ts`) have been photographed in fair weather
  and rain; the ground by night too. Unchecked: walls at night, the PS2 look, other regions. In
  software rendering it is a few hundredths of a frame, and at a low automatic quality, where the
  phone runs, none of it is drawn.
- **Second colours, brick and shutters are unmeasured on a phone** (2027-01-02,
  [log](../logs/2027-01-02-painted-fronts.md)). In software rendering the walls cost what
  they did, give or take the noise. Not looked at: night, rain, the PS2 look, and the
  desert, tropical, East Asian and North American mixes.
