/**
 * Lamp posts as instanced meshes: one draw per part across every lamp in a build.
 *
 * Three styles (streetLights.ts's LampStyle) share every mesh rather than each getting
 * meshes of their own. The prop registry maps a lamp to its parts by assuming every mesh
 * in the group holds the same number of instances per lamp, in lamp order
 * (registerWorldProps.ts's collectUniform); a mesh per style would hold a different count
 * per style and hand a knocked-over post some other lamp's arm. So every part mesh holds
 * exactly one instance per lamp, and a part a style does not have (a post-top lantern's
 * arm) is a zero-scale instance — drawn as nothing, and still where the prop expects it.
 */
import * as THREE from 'three';

import { INSPECTION_USER_DATA_KEY, type WorldInspectionRecord } from '@/world/inspection';
import { createLampHaloMesh, setLampHaloArrivals, setLampHaloInstanceLit, setLampHaloLevel, setLampHaloTime } from './lampHalos';
import { lampStrike } from './lampLightMap';
import { LAMP_SHAPES, lampLensPosition, type LampPlacement, type LampStyle } from './streetLights';
import { flickerSpecForPosition, GLSL_LIGHT_FLICKER, packFlickerAttributes } from '@/world/render/lightFlicker';
import { box, collider } from '@/physics/types';
import type { PropPieceSpec } from './propRegistry';
import { withWear } from '@/world/render/wear';

/** A built lamp-post batch, plus the calls that switch the lamps on, advance flicker, or extinguish a broken one. */
export interface StreetLightBatch {
  group: THREE.Group;
  /** 0 by day, 1 at full night. */
  setNight(nightFactor: number): void;
  /** Advances the flicker clock for every lamp lens and halo in the batch. */
  setTime(timeSeconds: number): void;
  /** Switches one lamp instance (lens and halo) on or off. */
  setLit(index: number, lit: boolean): void;
  /** When each lamp comes in, in the batch's order: its glow comes up from then. */
  setArrivals(times: readonly number[]): void;
}

/** Lens colour with the lamps off and full on. A sodium lamp is a dull grey-brown lump
 * of glass in daylight, and painting it the lit colour around the clock was the one thing
 * that gave away that these are not lights at all but a baked stand-in for them. */
const BULB_DARK = 0x6f6a5e;
const BULB_LIT = 0xffd9a0;
/**
 * How far past its own colour a lit lens is driven. The lens is tone mapped like every
 * other surface, and ACES pulled the plain lit colour down to a pale beige dot; pushed
 * past 1 it lands near white with a warm edge, which is what a lamp looks like at night.
 * The halo around it (lampHalos.ts) carries the colour outward.
 */
const BULB_LIT_GAIN = 2.4;
/** The halo's colour: the lens's, a little hotter, so its core whites out once tone
 * mapped while the skirt stays sodium. */
const HALO_GAIN = 1.6;
/** What a lit lamp throws on its own post, times a vertex's `aGlow`: the metal takes no lamp's
 * light otherwise, and stood pure black a hand's breadth from its own lens. */
const POST_GLOW = 0.34;
/** The rim of a lit globe, against its middle: opal glass is warmest where it is seen edge on.
 * All one white, a globe was a flat disc. */
const LENS_RIM = new THREE.Color(0xff9c45).multiplyScalar(1.5);
/** A main road's columns are galvanised; lanterns are painted. */
const METAL_COLOR: Readonly<Record<LampStyle, number>> = { arm: 0x70777a, post: 0x23302b, deck: 0x2c2f31 };

export const LAMP_HALOS_NAME = 'world:street-lights:halos';
/** Radius of the round lens every style scales from, in meters. */
const LENS_RADIUS = 0.16;
/**
 * Column girth relative to the post-top column. An eight-meter column at the post's
 * girth read as a wire from across the road, and a parapet post at full girth as a
 * bollard.
 */
const POLE_GIRTH: Readonly<Record<LampStyle, number>> = { arm: 1.35, post: 1, deck: 0.85 };
/** Thickness of an outreach arm, and how far down the column it springs from, in meters. */
const ARM_THICKNESS = 0.07;
const ARM_RISE = 0.3;
/**
 * The cast casing at a column's foot, metres tall: what a lamp knocked down leaves
 * standing, the way a breakaway post shears off above its base plate. Low enough that a
 * car rolls over it once it is all that is left (it has no collider then).
 */
export const LAMP_BASE_HEIGHT = 0.35;
/** The casing's radius, a little wider than the column's foot so it reads as a part. */
const BASE_RADIUS = 0.11;
/** The head's collider round its lens, half-extents: the luminaire's own box, a little
 * thicker so a flying head does not fall through the kerb between two physics steps. */
