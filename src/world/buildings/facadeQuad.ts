/**
 * How a facade wall's drawn quad relates to the wall it stands for. Its own module so
 * the renderer that builds the quads and the shader that paints them (buildingFacade.ts)
 * read the same numbers: the shader used to carry a hand-copied `4.0` for the base sink.
 */
/**
 * A facade wall is a zero-thickness plane sitting exactly on its footprint edge, so
 * anything that meets it edge-on leaves a visible slit. Each wall is therefore *drawn*
 * slightly larger than the geometry it represents, in three directions:
 *
 * - `WALL_TOP_OVERLAP` clears the roof cap, which floats `capLift` (up to 0.047m, see
 *   roofStyle.ts) above `building.height` to avoid z-fighting with the box fallback's
 *   top face. That lift used to be a hairline gap you could see into the building
 *   through, running the full perimeter of every building in the city.
 * - `WALL_CORNER_OVERLAP` makes adjacent walls overlap at each footprint corner instead
 *   of meeting exactly, so no rounding disagreement between two edges can open a seam
 *   at a grazing angle.
 * - `WALL_BASE_SINK` extends the wall below y=0. Landuse polygons extrude into solid
 *   terrain up to 3.6m tall (parkExtrusionHeight), and buildings inside one would
 *   otherwise start at y=0, well below the ground actually visible around them.
 *
 * Only the drawn quad grows. The window grid is solved against the wall's true size
 * (see facadeRecords/solveFacadeLayout) and is re-anchored below so it lands in exactly
 * the same place on the building either way.
 */
export const WALL_TOP_OVERLAP = 0.08;
export const WALL_CORNER_OVERLAP = 0.06;
export const WALL_BASE_SINK = 4;
/**
 * How far the plane is pushed out along its own outward normal.
 *
 * Terraces and courtyard blocks in OSM share footprint edges, and two buildings sharing
 * an edge produce two facade planes at exactly the same place in the world — the one
 * coplanar case no draw order or depth bias can resolve, because both surfaces are
 * equally correct. Stepping each wall out along *its own* normal separates the pair by
 * twice this, and since the two normals point opposite ways each building keeps the wall
 * on its own side. Small enough to be invisible at a corner, where WALL_CORNER_OVERLAP
 * already covers the extra couple of centimetres.
 */
export const WALL_OUTWARD_STANDOFF = 0.015;
