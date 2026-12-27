/**
 * Free-standing advertising boards, each lit from behind with one of eight retro ads
 * (adPosters.ts). By day a poster at the roadside; at night the brightest thing on the
 * street, throwing the poster's colour onto the pavement round it, in a town where nearly
 * every window has gone dark. Until the posters have loaded a board shows the word it
 * said before them, "no", in black on its lit colour.
 *
 * Placed at random along the streets, the way the furniture generators place theirs
 * (mailboxes.ts), but at a random spacing and on a random kerb rather than a steady
 * round: an advertising board is wherever someone sold the pitch. Random means seeded
 * per road, so a stream or a quality change never moves one while the player watches.
 *
 * The face is one instanced quad sampling one shared poster atlas by a per-instance cell
 * index, so every board in the build is still one draw. The glow round the board is a
 * second additive quad, nothing at all by day. The light it throws is a pool in the lamp
 * light map (lampLightMap.ts's noSignSpillSources), not a real light: the forward
 * renderer costs every lit fragment in the scene per real light.
 */
import * as THREE from 'three';

import { getRoadFamily } from '@/world/roads/roadStyle';
import { isInAnyWater, isPavementClear, isPointOnAnyRoad } from '@/world/roads/roadClearance';
import { LAMP_HALO_RENDER_ORDER } from './lampHalos';
import { PavementOccupancy } from './pavementOccupancy';
import {
  AD_ATLAS_COLUMNS, AD_ATLAS_PADDING, AD_ATLAS_ROWS, AD_CELL_HEIGHT, AD_CELL_WIDTH, AD_POSTERS, whenAdAtlasReady,
} from './adPosters';
import { signFlicker, GLSL_LIGHT_FLICKER, packFlickerAttributes, type FlickerSpec } from '@/world/render/lightFlicker';
import type { WorldArea, WorldBuilding, WorldRoad } from '@/world/types';
import { withWear } from '@/world/render/wear';

export interface NoSignPlacement {
  /** Stable prop id matching registerWorldProps.ts, assigned when the street layer finalizes boards. */
  id?: string;
  x: number;
  z: number;
  /** Height of the surface the post stands on — see BusStopPlacement's own `y`. */
  y?: number;
  /** Yaw (radians) of the face's normal: toward the carriageway, so the traffic it is
   * sold to reads it head on. The back says the same thing. */
  yaw: number;
  /** The lit face's colour: its poster's own, for the glow and the pool it throws. */
  color: number;
  /** Which of AD_POSTERS the board carries. */
  poster: number;
  /** 0..1, stable per board. */
  seed: number;
  /** Its flicker, one object that all the light it throws goes by, so that breaking the board
   * (FlickerSpec.brokenAt) reaches every part of it. By its seed without: see signFlicker. */
  flicker?: FlickerSpec;
}

/** The board, metres: a portrait panel between two pillars, its lower edge clear of a
 * head. 3:4, the posters' own shape, so none is stretched or cropped. */
const NO_SIGN_WIDTH = 3;
const NO_SIGN_HEIGHT = 4;
const NO_SIGN_BOTTOM = 1;
/** The dark frame round the lit face, on each side, as a share of the face's height. */
const FRAME_MARGIN = 0.04;
const FRAME_DEPTH = 0.15;
/** Two pillars, one at each end of the board, rather than one post behind its middle: the
 * board hangs between them like a gantry, and a lit face has no pole across it. */
const POST_RADIUS = 0.1;

/** Mean metres between boards along a road, and how far either way a gap may stray from
 * it: a board every so often, never a row of them. */
const NO_SIGN_SPACING = 42;
const SPACING_SPREAD = 0.45;
/** Clearance beyond the paved edge before the post: further back than a post box, as
 * the panel overhangs the post a metre and more either way. */
