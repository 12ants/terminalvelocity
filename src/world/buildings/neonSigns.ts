/**
 * Neon over the shopfronts: where a sign hangs, and the one instanced draw that lights
 * every one of them.
 *
 * Placement is derived, not authored. Shops arrive as `storefront` point objects (see
 * isStorefrontPoi in maplibreProvider, and objectKind in normalize) — a coordinate and a
 * name, with no idea which wall they belong to. storefrontFrontage.ts matches each one
 * to the building it fronts, the same match that gives that building its shopfront. The
 * sign hangs on the shopfront's fascia, over the shop. A building drawn without one (a
 * plain box past the facade radius, or a storey too low for a shopfront) gets its sign
 * on the wall nearest the shop, above the ground storey. A POI that fronts no building
 * gets no sign at all, which is the right answer: it is a market stall or a mis-placed
 * node, not a frontage.
 *
 * The sign face is drawn by a shader rather than by geometry or a texture: a rounded
 * rectangle of tube with a few bars of "lettering" inside it, seeded per sign so no two
 * are identical, and a flicker on the unlucky quarter of them. At the distance a sign is
 * read from, that is indistinguishable from real signage and costs one draw call for the
 * whole city.
 */
import * as THREE from 'three';

import type { TerminalVelocityFacadeBuilding } from './facadeRecords';
import { fasciaKey, matchStorefronts, shopfrontFasciaSlot, type StorefrontMatch } from './storefrontFrontage';
import { keepNearest } from '@/world/placementBudget';
import { flickerSpecForSeed, GLSL_LIGHT_FLICKER, packFlickerAttributes } from '@/world/render/lightFlicker';
import type { LocalPoint, WorldBuilding, WorldObject } from '@/world/types';

export interface NeonSignPlacement {
  x: number;
  y: number;
  z: number;
  /** Yaw of the wall's outward normal — the sign faces the street it advertises to. */
  yaw: number;
  width: number;
  height: number;
  color: number;
  /** 0..1, stable per shop: picks the lettering pattern and whether this one flickers. */
  seed: number;
  /** The shop band the sign hangs on, as fasciaKey(building, wall); absent on a sign
   * hung on a plain wall. The facade leaves that band unlettered. */
  fascia?: string;
}

/** Clear of the wall, so the sign never z-fights the facade it hangs on. */
const WALL_STANDOFF = 0.34;
/** On a fascia the sign is fixed flat to the board, as real shop lettering is. The
 * awnings under it slope away from the wall, so nothing below it comes this close. */
const FASCIA_STANDOFF = 0.12;
/** A fascia sign's width before the fascia and the wall cap it: between this and this
 * plus FASCIA_WIDTH_SPREAD, by the shop's seed, so a street of signs is not one size. */
const FASCIA_SIGN_WIDTH = 1.3;
const FASCIA_WIDTH_SPREAD = 0.9;
/** A sign scaled to the whole shopfront reads as a billboard; real shop signage is a
 * strip well short of the frontage it sits over. Capped small and scaled off a modest
 * share of the wall it hangs on, rather than most of it. */
const MIN_SIGN_WIDTH = 1.1;
const MAX_SIGN_WIDTH = 2.6;
/** Fraction of the wall segment's length a sign may span — proportion, not just a cap. */
const WALL_WIDTH_SHARE = 0.32;
/** Bare wall a sign keeps beyond its ends, in total. A wall too short to leave this
 * around MIN_SIGN_WIDTH — a chamfered corner, a bay — carries no sign at all rather than
 * one wider than itself hanging off both ends. */
const WALL_END_CLEARANCE = 0.4;
/** Slim strip rather than a squat plaque — real tube signage reads as a horizontal
 * band, not a near-square panel. */
const SIGN_ASPECT = 0.22;
/** Ground clearance under a sign hung without a shopfront to hang on: clear of a ground
 * storey's door and windows (a storey grid's ground storey is ~3.7m, see
 * facadeOrnament.ts) rather than a fixed guess at door height. */
const MIN_SIGN_Y = 4.8;
const PREFERRED_SIGN_Y = 5.6;

/**
 * Saturated primaries only. A neon tube is a single gas discharge line, so real signage
 * lands on a handful of intense hues — a pastel palette reads as backlit plastic.
 */
const NEON_COLORS = [
  0xff3d7f, 0x35f0ff, 0xffcf3a, 0x63ff6a, 0xb46bff, 0xff6a2b,
] as const;

function hash01(value: string): number {
  let hash = 2_166_136_261;
  for (let index = 0; index < value.length; index += 1) {
    hash = Math.imul(hash ^ value.charCodeAt(index), 16_777_619);
  }
  return (hash >>> 0) / 4_294_967_296;
}

