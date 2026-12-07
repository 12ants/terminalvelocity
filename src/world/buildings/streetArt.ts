/**
 * Street-level murals on building walls, painted from src/assets/art/art_deer.webp.
 *
 * Placement is solved once per wall alongside facade records (facadeRecords.ts) so
 * rebuilds allocate nothing per wall, and drawn as one instanced mesh by facadeRenderer.ts.
 * The texture is loaded once for the session and shared across rebuilds (like adPosters.ts),
 * safely no-oping when no DOM Image is available (Node builds, unit tests).
 */
import * as THREE from 'three';
import { doorZone, ornamentUnit } from './facadeOrnament';
import type { TerminalVelocityFacadeWall } from './facadeRecords';

export interface StreetArtRecord {
  /** Centre along the wall from its start, metres. */
  centerX: number;
  /** Bottom edge above the wall's base (`wall.centerY - wall.height / 2`), metres. */
  bottomY: number;
  /** Width and height of the square mural, metres. */
  size: number;
}

/** Share of eligible street-level walls that carry the deer mural. */
export const STREET_ART_CHANCE = 0.13;
export const STREET_ART_MIN_SIZE = 2.0;
export const STREET_ART_MAX_SIZE = 2.7;

const MIN_WALL_WIDTH = 3.2;
const MIN_WALL_HEIGHT = 3.2;
const EDGE_MARGIN = 0.4;
const DOOR_MARGIN = 0.35;
const TOP_MARGIN = 0.4;
/** Slight lift over the higher end of the mural's ground line so neither bottom corner
 * clips into the pavement on a sloped street. */
const STREET_LEVEL_LIFT = 0.14;
/** Steeper than this along the wall and a square mural floats off the downhill side. */
const MAX_GROUND_SLOPE = 0.35;

/**
 * Decides whether a wall carries street-level deer art and where it sits. Pure and
 * deterministic in `(buildingId, wallIndex, wall)`. Returns null for party walls,
 * shopfronts, steep slopes, walls too small, or walls whose door leaves no clear span.
 */
export function resolveStreetArt(
  buildingId: string,
  wallIndex: number,
  wall: Pick<
    TerminalVelocityFacadeWall,
    'width' | 'height' | 'shared' | 'ornament' | 'door' | 'doorOrnament' | 'ground'
  >,
): StreetArtRecord | null {
  if (wall.shared) return null;
  if (wall.ornament?.shopfront) return null;
  if (wall.width < MIN_WALL_WIDTH || wall.height < MIN_WALL_HEIGHT) return null;

  const slope = wall.ground ? (wall.ground.end - wall.ground.start) / wall.width : 0;
  if (Math.abs(slope) > MAX_GROUND_SLOPE) return null;

  const key = `${buildingId}:street-art:${wallIndex}`;
  if (ornamentUnit(`${key}:show`) >= STREET_ART_CHANCE) return null;

  const spans: Array<{ start: number; end: number }> = [];
  const lo = EDGE_MARGIN;
  const hi = wall.width - EDGE_MARGIN;
  if (wall.door) {
    const zone = doorZone(wall.door, wall.doorOrnament?.bits ?? 0, wall.ornament ?? { groundTop: 0 });
    const doorMin = wall.door.centerX - zone.half - DOOR_MARGIN;
    const doorMax = wall.door.centerX + zone.half + DOOR_MARGIN;
    if (doorMin - lo >= STREET_ART_MIN_SIZE) spans.push({ start: lo, end: doorMin });
    if (hi - doorMax >= STREET_ART_MIN_SIZE) spans.push({ start: doorMax, end: hi });
  } else if (hi - lo >= STREET_ART_MIN_SIZE) {
    spans.push({ start: lo, end: hi });
  }
  if (spans.length === 0) return null;

  const span = spans.length === 1
    ? spans[0]
    : spans[Math.floor(ornamentUnit(`${key}:span`) * spans.length)];
  const spanWidth = span.end - span.start;
  const desired = STREET_ART_MIN_SIZE + ornamentUnit(`${key}:size`) * (STREET_ART_MAX_SIZE - STREET_ART_MIN_SIZE);
  const maxByHeight = wall.height - TOP_MARGIN - STREET_LEVEL_LIFT;
  const size = Math.min(desired, spanWidth, maxByHeight);
  if (size < STREET_ART_MIN_SIZE) return null;

  const slack = spanWidth - size;
  const centerX = span.start + size / 2 + ornamentUnit(`${key}:pos`) * slack;

  const groundAt = (x: number) => (wall.ground
    ? wall.ground.start + (wall.ground.end - wall.ground.start) * (x / wall.width)
    : 0);
  const groundHigh = Math.max(groundAt(centerX - size / 2), groundAt(centerX + size / 2));
  const bottomY = groundHigh + STREET_LEVEL_LIFT;
  if (bottomY + size > wall.height - TOP_MARGIN) return null;

  return { centerX, bottomY, size };
}

const DEER_ART_URL = new URL('../../assets/art/art_deer.webp', import.meta.url).href;

let sharedTexture: THREE.Texture | null = null;
let loading = false;
const waiting = new Set<(texture: THREE.Texture) => void>();

/**
 * Calls `ready` with the shared deer street-art texture once loaded (immediately on
 * subsequent rebuilds). Returns a cancel callback for a renderer disposed mid-load.
 * No-ops without a DOM Image so Node builds and tests never fail.
 */
export function whenStreetArtTextureReady(ready: (texture: THREE.Texture) => void): () => void {
  if (sharedTexture) {
    ready(sharedTexture);
    return () => {};
  }
  waiting.add(ready);
  if (!loading && typeof Image !== 'undefined') {
    loading = true;
    const image = new Image();
    image.decoding = 'async';
    image.onload = () => {
      const texture = new THREE.Texture(image);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = 4;
      texture.needsUpdate = true;
      texture.name = 'world:street-art-deer';
      sharedTexture = texture;
      for (const callback of waiting) callback(texture);
      waiting.clear();
    };
    image.onerror = () => {
      loading = false;
    };
    image.src = DEER_ART_URL;
  }
  return () => { waiting.delete(ready); };
}