const HEAD_HALF: Readonly<Record<LampStyle, readonly [number, number, number]>> = {
  arm: [0.17, 0.08, 0.36],
  post: [0.18, 0.12, 0.18],
  deck: [0.14, 0.1, 0.14],
};

/**
 * Per style: the lens's scale against LENS_RADIUS, and the housing's size and where its
 * centre sits above the lens centre. An arm lamp is a flat luminaire lying along the arm
 * with its lens on the underside, which is what puts the light down on the lane; a
 * lantern is a round lens under a square cap.
 */
const LENS_SCALE: Readonly<Record<LampStyle, readonly [number, number, number]>> = {
  arm: [1, 0.35, 1.9],
  post: [1, 1, 1],
  deck: [0.85, 0.85, 0.85],
};
const HEAD_SIZE: Readonly<Record<LampStyle, readonly [number, number, number]>> = {
  arm: [0.34, 0.12, 0.72],
  post: [0.36, 0.1, 0.36],
  deck: [0.28, 0.08, 0.28],
};
const HEAD_LIFT: Readonly<Record<LampStyle, number>> = { arm: 0.1, post: 0.2, deck: 0.17 };

function partMesh(
  name: string,
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  count: number,
  castShadow: boolean,
): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  mesh.name = name;
  mesh.castShadow = castShadow;
  // Only the column is big enough for a shadow landing on it to show; on the arm and the
  // housing it was a shadow-map lookup per pixel for a few centimetres of metal.
  mesh.receiveShadow = false;
  return mesh;
}

/** What lamps are drawn with but for their halos. Batches given one set share it: every one of
 * them is then as lit, and as far through its flicker, as the last one told. */
export interface StreetLightMaterials {
  materials: { base: THREE.MeshStandardMaterial; metal: THREE.MeshStandardMaterial; bulb: THREE.MeshBasicMaterial };
  /** The lenses' flicker clock. */
  time: { value: number };
  /** What lights the metal round a lens (POST_GLOW), black by day. */
  glow: { value: THREE.Color };
}

const DARK_LENS = new THREE.Color(BULB_DARK);

export function createStreetLightMaterials(): StreetLightMaterials {
  // A plain MeshBasicMaterial lens is unlit by the scene, which is what a lamp lens
  // wants — cheap and legible from a moving car, unlike a real point light per post
  // (hundreds of those would blow the dynamic-light budget). Its colour is driven from
  // the time of day instead, and per-instance `aLit` switches a knocked-over post back to
  // dark glass without touching any other lamp or recompiling the material.
  const timeUniform = { value: 0 };
  const glowUniform = { value: new THREE.Color(0) };
  /** The lamp's own light on its metal: how much falls on each vertex is baked in the
   * geometry (`withGlow`), so it costs a multiply and no light. */
  const lampMetal = (parameters: THREE.MeshStandardMaterialParameters) => {
    const material = new THREE.MeshStandardMaterial(parameters);
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uLampGlow = glowUniform;
      shader.uniforms.uTime = timeUniform;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\nattribute float aGlow;\nattribute float aLit;\nattribute vec2 aFlicker;\nuniform float uTime;\nvarying float vGlow;\n${GLSL_LIGHT_FLICKER}`)
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlow = aGlow * aLit * lightFlicker(uTime, aFlicker.x, aFlicker.y);');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform vec3 uLampGlow;\nvarying float vGlow;')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += uLampGlow * vGlow;');
    };
    material.customProgramCacheKey = () => 'street-light-metal-glow-v2';
    return withWear(material, { foot: 0, rust: 0.6 });
  };
  const bulbMaterial = new THREE.MeshBasicMaterial({ color: BULB_DARK });
  bulbMaterial.onBeforeCompile = (shader) => {
    shader.uniforms.uBulbDark = { value: DARK_LENS };
    shader.uniforms.uTime = timeUniform;
    shader.uniforms.uLensRim = { value: LENS_RIM };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nattribute float aLit;\nattribute vec2 aFlicker;\nuniform float uTime;\nvarying float vLit;\nvarying float vFacing;\n${GLSL_LIGHT_FLICKER}`)
      .replace('#include <project_vertex>', '#include <project_vertex>\nvFacing = dot(normalize(mat3(modelViewMatrix) * mat3(instanceMatrix) * normal), normalize(-mvPosition.xyz));')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLit = aLit * lightFlicker(uTime, aFlicker.x, aFlicker.y);');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uBulbDark;\nuniform vec3 uLensRim;\nvarying float vLit;\nvarying float vFacing;')
      .replace('#include <color_fragment>', '#include <color_fragment>\nfloat lensFacing = clamp(vFacing, 0.0, 1.0);\nvec3 lensLit = mix(min(uLensRim, diffuseColor.rgb), diffuseColor.rgb, smoothstep(0.1, 0.75, lensFacing));\ndiffuseColor.rgb = mix(uBulbDark * (0.7 + 0.4 * lensFacing), lensLit, vLit);');
  };
  bulbMaterial.customProgramCacheKey = () => 'street-light-bulb-lit-v4';
  return {
    materials: {
      base: lampMetal({ color: 0x24272a, roughness: 0.65, metalness: 0.3 }),
      // White: each lamp's own metal is its instances' colour (METAL_COLOR).
      metal: lampMetal({ color: 0xffffff, roughness: 0.6, metalness: 0.35 }),
      bulb: bulbMaterial,
    },
    time: timeUniform,
    glow: glowUniform,
  };
}