const NO_SIGN_SETBACK = 2.6;
/** Roads shorter than this carry none: a board on a stub of a service way is litter. */
const MIN_ROAD_LENGTH = 90;
/** Two boards closer than this along any streets read as a cluster, not as the town. */
const MIN_SEPARATION = 120;
/** The pavement the post takes, and how tall the board stands under a tree's crown. */
export const NO_SIGN_FOOTPRINT = 0.5;
export const NO_SIGN_TOP = NO_SIGN_BOTTOM + NO_SIGN_HEIGHT * (1 + FRAME_MARGIN * 2);

/** Height above its ground of a board's lit face: where its light comes from. */
export const NO_SIGN_LIGHT_HEIGHT = NO_SIGN_BOTTOM + (NO_SIGN_HEIGHT * (1 + FRAME_MARGIN * 2)) / 2;

/** The board as drawn, in its own frame (x across the face, z along its normal), for the
 * collision frame that has to stand where the steel does (propProfiles.ts). */
const FRAME_WIDTH = NO_SIGN_WIDTH + FRAME_MARGIN * 2 * NO_SIGN_HEIGHT;
const FRAME_HEIGHT = NO_SIGN_HEIGHT * (1 + FRAME_MARGIN * 2);
export const NO_SIGN_SHAPE = {
  frameWidth: FRAME_WIDTH,
  frameHeight: FRAME_HEIGHT,
  frameBottom: NO_SIGN_BOTTOM,
  frameDepth: FRAME_DEPTH,
  pillarOffset: FRAME_WIDTH / 2 + POST_RADIUS,
  pillarRadius: POST_RADIUS,
  pillarHeight: NO_SIGN_BOTTOM + FRAME_HEIGHT,
} as const;

function roadLength(road: WorldRoad): number {
  let total = 0;
  for (let index = 0; index < road.points.length - 1; index += 1) {
    const a = road.points[index];
    const b = road.points[index + 1];
    total += Math.hypot(b.x - a.x, b.z - a.z);
  }
  return total;
}