interface WallHit {
  distanceSq: number;
  /** Centre of the sign on the wall line — already kept far enough from the wall's ends
   * for the whole sign to fit on it. */
  x: number;
  z: number;
  /** Outward unit normal of the wall segment. */
  nx: number;
  nz: number;
  /** Sign width this wall carries. Decided by the wall, before the sign is placed on it,
   * because how far the sign has to stay from the wall's ends depends on it. */
  width: number;
}

/** Twice the ring's signed area on the local plane: positive when its vertices run
 * counter-clockwise with +x to the right and +z up. */
function doubledSignedArea(ring: readonly LocalPoint[]): number {
  let sum = 0;
  for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index, index += 1) {
    sum += ring[previous].x * ring[index].z - ring[index].x * ring[previous].z;
  }
  return sum;
}

/**
 * The wall of a building's outer ring nearest to `point` that can carry a sign, where on
 * it the sign hangs, and which way is out. Null for a degenerate footprint or one with no
 * wall long enough.
 *
 * "Out" comes from the ring's winding, not from its centroid. For an L- or U-shaped
 * footprint the vertex average can lie outside the building, and both walls of the notch
 * then had their normals pointing inward: a shop facing the inner corner got its sign
 * hung inside the building, facing the wall.
 */
function nearestWall(
  building: WorldBuilding,
  point: LocalPoint,
  /** Midpoints of the walls a neighbour stands against (partyWalls.ts): a sign there
   * hangs inside the next building. */
  shared: readonly LocalPoint[] = [],
): WallHit | null {
  const ring = building.rings[0];
  if (!ring || ring.length < 3) return null;
  const area = doubledSignedArea(ring);
  if (area === 0) return null;
  // Counter-clockwise puts the interior to the left of every edge, so out is to the right.
  const outward = area > 0 ? 1 : -1;
  let best: WallHit | null = null;
  for (let index = 0; index < ring.length; index += 1) {
    const a = ring[index];
    const b = ring[(index + 1) % ring.length];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const lengthSq = dx * dx + dz * dz;
    if (lengthSq < 1e-6) continue;
    const segmentLength = Math.sqrt(lengthSq);
    if (shared.length) {
      const midX = (a.x + b.x) / 2;
      const midZ = (a.z + b.z) / 2;
      if (shared.some((mid) => Math.abs(mid.x - midX) < 1e-3 && Math.abs(mid.z - midZ) < 1e-3)) continue;
    }
    const width = Math.min(MAX_SIGN_WIDTH, Math.max(MIN_SIGN_WIDTH, segmentLength * WALL_WIDTH_SHARE));
    if (segmentLength < width + WALL_END_CLEARANCE) continue;
    // Kept clear of both ends. Clamped to the bare segment instead, a shop standing past
    // a building's corner got a sign centred exactly on that corner, half of it hanging
    // in the air beside the wall.
    const endMargin = (width + WALL_END_CLEARANCE) / 2 / segmentLength;
    const t = Math.max(endMargin, Math.min(1 - endMargin, ((point.x - a.x) * dx + (point.z - a.z) * dz) / lengthSq));
    const px = a.x + dx * t;
    const pz = a.z + dz * t;
    const distanceSq = (point.x - px) ** 2 + (point.z - pz) ** 2;
    if (best && distanceSq >= best.distanceSq) continue;
    best = {
      distanceSq,
      x: px,
      z: pz,
      nx: (outward * dz) / segmentLength,
      nz: (-outward * dx) / segmentLength,
      width,
    };
  }
  return best;
}

/** Storefronts placed between yields. */
const STOREFRONTS_PER_YIELD = 32;
/** Facade lookups between yields: a lookup can solve a whole facade record the first
 * time a building is asked for, as the buildings layer does eight to a slice. */
const FACADE_LOOKUPS_PER_YIELD = 8;

interface NeonSignContext {
  /** Which building each storefront fronts. Matched here when absent; the world build
   * passes the snapshot's one match, which its facades were dressed from. */
  storefronts?: StorefrontMatch;
  /** The facade a building is drawn with, or null. A sign then hangs on its shopfront. */
  facadeFor?: (building: WorldBuilding) => TerminalVelocityFacadeBuilding | null;
}

/**
 * Hangs a sign over each storefront: on its shopfront's fascia, one per wall, where the
 * building's facade has a shopfront; otherwise on the wall nearest it, one per building.
 *
 * Storefronts are taken in id order so the same snapshot always produces the same signs.
 * With an `anchor`, every storefront is placed and the `limit` signs nearest to it are
 * kept, so a dense centre loses the signs furthest from the player rather than the shops
 * whose ids sort last. Without one the cut is the first `limit` in id order.
 */