/** Bakes on each vertex how much of its lamp's light falls there, 0..1. */
function withGlow(geometry: THREE.BufferGeometry, glowAt: (position: THREE.Vector3, normal: THREE.Vector3) => number): THREE.BufferGeometry {
  const { position, normal } = geometry.attributes;
  const at = new THREE.Vector3();
  const out = new THREE.Vector3();
  const glow = new Float32Array(position.count);
  for (let index = 0; index < glow.length; index += 1) {
    glow[index] = glowAt(at.fromBufferAttribute(position, index), out.fromBufferAttribute(normal, index));
  }
  geometry.setAttribute('aGlow', new THREE.BufferAttribute(glow, 1));
  return geometry;
}

export function createStreetLightInstances(
  lights: readonly LampPlacement[],
  halos: boolean,
  { materials, time, glow }: StreetLightMaterials = createStreetLightMaterials(),
): StreetLightBatch {
  const group = new THREE.Group();
  group.name = 'world:street-lights';
  if (!lights.length) return { group, setNight: () => {}, setTime: () => {}, setLit: () => {}, setArrivals: () => {} };
  const count = lights.length;

  const baseGeometry = new THREE.CylinderGeometry(BASE_RADIUS * 0.9, BASE_RADIUS, 1, 6);
  baseGeometry.translate(0, 0.5, 0);
  withGlow(baseGeometry, (_, normal) => 0.1 + 0.15 * Math.max(0, normal.y));
  const bases = partMesh('world:street-lights:bases', baseGeometry, materials.base, count, true);
  bases.receiveShadow = true;

  // Unit height with its origin at its base: each instance is scaled to its style's
  // column, so the placement's surface height *is* the instance's y — on a deck as much
  // as on the ground.
  // Open: its foot is in the base and its top under the cap. Few sides on every part: a
  // street in view is a hundred lamps, and a post is a pixel or two across.
  const poleGeometry = new THREE.CylinderGeometry(0.045, 0.09, 1, 6, 5, true);
  poleGeometry.translate(0, 0.5, 0);
  // Its rings crowded toward the top, where the lens's light falls off along it.
  const polePositions = poleGeometry.attributes.position;
  for (let index = 0; index < polePositions.count; index += 1) {
    const up = 1 - (1 - polePositions.getY(index)) ** 2;
    const taper = (0.09 - 0.045 * up) / (0.09 - 0.045 * polePositions.getY(index));
    polePositions.setXYZ(index, polePositions.getX(index) * taper, up, polePositions.getZ(index) * taper);
  }
  withGlow(poleGeometry, ({ y }) => 0.08 + 0.34 * y ** 10);
  const poles = partMesh('world:street-lights:poles', poleGeometry, materials.metal, count, true);
  poles.receiveShadow = true;

  // Unit length along +Z from its origin, so an instance rotated to the lamp's facing and
  // stretched by its outreach runs from the column out over the lane.
  // Bent: it springs from the column under its top and levels out over the lane.
  const armGeometry = new THREE.BoxGeometry(ARM_THICKNESS, ARM_THICKNESS, 1, 1, 1, 4);
  armGeometry.translate(0, 0, 0.5);
  const armPositions = armGeometry.attributes.position;
  for (let index = 0; index < armPositions.count; index += 1) {
    armPositions.setY(index, armPositions.getY(index) - ARM_RISE * (1 - armPositions.getZ(index)) ** 2);
  }
  withGlow(armGeometry, ({ z }, normal) => (normal.y < -0.5 ? 0.7 : 0.25) * z ** 2 + 0.06);
  const arms = partMesh('world:street-lights:arms', armGeometry, materials.metal, count, true);

  // One tapered cap for every style: over a lantern it is a hat, and stretched along an arm
  // the long luminaire of a road lamp. Lit from under by the lens it shades.
  const headGeometry = withGlow(new THREE.CylinderGeometry(0.24, 0.5, 1, 8), (_, normal) => (normal.y < -0.5 ? 1 : normal.y > 0.9 ? 0 : 0.12));
  const heads = partMesh('world:street-lights:heads', headGeometry, materials.metal, count, true);

  // Per-lamp brokenness tier and rhythm seed derived from world coordinates, shared with
  // the halo batch and LampLightRig so lens, halo, and real SpotLight flicker in lockstep.
  const flickerSpecs = lights.map((lamp) => flickerSpecForPosition(lamp.x, lamp.z, 'street_light'));
  const flickerData = packFlickerAttributes(flickerSpecs);

  const bulbGeometry = new THREE.SphereGeometry(LENS_RADIUS, 8, 5);
  const bulbLit = new THREE.InstancedBufferAttribute(new Float32Array(count).fill(1), 1);
  bulbGeometry.setAttribute('aLit', bulbLit);
  const flicker = new THREE.InstancedBufferAttribute(flickerData, 2);
  bulbGeometry.setAttribute('aFlicker', flicker);
  // The very same attributes, so switching the lens off takes its light off the post.
  for (const { geometry } of [bases, poles, arms, heads]) {
    geometry.setAttribute('aLit', bulbLit);
    geometry.setAttribute('aFlicker', flicker);
  }
  // Never a shadow caster: it is the light source, so casting put a hard blob under every
  // post at a low sun.
  const bulbs = partMesh('world:street-lights:bulbs', bulbGeometry, materials.bulb, count, false);

  // A direct child with exactly one instance per lamp, written beside the lens, on
  // purpose: the prop registry treats every InstancedMesh in this group as one part per
  // lamp (registerWorldProps.ts), so a knocked-over post carries its halo down with it
  // instead of leaving the glow hanging in the air where the lens used to be.
  const haloMesh = halos ? createLampHaloMesh(count, new THREE.Color(BULB_LIT).multiplyScalar(HALO_GAIN), new Float32Array(flickerData)) : null;
  if (haloMesh) haloMesh.name = LAMP_HALOS_NAME;

  const matrix = new THREE.Matrix4();
  const scale = new THREE.Vector3();
  const metal = new THREE.Color();
  lights.forEach((lamp, index) => {
    metal.setHex(METAL_COLOR[lamp.style]);
    for (const mesh of [poles, arms, heads]) mesh.setColorAt(index, metal);
    const shape = LAMP_SHAPES[lamp.style];
    const girth = POLE_GIRTH[lamp.style];
    matrix.makeRotationY(lamp.yaw);
    matrix.scale(scale.set(girth, LAMP_BASE_HEIGHT, girth));
    matrix.setPosition(lamp.x, lamp.y, lamp.z);
    bases.setMatrixAt(index, matrix);

    // Above the casing rather than through it: what flies off when the lamp breaks is the
    // column, and a column drawn from the ground would take the base with it.
    matrix.makeRotationY(lamp.yaw);
    matrix.scale(scale.set(girth, shape.poleHeight - LAMP_BASE_HEIGHT, girth));
    matrix.setPosition(lamp.x, lamp.y + LAMP_BASE_HEIGHT, lamp.z);
    poles.setMatrixAt(index, matrix);

    if (shape.outreach > 0) {
      matrix.makeRotationY(lamp.facing);
      matrix.scale(scale.set(1, 1, shape.outreach));
      matrix.setPosition(lamp.x, lamp.y + shape.poleHeight - ARM_THICKNESS / 2, lamp.z);
    } else {
      // At the post rather than at the origin: the prop registry stores each part
      // relative to its lamp, and a part parked at the origin would be "relative" by the
      // lamp's whole distance from it.
      matrix.makeScale(0, 0, 0);
      matrix.setPosition(lamp.x, lamp.y, lamp.z);
    }
    arms.setMatrixAt(index, matrix);

    const lens = lampLensPosition(lamp);
    const head = HEAD_SIZE[lamp.style];
    matrix.makeRotationY(lamp.facing);
    matrix.scale(scale.set(head[0], head[1], head[2]));
    matrix.setPosition(lens.x, lens.y + HEAD_LIFT[lamp.style], lens.z);
    heads.setMatrixAt(index, matrix);

    const lensScale = LENS_SCALE[lamp.style];
    matrix.makeRotationY(lamp.facing);
    matrix.scale(scale.set(lensScale[0], lensScale[1], lensScale[2]));
    matrix.setPosition(lens.x, lens.y, lens.z);
    bulbs.setMatrixAt(index, matrix);
    haloMesh?.setMatrixAt(index, matrix);
  });
  const records = lights.map((lamp, index) => ({
    id: `runtime:street-light:${index}:${lamp.x.toFixed(2)}:${lamp.z.toFixed(2)}`,
    category: 'object',
    title: 'Street light',
    source: 'runtime',
    properties: { kind: 'street_light', style: lamp.style },
  } satisfies WorldInspectionRecord));
  for (const mesh of [bases, poles, arms, heads, bulbs]) {
    mesh.userData[INSPECTION_USER_DATA_KEY] = records;
    mesh.instanceMatrix.needsUpdate = true;
  }

  group.add(bases, poles, arms, heads, bulbs);
  if (haloMesh) {
    haloMesh.instanceMatrix.needsUpdate = true;
    group.add(haloMesh);
  }
  const lit = new THREE.Color(BULB_LIT).multiplyScalar(BULB_LIT_GAIN);
  const thrown = new THREE.Color(BULB_LIT).multiplyScalar(POST_GLOW);
  return {
    group,
    setNight(nightFactor: number) {
      // Lens, halo and the pool under the post all follow the one strike curve, so no
      // part of a lamp is ever on while another is off.
      const level = lampStrike(nightFactor);
      materials.bulb.color.copy(DARK_LENS).lerp(lit, level);
      glow.value.copy(thrown).multiplyScalar(level);
      if (haloMesh) setLampHaloLevel(haloMesh, level);
    },
    setTime(timeSeconds: number) {
      time.value = timeSeconds;
      if (haloMesh) setLampHaloTime(haloMesh, timeSeconds);
    },
    setArrivals(times: readonly number[]) {
      if (haloMesh) setLampHaloArrivals(haloMesh, times);
    },
    setLit(index: number, isLit: boolean) {
      if (index < 0 || index >= count) return;
      const value = isLit ? 1 : 0;
      if (bulbLit.getX(index) !== value) {
        bulbLit.setX(index, value);
        bulbLit.addUpdateRange(index, 1);
        bulbLit.needsUpdate = true;
      }
      if (haloMesh) setLampHaloInstanceLit(haloMesh, index, isLit);
    },
  };
}