/** A small seeded generator (mulberry32): the same road gives the same boards. */
function seededRandom(seed: number): () => number {
  let state = seed | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashString(text: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash | 0;
}

/** Whether a board whose panel runs along (dirX, dirZ) has clear ground at (x, z). */
function canStand(
  x: number, z: number, dirX: number, dirZ: number,
  roads: WorldRoad[], occupancy: PavementOccupancy, buildings: WorldBuilding[], water: readonly WorldArea[],
): boolean {
  // Both pillars stand outside the panel's ends, so they must be on clear pavement too.
  const halfPanel = NO_SIGN_WIDTH / 2 + 0.45;
  const clear = (px: number, pz: number) => isPavementClear(px, pz, roads, 0.4, buildings)
    && !isInAnyWater(px, pz, water);
  return clear(x, z)
    && clear(x + dirX * halfPanel, z + dirZ * halfPanel) && clear(x - dirX * halfPanel, z - dirZ * halfPanel)
    && occupancy.isClear(x, z, NO_SIGN_FOOTPRINT, NO_SIGN_TOP);
}

/**
 * Those of the boards the player has seen that can still stand where they did, taking their
 * place in `occupancy`: a road still beside them, and no house, water or surveyed thing that
 * has come in with more of the map on the spot. generateNoSigns fills in round them, so what
 * the map brings later adds boards and never moves one.
 */
export function noSignsStillStanding(
  seen: readonly NoSignPlacement[],
  roads: WorldRoad[],
  occupancy: PavementOccupancy,
  buildings: WorldBuilding[] = [],
  water: readonly WorldArea[] = [],
): NoSignPlacement[] {
  return seen.filter((sign) => {
    // The panel runs across its normal.
    if (!canStand(sign.x, sign.z, Math.cos(sign.yaw), -Math.sin(sign.yaw), roads, occupancy, buildings, water)) return false;
    if (!isPointOnAnyRoad(sign.x, sign.z, roads, NO_SIGN_SETBACK + 0.5)) return false;
    occupancy.occupy(sign.x, sign.z, NO_SIGN_FOOTPRINT, 'billboard', { owner: sign, top: NO_SIGN_TOP });
    return true;
  });
}

/**
 * Walks every carriageway long enough and drops a board at a random interval round
 * NO_SIGN_SPACING, on a random kerb. A board keeps out of whatever already stands there
 * (`occupancy`), MIN_SEPARATION from any other board, off every road and out of every
 * building (its post, and both ends of its panel), out of the water, and off any stretch
 * `isLifted` says is in the air: a board beside a bridge ramp stood under the road.
 * Motorways carry none: nothing in this town is sold to a car at speed.
 */
export function generateNoSigns(
  roads: WorldRoad[],
  occupancy: PavementOccupancy = new PavementOccupancy(),
  buildings: WorldBuilding[] = [],
  water: readonly WorldArea[] = [],
  isLifted: (road: WorldRoad, distanceAlong: number) => boolean = () => false,
): NoSignPlacement[] {
  const signs: NoSignPlacement[] = [];
  for (const road of roads) {
    const family = getRoadFamily(road.kind);
    if (family === 'path' || road.kind === 'motorway' || road.kind === 'motorway_link') continue;
    if (road.structure === 'bridge' || road.structure === 'tunnel') continue;
    if (road.points.length < 2) continue;
    if (roadLength(road) < MIN_ROAD_LENGTH) continue;
    const random = seededRandom(hashString(road.id));
    const offset = road.width / 2 + NO_SIGN_SETBACK;
    const nextGap = () => NO_SIGN_SPACING * (1 - SPACING_SPREAD + random() * SPACING_SPREAD * 2);
    // The first board somewhere in the first gap, not a whole gap in: a short street
    // still gets its chance.
    let untilNext = nextGap() * random();
    let alongRoad = 0;
    for (let index = 0; index < road.points.length - 1; index += 1) {
      const a = road.points[index];
      const b = road.points[index + 1];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const segmentLength = Math.hypot(dx, dz);
      if (segmentLength < 1e-6) continue;
      const dirX = dx / segmentLength;
      const dirZ = dz / segmentLength;
      const normalX = -dirZ;
      const normalZ = dirX;
      let traveled = 0;
      while (segmentLength - traveled >= untilNext) {
        traveled += untilNext;
        untilNext = nextGap();
        const side = random() < 0.5 ? 1 : -1;
        const seed = random();
        // One draw, as the colour was before posters, so every board stays where it stood.
        const poster = Math.min(AD_POSTERS.length - 1, Math.floor(random() * AD_POSTERS.length));
        const color = AD_POSTERS[poster].color;
        const x = a.x + dirX * traveled + normalX * offset * side;
        const z = a.z + dirZ * traveled + normalZ * offset * side;
        if (isLifted(road, alongRoad + traveled)) continue;
        if (!canStand(x, z, dirX, dirZ, roads, occupancy, buildings, water)) continue;
        if (occupancy.hasKindWithin(x, z, 'billboard', MIN_SEPARATION)) continue;
        // Facing back across the kerb it stands on, at the road.
        const sign: NoSignPlacement = { x, z, yaw: Math.atan2(-normalX * side, -normalZ * side), color, poster, seed };
        signs.push(sign);
        occupancy.occupy(x, z, NO_SIGN_FOOTPRINT, 'billboard', { owner: sign, top: NO_SIGN_TOP });
      }
      untilNext -= segmentLength - traveled;
      alongRoad += segmentLength;
    }
  }
  return signs;
}

const glslFloat = (value: number) => value.toFixed(4);

/** One atlas cell in pixels, padding included (adPosters.ts lays the atlas out). */
const ATLAS_CELL_PX = { x: AD_CELL_WIDTH + AD_ATLAS_PADDING * 2, y: AD_CELL_HEIGHT + AD_ATLAS_PADDING * 2 };

/** What a broken board's face shows of its poster, against one that is only switched off. */
const BROKEN_FACE = 0.35;
/** How far past its own colours a lit face is driven, bare and with its poster. At 1.6 a poster's
 * pale parts burnt out to white and the board outshone the street lamps beside it. */
const FACE_LIT = { bare: 1.2, printed: 0.72 } as const;
/** The light in the air round a lit board. */
const GLOW_STRENGTH = 0.32;

const FACE_VERTEX_SHADER = `
  attribute vec3 aSignColor;
  attribute float aPoster;
  attribute float aLit;
  attribute vec2 aFlicker;
  uniform float uTime;
  varying vec2 vSignUv;
  varying vec3 vSignColor;
  varying float vPoster;
  varying float vFogDepth;
  varying float vLit;
  varying float vFlicker;

  #include <common>
  #include <logdepthbuf_pars_vertex>
  ${GLSL_LIGHT_FLICKER}

  void main() {
    vSignUv = uv;
    vSignColor = aSignColor;
    vPoster = aPoster;
    vLit = aLit;
    vFlicker = lightFlicker(uTime, aFlicker.x, aFlicker.y);
    #include <begin_vertex>
    #include <project_vertex>
    vFogDepth = -mvPosition.z;
    #include <logdepthbuf_vertex>
  }
`;

/**
 * The face. In panel units (the face's height is 1), x runs across, y up, the origin in
 * the middle. The quad is the frame's size; the lit face is the inner rectangle, and the
 * word sits in its middle as a lowercase "n" (two stems under a half ring) and "o" (a
 * ring), each a signed distance antialiased over its own pixel footprint.
 */
const FACE_FRAGMENT_SHADER = `
  uniform float uNight;
  uniform float uTime;
  uniform vec3 uDaylight;
  uniform float fogDensity;
  uniform vec3 fogColor;
  uniform sampler2D uPosters;
  uniform float uPosterReady;

  varying vec2 vSignUv;
  varying vec3 vSignColor;
  varying float vPoster;
  varying float vFogDepth;
  varying float vLit;
  varying float vFlicker;

  #include <common>
  #include <logdepthbuf_pars_fragment>

  float signBox(vec2 p, vec2 halfSize) {
    vec2 d = abs(p) - halfSize;
    return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
  }

  float signRing(vec2 p, float radius, float halfWidth) {
    return abs(length(p) - radius) - halfWidth;
  }

  void main() {
    const float ASPECT = ${glslFloat(NO_SIGN_WIDTH / NO_SIGN_HEIGHT)};
    const float MARGIN = ${glslFloat(FRAME_MARGIN)};
    vec2 p = (vSignUv - 0.5) * vec2(ASPECT + MARGIN * 2.0, 1.0 + MARGIN * 2.0);
    float face = step(signBox(p, vec2(ASPECT * 0.5, 0.5)), 0.0);

    // The word, centred: x-height 0.44, stroke 0.09.
    const float STROKE = 0.09;
    const float XH = 0.22;
    vec2 q = p + vec2(0.03, 0.0);
    // n: two stems from the baseline up to where its arch springs, and the arch's top half.
    vec2 nc = q - vec2(-0.2, 0.0);
    float archCentre = XH - 0.15;
    float stems = min(
      signBox(nc - vec2(-0.15 + STROKE * 0.5, (archCentre - XH) * 0.5), vec2(STROKE * 0.5, (archCentre + XH) * 0.5)),
      signBox(nc - vec2(0.15 - STROKE * 0.5, (archCentre - XH) * 0.5), vec2(STROKE * 0.5, (archCentre + XH) * 0.5))
    );
    float arch = max(signRing(nc - vec2(0.0, archCentre), 0.15 - STROKE * 0.5, STROKE * 0.5), archCentre - nc.y);
    // o: a ring the x-height tall.
    float o = signRing(q - vec2(0.2, 0.0), XH - STROKE * 0.5, STROKE * 0.5);
    float glyph = min(min(stems, arch), o);
    float aa = max(length(fwidth(p)), 1e-4);
    float ink = (1.0 - smoothstep(-aa, aa, glyph)) * face * (1.0 - uPosterReady);

    // The poster: the face's own 0..1 square mapped into its cell of the atlas, whose
    // canvas rows run down while texture v runs up.
    vec2 faceUv = clamp(vec2(p.x / ASPECT + 0.5, p.y + 0.5), 0.0, 1.0);
    // Rounded first: a flat varying still reaches the fragment as 3.99999 or 4.00001, and
    // mod() of the low one puts poster 4 in a column off the atlas's right edge.
    float index = floor(vPoster + 0.5);
    float row = floor((index + 0.5) / ${glslFloat(AD_ATLAS_COLUMNS)});
    float column = index - row * ${glslFloat(AD_ATLAS_COLUMNS)};
    vec2 cellPx = vec2(${glslFloat(ATLAS_CELL_PX.x)}, ${glslFloat(ATLAS_CELL_PX.y)});
    vec2 posterPx = cellPx - ${glslFloat(AD_ATLAS_PADDING * 2)};
    vec2 atlasPx = vec2(
      column * cellPx.x + ${glslFloat(AD_ATLAS_PADDING)} + faceUv.x * posterPx.x,
      row * cellPx.y + ${glslFloat(AD_ATLAS_PADDING)} + (1.0 - faceUv.y) * posterPx.y
    );
    vec2 atlasUv = vec2(atlasPx.x / (cellPx.x * ${glslFloat(AD_ATLAS_COLUMNS)}), 1.0 - atlasPx.y / (cellPx.y * ${glslFloat(AD_ATLAS_ROWS)}));
    vec3 poster = texture2D(uPosters, atlasUv).rgb;

    // Lit from behind: a flat panel by day, driven to FACE_LIT by night. vLit falls below 1
    // only on a broken board: its backlight goes with it, and its face ends up darker than one
    // merely unlit, by day too, or a dead board looked like one waiting for the evening. A
    // semi-broken backlight flickers between lit and unlit.
    float flicker = vFlicker;
    float night = uNight * vLit * flicker;
    float whole = mix(${glslFloat(BROKEN_FACE)}, 1.0, vLit);
    vec3 bare = vSignColor * mix((0.9 * uDaylight + 0.15) * whole, vec3(${glslFloat(FACE_LIT.bare)}), night);
    vec3 printed = poster * mix((0.95 * uDaylight + 0.1) * whole, vec3(${glslFloat(FACE_LIT.printed)}), night);
    vec3 lit = mix(bare, printed, uPosterReady);
    vec3 frame = vec3(0.05, 0.05, 0.055) * uDaylight;
    vec3 color = mix(frame, lit, face);
    color = mix(color, vec3(0.012), ink);
    gl_FragColor = vec4(color, 1.0);

    #include <logdepthbuf_fragment>
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    // Last, as every surface's: the colour comes graded (skyFog.ts), so the haze a lit
    // board fades into is never brighter than the sky behind it.
    gl_FragColor.rgb = mix(fogColor, gl_FragColor.rgb, exp(-fogDensity * fogDensity * vFogDepth * vFogDepth));
  }
`;

const GLOW_VERTEX_SHADER = `
  attribute vec3 aSignColor;
  attribute float aLit;
  attribute vec2 aFlicker;
  uniform float uTime;
  varying vec2 vGlowUv;
  varying vec3 vSignColor;
  varying float vFogDepth;
  varying float vLit;
  varying float vFlicker;

  #include <common>
  #include <logdepthbuf_pars_vertex>
  ${GLSL_LIGHT_FLICKER}

  void main() {
    vGlowUv = uv;
    vSignColor = aSignColor;
    vLit = aLit;
    vFlicker = lightFlicker(uTime, aFlicker.x, aFlicker.y);
    if (aLit <= 0.001) {
      vFogDepth = 0.0;
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
    #include <begin_vertex>
    #include <project_vertex>
    vFogDepth = -mvPosition.z;
    #include <logdepthbuf_vertex>
  }
`;

/** How much larger than the board its glow quad is, across and up. */
const GLOW_SPREAD = 0.6;

/** The light round a board at night: falling off from the frame's edge outward, and
 * nothing over the board itself, which draws its own light and in front of which a glow
 * quad in its own plane could only fight it for depth. */
const GLOW_FRAGMENT_SHADER = `
  uniform float uNight;
  uniform float uTime;
  uniform float fogDensity;

  varying vec2 vGlowUv;
  varying vec3 vSignColor;
  varying float vFogDepth;
  varying float vLit;
  varying float vFlicker;

  #include <common>
  #include <logdepthbuf_pars_fragment>

  void main() {
    const float ASPECT = ${glslFloat(NO_SIGN_WIDTH / NO_SIGN_HEIGHT)};
    const float SPREAD = ${glslFloat(GLOW_SPREAD)};
    const float MARGIN = ${glslFloat(FRAME_MARGIN)};
    vec2 p = (vGlowUv - 0.5) * vec2(ASPECT + MARGIN * 2.0, 1.0 + MARGIN * 2.0) * SPREAD;
    vec2 d = abs(p) - vec2(ASPECT * 0.5 + MARGIN, 0.5 + MARGIN);
    float outside = length(max(d, 0.0));
    float inside = step(max(d.x, d.y), 0.0);
    float glow = exp(-outside * 3.2) * (1.0 - inside);
    // Faded out to the quad's own edge, so its rim never shows.
    vec2 edge = abs(vGlowUv - 0.5) * 2.0;
    glow *= 1.0 - smoothstep(0.75, 1.0, max(edge.x, edge.y));
    float flicker = vFlicker;
    float transmit = exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
    gl_FragColor = vec4(vSignColor * glow * ${glslFloat(GLOW_STRENGTH)} * uNight * vLit * flicker * transmit, 1.0);

    #include <logdepthbuf_fragment>
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/** A built batch of boards plus their drive by the hour and flicker clock. */
export interface NoSignBatch {
  group: THREE.Group;
  /** `nightFactor` (0..1) brings the faces and their glow up at dusk. */
  update(nightFactor: number): void;
  /** Advances the flicker clock for every board's faces and surround glow. */
  setTime(timeSeconds: number): void;
  /** How much is left of a board that is broken, 0..1: its backlight, its surround glow, and
   * how dark its face is. Below 1 its own flicker stops, so that what is given is what shows. */
  setLevel(index: number, level: number): void;
}

/** Ambient the frame and the unlit face are shaded by at noon and at midnight. */
const DAYLIGHT_DAY = 1;
const DAYLIGHT_NIGHT = 0.25;

export function createNoSigns(signs: readonly NoSignPlacement[]): NoSignBatch {
  const group = new THREE.Group();
  group.name = 'world:no-signs';
  if (!signs.length) return { group, update: () => {}, setTime: () => {}, setLevel: () => {} };

  const colors = new Float32Array(signs.length * 3);
  const color = new THREE.Color();
  signs.forEach((sign, index) => {
    color.setHex(sign.color);
    colors.set([color.r, color.g, color.b], index * 3);
  });

  const matrix = new THREE.Matrix4();
  const rotation = new THREE.Quaternion();
  const position = new THREE.Vector3();
  const scale = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const forward = new THREE.Vector3();
  // Every mesh holds a board's instances side by side (slotOf): the layout its physics prop
  // is read back from (registerWorldProps.ts), so a knocked board takes its pillars along.
  const place = (
    mesh: THREE.InstancedMesh, lift: number, size: THREE.Vector3, along = 0, across = 0,
    slotOf: (index: number) => number = (index) => index,
  ) => {
    signs.forEach((sign, index) => {
      rotation.setFromAxisAngle(up, sign.yaw);
      // The face's own right: +x of the rotated board, so `across` runs along the panel.
      forward.set(Math.sin(sign.yaw) * along + Math.cos(sign.yaw) * across, 0, Math.cos(sign.yaw) * along - Math.sin(sign.yaw) * across);
      position.set(sign.x, (sign.y ?? 0) + lift, sign.z).add(forward);
      mesh.setMatrixAt(slotOf(index), matrix.compose(position, rotation, scale.copy(size)));
    });
    mesh.instanceMatrix.needsUpdate = true;
    // One batch across the whole build: its bounds are the world's.
    mesh.frustumCulled = false;
    group.add(mesh);
  };

  const steel = withWear(new THREE.MeshStandardMaterial({ color: 0x555555, roughness: 0.6, metalness: 0.5 }), { rust: 0.5 });
  const postGeometry = new THREE.CylinderGeometry(POST_RADIUS, POST_RADIUS * 1.15, 1, 8);
  postGeometry.translate(0, 0.5, 0);
  // The pillars stand just outside the frame's ends and rise to its top edge, so the board
  // sits between them and neither stands in the lit face.
  const { frameWidth, frameHeight, pillarOffset } = NO_SIGN_SHAPE;
  const pillarSize = new THREE.Vector3(1, NO_SIGN_SHAPE.pillarHeight, 1);
  const posts = new THREE.InstancedMesh(postGeometry, steel, signs.length * 2);
  posts.name = 'world:no-signs:posts';
  posts.castShadow = true;
  posts.receiveShadow = true;
  place(posts, 0, pillarSize, 0, -pillarOffset, (index) => index * 2);
  place(posts, 0, pillarSize, 0, pillarOffset, (index) => index * 2 + 1);

  // The box the face is mounted on, a little behind it, so the board has depth seen side on.
  const frames = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), steel, signs.length);
  frames.name = 'world:no-signs:frames';
  frames.castShadow = true;
  frames.receiveShadow = true;
  place(frames, NO_SIGN_BOTTOM + frameHeight / 2, new THREE.Vector3(frameWidth * 0.995, frameHeight * 0.995, FRAME_DEPTH));

  const flickerSpecs = signs.map(signFlicker);

  const fog = THREE.UniformsLib.fog;
  const faceGeometry = new THREE.PlaneGeometry(1, 1);
  const faceMaterial = new THREE.ShaderMaterial({
    vertexShader: FACE_VERTEX_SHADER,
    fragmentShader: FACE_FRAGMENT_SHADER,
    uniforms: THREE.UniformsUtils.merge([fog, {
      uNight: { value: 0 },
      uTime: { value: 0 },
      uDaylight: { value: new THREE.Color(DAYLIGHT_DAY, DAYLIGHT_DAY, DAYLIGHT_DAY) },
      uPosters: { value: null },
      uPosterReady: { value: 0 },
    }]),
    // See neonSigns.ts: fog true keeps fogDensity current; the shader applies it.
    fog: true,
  });
  // Both faces, each just proud of the frame box's own face and turned out from it, so the
  // back of the board reads the right way round too.
  const faces = new THREE.InstancedMesh(faceGeometry, faceMaterial, signs.length * 2);
  faces.name = 'world:no-signs:faces';
  faces.castShadow = false;
  faces.receiveShadow = false;
  faces.frustumCulled = false;
  const faceSize = new THREE.Vector3(frameWidth, frameHeight, 1);
  signs.forEach((sign, index) => {
    for (const [slot, sideSign] of [[index * 2, 1], [index * 2 + 1, -1]] as const) {
      rotation.setFromAxisAngle(up, sign.yaw + (sideSign < 0 ? Math.PI : 0));
      forward.set(Math.sin(sign.yaw), 0, Math.cos(sign.yaw)).multiplyScalar(sideSign * (FRAME_DEPTH / 2 + 0.006));
      position.set(sign.x, (sign.y ?? 0) + NO_SIGN_BOTTOM + frameHeight / 2, sign.z).add(forward);
      faces.setMatrixAt(slot, matrix.compose(position, rotation, faceSize));
    }
  });
  faces.instanceMatrix.needsUpdate = true;
  // Two instances a board: the colour attribute is per instance, so it is laid out twice.
  const faceColors = new Float32Array(signs.length * 6);
  signs.forEach((_, index) => {
    faceColors.set(colors.subarray(index * 3, index * 3 + 3), index * 6);
    faceColors.set(colors.subarray(index * 3, index * 3 + 3), index * 6 + 3);
  });
  faceGeometry.setAttribute('aSignColor', new THREE.InstancedBufferAttribute(faceColors, 3));
  const facePosters = new Float32Array(signs.length * 2);
  signs.forEach((sign, index) => facePosters.fill(sign.poster, index * 2, index * 2 + 2));
  faceGeometry.setAttribute('aPoster', new THREE.InstancedBufferAttribute(facePosters, 1));
  faceGeometry.setAttribute('aLit', new THREE.InstancedBufferAttribute(new Float32Array(signs.length * 2).fill(1), 1));
  faceGeometry.setAttribute('aFlicker', new THREE.InstancedBufferAttribute(packFlickerAttributes(flickerSpecs, 2), 2));
  group.add(faces);
  // Asked for once the boards are drawn, not once they are built: the shader warm-up builds
  // some at start-up that never are, and its 600 KB of posters came down with the first map
  // tiles, on the same connection. Shown as soon as the shared atlas is in.
  let cancelPosters: (() => void) | null = null;
  faces.onBeforeRender = () => {
    cancelPosters ??= whenAdAtlasReady((texture) => {
      faceMaterial.uniforms.uPosters.value = texture;
      faceMaterial.uniforms.uPosterReady.value = 1;
    });
  };
  faceMaterial.addEventListener('dispose', () => cancelPosters?.());

  const glowGeometry = new THREE.PlaneGeometry(1, 1);
  glowGeometry.setAttribute('aSignColor', new THREE.InstancedBufferAttribute(colors, 3));
  glowGeometry.setAttribute('aLit', new THREE.InstancedBufferAttribute(new Float32Array(signs.length).fill(1), 1));
  glowGeometry.setAttribute('aFlicker', new THREE.InstancedBufferAttribute(packFlickerAttributes(flickerSpecs, 1), 2));
  const glowMaterial = new THREE.ShaderMaterial({
    vertexShader: GLOW_VERTEX_SHADER,
    fragmentShader: GLOW_FRAGMENT_SHADER,
    uniforms: THREE.UniformsUtils.merge([fog, { uNight: { value: 0 }, uTime: { value: 0 } }]),
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: true,
  });
  const glows = new THREE.InstancedMesh(glowGeometry, glowMaterial, signs.length);
  glows.name = 'world:no-signs:glow';
  glows.castShadow = false;
  glows.receiveShadow = false;
  // After the roads, which blend and write no depth: see LAMP_HALO_RENDER_ORDER.
  glows.renderOrder = LAMP_HALO_RENDER_ORDER;
  glows.visible = false;
  place(glows, NO_SIGN_BOTTOM + frameHeight / 2, new THREE.Vector3(frameWidth * GLOW_SPREAD, frameHeight * GLOW_SPREAD, 1));

  const daylight = faceMaterial.uniforms.uDaylight.value as THREE.Color;
  return {
    group,
    update(nightFactor: number) {
      const night = Math.min(1, Math.max(0, nightFactor));
      faceMaterial.uniforms.uNight.value = night;
      glowMaterial.uniforms.uNight.value = night;
      // Nothing to add by day, so nothing drawn.
      glows.visible = night > 0.02;
      const level = DAYLIGHT_DAY + (DAYLIGHT_NIGHT - DAYLIGHT_DAY) * night;
      daylight.setRGB(level, level, level);
    },
    setTime(timeSeconds: number) {
      faceMaterial.uniforms.uTime.value = timeSeconds;
      glowMaterial.uniforms.uTime.value = timeSeconds;
    },
    setLevel(index: number, level: number) {
      if (index < 0 || index >= signs.length) return;
      for (const [geometry, copies] of [[faceGeometry, 2], [glowGeometry, 1]] as const) {
        const lit = geometry.getAttribute('aLit') as THREE.InstancedBufferAttribute;
        const flicker = geometry.getAttribute('aFlicker') as THREE.InstancedBufferAttribute;
        const base = index * copies;
        if (lit.getX(base) === Math.fround(level)) continue;
        for (let slot = base; slot < base + copies; slot += 1) lit.setX(slot, level);
        lit.addUpdateRange(base, copies);
        lit.needsUpdate = true;
        if (level >= 1 || flicker.getY(base) === 0) continue;
        for (let slot = base; slot < base + copies; slot += 1) flicker.setY(slot, 0);
        flicker.addUpdateRange(base * 2, copies * 2);
        flicker.needsUpdate = true;
      }
    },
  };
}