export function* generateNeonSignsJob(
  objects: WorldObject[],
  buildings: WorldBuilding[],
  limit: number,
  anchor?: LocalPoint,
  context: NeonSignContext = {},
): Generator<void, NeonSignPlacement[], void> {
  if (limit <= 0) return [];
  const storefronts = objects
    .filter((object) => object.kind === 'storefront')
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  if (!storefronts.length || !buildings.length) return [];
  const match = context.storefronts ?? matchStorefronts(storefronts, buildings);

  const signs: NeonSignPlacement[] = [];
  /** Buildings with a sign anywhere, and the walls with one on their fascia. */
  const signed = new Set<string>();
  const signedWalls = new Set<string>();
  /** Buildings whose one wall-hung sign is up: nothing more goes on them. */
  const full = new Set<string>();
  let lookups = 0;

  for (let index = 0; index < storefronts.length; index += 1) {
    if (index > 0 && index % STOREFRONTS_PER_YIELD === 0) yield;
    if (!anchor && signs.length >= limit) break;
    const shop = storefronts[index];
    const building = match.byStorefront.get(shop.id);
    if (!building || full.has(building.id)) continue;
    const seed = hash01(shop.id);
    const color = NEON_COLORS[Math.floor(seed * NEON_COLORS.length) % NEON_COLORS.length];

    let facade: TerminalVelocityFacadeBuilding | null = null;
    if (context.facadeFor) {
      facade = context.facadeFor(building);
      if (++lookups % FACADE_LOOKUPS_PER_YIELD === 0) yield;
    }
    const slot = facade && shopfrontFasciaSlot(facade, shop.point, FASCIA_SIGN_WIDTH + FASCIA_WIDTH_SPREAD);
    if (slot) {
      const key = fasciaKey(building.id, slot.wallIndex);
      if (signedWalls.has(key)) continue;
      const width = Math.min(FASCIA_SIGN_WIDTH + FASCIA_WIDTH_SPREAD * seed, slot.maxWidth, slot.maxHeight / SIGN_ASPECT);
      if (width >= MIN_SIGN_WIDTH) {
        signedWalls.add(key);
        signed.add(building.id);
        signs.push({
          x: slot.x + slot.outwardX * FASCIA_STANDOFF,
          z: slot.z + slot.outwardZ * FASCIA_STANDOFF,
          y: slot.y,
          yaw: Math.atan2(slot.outwardX, slot.outwardZ),
          width,
          height: width * SIGN_ASPECT,
          color,
          seed,
          fascia: key,
        });
        continue;
      }
    }

    // No shopfront to hang on (facades off, or a ground storey too low for one): the
    // wall nearest the shop, above the ground storey, one sign to the building.
    if (signed.has(building.id)) continue;
    // A sign has to fit between the door and the roof; a bungalow has no room.
    if (building.height < MIN_SIGN_Y + 0.8) continue;
    const shared = facade?.walls.filter((wall) => wall.shared).map((wall) => ({ x: wall.centerX, z: wall.centerZ })) ?? [];
    const hit = nearestWall(building, shop.point, shared);
    if (!hit) continue;
    const height = hit.width * SIGN_ASPECT;
    // Sits at shop-sign height where the building allows it, and tucks down under the
    // eaves on anything shorter rather than poking through the roof.
    const y = Math.min(PREFERRED_SIGN_Y, building.height - height / 2 - 0.5);
    if (y < MIN_SIGN_Y) continue;
    signed.add(building.id);
    full.add(building.id);
    signs.push({
      x: hit.x + hit.nx * WALL_STANDOFF,
      z: hit.z + hit.nz * WALL_STANDOFF,
      y,
      yaw: Math.atan2(hit.nx, hit.nz),
      width: hit.width,
      height,
      color,
      seed,
    });
  }
  return anchor ? keepNearest(signs, anchor, limit) : signs;
}