/**
 * What a lamp breaks into, in the frame its prop is registered in (turned by `yaw`):
 * the casing, left standing; the column above it; and the head, the arm and luminaire,
 * lens and halo together, turning about the lens and thrown on past the column, which is
 * what makes a lamp hit at speed read as coming apart rather than falling over.
 * `facingFromYaw` is the lamp's facing less its yaw: the head hangs that way.
 */
export function streetLightPieces(style: LampStyle, facingFromYaw: number): PropPieceSpec[] {
  const shape = LAMP_SHAPES[style];
  const girth = POLE_GIRTH[style];
  const columnHeight = shape.poleHeight - LAMP_BASE_HEIGHT;
  const lens = lampLensPosition({ x: 0, y: 0, z: 0, yaw: 0, facing: facingFromYaw, onDeck: false, style });
  const [hx, hy, hz] = HEAD_HALF[style];
  const facing = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), facingFromYaw);
  // An arm lamp's head is the arm too: a box from the column out past the luminaire,
  // centred half the outreach back toward the column from the lens.
  const reach = shape.outreach;
  const headCollider = reach > 0
    ? collider(
      box(hx, hy, reach / 2 + hz),
      new THREE.Vector3(-Math.sin(facingFromYaw) * reach / 2, HEAD_LIFT[style] / 2, -Math.cos(facingFromYaw) * reach / 2),
      facing,
    )
    : collider(box(hx, hy, hz), new THREE.Vector3(0, HEAD_LIFT[style] / 2, 0), facing);
  return [
    { name: 'base', parts: [{ mesh: 'world:street-lights:bases' }], origin: new THREE.Vector3(0, LAMP_BASE_HEIGHT / 2, 0), colliders: [], stays: true },
    {
      name: 'column',
      parts: [{ mesh: 'world:street-lights:poles' }],
      origin: new THREE.Vector3(0, LAMP_BASE_HEIGHT + columnHeight / 2, 0),
      colliders: [collider(box(0.09 * girth, columnHeight / 2, 0.09 * girth))],
    },
    {
      name: 'head',
      parts: ['arms', 'heads', 'bulbs', 'halos'].map((part) => ({ mesh: `world:street-lights:${part}` })),
      origin: new THREE.Vector3(lens.x, lens.y, lens.z),
      colliders: [headCollider],
      kick: { along: 1.5, up: 1, spin: 3 },
    },
  ];
}