/** The whole placement in one call, for callers outside the sliced world build. */
export function generateNeonSigns(
  objects: WorldObject[],
  buildings: WorldBuilding[],
  limit: number,
  anchor?: LocalPoint,
  context?: NeonSignContext,
): NeonSignPlacement[] {
  const job = generateNeonSignsJob(objects, buildings, limit, anchor, context);
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

/**
 * How far the quad extends past the tube frame, as a multiple of the frame's own half
 * size. This is the backing plate, which used to be a second instanced box behind the
 * face; folding it into the same quad is what takes a sign from two draws and fourteen
 * triangles down to one draw and two.
 */
const PLATE_MARGIN = 1.09;
/** Unlit colour of that plate. */
const PLATE_COLOR = 'vec3(0.078, 0.086, 0.102)';

const SHADER_DEFINES = `
  #define PLATE_MARGIN ${PLATE_MARGIN.toFixed(3)}
  #define PLATE_COLOR ${PLATE_COLOR}
`;

const NEON_VERTEX_SHADER = `
  attribute vec3 aNeonColor;
  attribute float aSeed;
  attribute vec2 aFlicker;
  varying vec2 vNeonUv;
  varying vec3 vNeonColor;
  varying float vSeed;
  varying float vFogDepth;
  varying vec2 vFlicker;

  #include <common>
  #include <logdepthbuf_pars_vertex>

  void main() {
    vNeonUv = uv;
    vNeonColor = aNeonColor;
    vSeed = aSeed;
    vFlicker = aFlicker;
    #include <begin_vertex>
    #include <project_vertex>
    vFogDepth = -mvPosition.z;
    #include <logdepthbuf_vertex>
  }
`;

const NEON_FRAGMENT_SHADER = `
  uniform float uTime;
  /** 0 by day, 1 at night — signs are on around the clock but only *read* as light
   * after dark, exactly like the real thing. */
  uniform float uNight;
  /** Ambient the backing plate is shaded by: the sky colour times how bright the day is.
   * The plate used to be a lit MeshStandardMaterial on its own instanced box; it is a
   * flat dark panel seen edge-on from a moving vehicle, and one uniform reproduces it
   * closely enough to be worth the draw call and the twelve triangles it saves. */
  uniform vec3 uPlateLight;
  uniform float fogDensity;
  uniform vec3 fogColor;

  varying vec2 vNeonUv;
  varying vec3 vNeonColor;
  varying float vSeed;
  varying float vFogDepth;
  varying vec2 vFlicker;

  #include <common>
  #include <logdepthbuf_pars_fragment>
  ${GLSL_LIGHT_FLICKER}

  /** Signed distance to a rounded rectangle, negative inside. */
  float roundedBox(vec2 point, vec2 halfSize, float radius) {
    vec2 d = abs(point) - halfSize + radius;
    return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - radius;
  }

  void main() {
    // -1..1 across the sign, with x stretched so the tube keeps a constant thickness on
    // a wide sign instead of being squashed by the instance's scale. The quad is scaled
    // out past the tube by PLATE_MARGIN, so the tube's own coordinates are shrunk back
    // by the same factor and the surround is the backing plate.
    vec2 p = (vNeonUv * 2.0 - 1.0) * PLATE_MARGIN;
    float aspect = 3.3;
    vec2 stretched = vec2(p.x * aspect, p.y);

    float border = roundedBox(stretched, vec2(aspect - 0.14, 0.86), 0.5);
    float tube = 1.0 - smoothstep(0.0, 0.1, abs(border));

    // Lettering: a run of vertical strokes at a per-sign pitch, clipped inside the
    // frame. Not readable as words, and not meant to be — it is the rhythm of lit
    // strokes that says "sign" from a moving vehicle.
    float pitch = 5.0 + floor(vSeed * 6.0) * 2.0;
    float strokes = smoothstep(0.45, 0.62, abs(sin(stretched.x * pitch + vSeed * 24.0)));
    float inside = (1.0 - smoothstep(-0.1, 0.06, border)) * step(abs(p.y), 0.46);
    float glyphs = strokes * inside;

    // The halo the tube throws onto its own backing plate.
    float halo = exp(-abs(border) * 2.6) * 0.4;

    float flicker = lightFlicker(uTime, vFlicker.x, vFlicker.y);

    float energy = (tube + glyphs * 0.85 + halo) * flicker * mix(0.3, 1.0, uNight);

    // The tube adds light to the plate behind it rather than replacing it, so a sign
    // brightens its own backing instead of punching a hole in it. The core runs past
    // white on purpose — a saturated hue with a blown-out centre is what a discharge tube
    // actually looks like, and tone mapping brings it back into range.
    vec3 emission = vNeonColor * energy + vec3(tube * flicker * 0.35 * uNight);
    // The plate itself: dark, shaded only by the ambient uniform, and lifted a little
    // where the tube is throwing light onto it.
    vec3 plate = PLATE_COLOR * uPlateLight;

    // Fog takes an emissive surface's energy away with distance rather than tinting it;
    // mixing the tube toward the fog colour would make a distant sign glow *brighter*
    // through the haze. The plate is an ordinary surface and fogs the ordinary way.
    float transmit = exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
    gl_FragColor = vec4(mix(fogColor, plate, transmit) + emission * transmit, 1.0);

    #include <logdepthbuf_fragment>
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/** A built batch of signs plus the per-frame drive for their flicker. */
export interface NeonSignBatch {
  group: THREE.Group;
  /** `timeSeconds` runs the flicker; `nightFactor` (0..1) brings the signs up at dusk. */
  update(timeSeconds: number, nightFactor: number): void;
}

/** Ambient the backing plate is shaded by at noon and at midnight. Stands in for the
 * MeshStandardMaterial the plate used to be — see uPlateLight. */
const PLATE_LIGHT_DAY = 1;
const PLATE_LIGHT_NIGHT = 0.28;

export function createNeonSigns(signs: NeonSignPlacement[]): NeonSignBatch {
  const group = new THREE.Group();
  group.name = 'world:neon-signs';
  if (!signs.length) return { group, update: () => {} };

  const faceGeometry = new THREE.PlaneGeometry(1, 1);
  const colors = new Float32Array(signs.length * 3);
  const seeds = new Float32Array(signs.length);
  const flickerSpecs = signs.map((sign) => flickerSpecForSeed(sign.seed, 'neon_sign'));
  const color = new THREE.Color();
  signs.forEach((sign, index) => {
    color.setHex(sign.color);
    colors[index * 3] = color.r;
    colors[index * 3 + 1] = color.g;
    colors[index * 3 + 2] = color.b;
    seeds[index] = sign.seed;
  });
  faceGeometry.setAttribute('aNeonColor', new THREE.InstancedBufferAttribute(colors, 3));
  faceGeometry.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 1));
  faceGeometry.setAttribute('aFlicker', new THREE.InstancedBufferAttribute(packFlickerAttributes(flickerSpecs), 2));

  const material = new THREE.ShaderMaterial({
    vertexShader: SHADER_DEFINES + NEON_VERTEX_SHADER,
    fragmentShader: SHADER_DEFINES + NEON_FRAGMENT_SHADER,
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
      uTime: { value: 0 },
      uNight: { value: 0 },
      uPlateLight: { value: new THREE.Color(PLATE_LIGHT_DAY, PLATE_LIGHT_DAY, PLATE_LIGHT_DAY) },
    }]),
    // Opaque now that the plate is part of the same quad: the sign writes depth like the
    // solid object it is, which is also what stops a sign on a near wall being drawn over
    // by the building behind it.
    transparent: false,
    depthWrite: true,
    // `fog: true` is what makes the renderer keep fogDensity current from the scene each
    // frame; the shader then applies it its own way (additive surfaces have to lose
    // energy with distance, not blend toward the fog colour). UniformsLib.fog is merged
    // in for the same reason the road material does it — a plain ShaderMaterial's
    // uniform set is exactly what it declares, and refreshing a fog uniform that was
    // never declared throws.
    fog: true,
  });

  const faces = new THREE.InstancedMesh(faceGeometry, material, signs.length);
  faces.name = 'world:neon-signs:faces';
  // A sign is a lamp on a wall: it lights the facade rather than shadowing it, and it is
  // shaded entirely by its own shader, so neither shadow flag has anything to do here.
  faces.castShadow = false;
  faces.receiveShadow = false;
  // Every sign in one batch, scattered across the whole snapshot: the batch's own bounds
  // are the world's, so a frustum test on it can only ever say "yes" while costing a
  // bounding-sphere computation over every instance.
  faces.frustumCulled = false;

  const matrix = new THREE.Matrix4();
  const quaternion = new THREE.Quaternion();
  const position = new THREE.Vector3();
  const scale = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  signs.forEach((sign, index) => {
    quaternion.setFromAxisAngle(up, sign.yaw);
    position.set(sign.x, sign.y, sign.z);
    // Scaled out to the plate's own size; the shader shrinks the tube back inside it.
    scale.set(sign.width * PLATE_MARGIN, sign.height * PLATE_MARGIN, 1);
    faces.setMatrixAt(index, matrix.compose(position, quaternion, scale));
  });
  faces.instanceMatrix.needsUpdate = true;

  group.add(faces);
  const plateLight = material.uniforms.uPlateLight.value as THREE.Color;
  return {
    group,
    update(timeSeconds: number, nightFactor: number) {
      material.uniforms.uTime.value = timeSeconds;
      material.uniforms.uNight.value = nightFactor;
      const lit = PLATE_LIGHT_DAY + (PLATE_LIGHT_NIGHT - PLATE_LIGHT_DAY) * Math.min(1, Math.max(0, nightFactor));
      plateLight.setRGB(lit, lit, lit);
    },
  };
}
