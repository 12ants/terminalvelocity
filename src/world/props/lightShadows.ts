/**
 * Shadows in the street lamps' and lit boards' light, for whatever the player is.
 *
 * Those lights are pools baked into the lamp light map (lampLightMap.ts), not real lights,
 * and the scene's shaders never sample a real light's shadow map, so a shadow-casting
 * light per lamp would cost every lit fragment in the scene a light and still draw
 * nothing. What a shadow does to a pool is take light out of it along a line pointing away
 * from the lamp, so that is what is drawn: a dark decal on the ground, laid over its ups and
 * downs, as strong as the pool is at that spot. It never darkens more light than there is to
 * lose, and it is nothing at all by day, when the sun's own shadow map does the job.
 *
 * On foot the decal is the body's own outline from the light (bodySilhouettes.ts), so it
 * starts under each foot and moves with the legs, sharp there and softer the farther it
 * falls. A bus or a car, dozens of meshes and mostly over its own shadow, gets a soft patch.
 *
 * Only the few strongest lights near the one caster are drawn (MAX_LIGHT_SHADOWS decals),
 * because a lamp every 45 m puts several in reach of anyone and each is a draw.
 */
import * as THREE from 'three';

import { LAMP_POOL_SHAPE, lampPoolFalloff, lampStrike, NO_SIGN_SPILL_RADIUS } from './lampLightMap';
import { lampLensPosition, type LampPlacement } from './streetLights';
import { SILHOUETTE_TILE, type BodySilhouettes, type SilhouetteRenderer } from './bodySilhouettes';
import { LAMP_HALO_RENDER_ORDER } from './lampHalos';
import { NO_SIGN_LIGHT_HEIGHT, type NoSignPlacement } from './noSigns';
import { flickerSpecForPosition, lightLevel, signFlicker, type FlickerSpec } from '@/world/render/lightFlicker';
import { withGroundSurfacePull } from '@/world/render/depthBias';
import { SIGNAL_SPILL_RADIUS, signalLightPosition, type TrafficSignal } from '@/world/roads/trafficLights';

export const MAX_LIGHT_SHADOWS = 3;
/** A light this low would throw a shadow to infinity; past this it just ends. */
const MAX_SHADOW_LENGTH = 7;
/** Where a shadow about to be cut short by MAX_SHADOW_LENGTH starts to fade out instead. */
const LONG_SHADOW = 4;
/** Lift off the ground. No more than that: whatever is under it at the foot of the body is
 * darkened with the ground, and at 5 cm that was the shoes. The ground pull does the rest. */
const SHADOW_LIFT = 0.015;
/** The round shadow of a body with shadows off: how dark, its radius in the body's own, and
 * how far over the ground, metres, the body is when the last of it has gone. */
const CONTACT = { density: 0.45, size: 1.5, gone: 3 } as const;
/** How wide the light is, as the soft edge sees it, metres. */
const LIGHT_SIZE = 0.35;
/** Where along a shadow the ground under it is asked for, as shares of its length: closer
 * together by the feet, where a gap would show. */
const DRAPE = [0, 0.12, 0.25, 0.4, 0.55, 0.7, 0.85, 1] as const;
/** The steepest a shadow follows the ground: past it is a wall's foot or a quay's edge, and it
 * carries on rather than climbing or dropping. */
const MAX_DRAPE_SLOPE = 1;
/** The body has to move this far, metres, before the ground under its shadows is asked again. */
const DRAPE_STEP = 0.02;
/** Darkest a shadow takes its pool, at the pool's centre. */
const SHADOW_DENSITY = 0.8;

/** One light that can be shaded: a point in the air over a pool on the ground. */
export interface LightShadowSource {
  /** Stable prop id matching the lamp or board that casts this light. */
  id?: string;
  /** Where the light is. */
  x: number;
  z: number;
  /** Height of the light itself, absolute. */
  lightY: number;
  /** Centre and reach of the pool it bakes, which sets how strong its shadows are. */
  poolX: number;
  poolZ: number;
  radius: number;
  /** Its real light (lampLightRig.ts) is too faint beside its pool to be seen shading it, so
   * its shadow is drawn here even where the real lights cast theirs. */
  poolOnly?: boolean;
  /** Its flicker: a shadow is no darker than the light it is taken out of. Steady without. */
  flicker?: FlickerSpec;
}

/** Whatever stands in the light and should throw a shadow of it. */
export interface LightShadowCaster {
  x: number;
  z: number;
  /** Height of the ground at its feet. */
  y: number;
  /** Half its width, metres. */
  radius: number;
  height: number;
  /** The body itself, for its outline; without it the shadow is a soft patch. */
  body?: THREE.Object3D;
  /** How far any of the body gets from its middle on the ground, metres; its `radius` and an
   * arm's reach unless given. */
  reach?: number;
  /** Height of whatever is stood on at a spot. Flat at `y` without. */
  groundAt?: (x: number, z: number) => number;
  /** The most shadows to draw, up to MAX_LIGHT_SHADOWS. */
  limit?: number;
  /** Shadows are off: a small round one under the body (createContactShadow) and no other. */
  contactOnly?: boolean;
  /** Only the lights marked `poolOnly`: the others have real lights casting real shadows. */
  poolOnly?: boolean;
}

export interface LightShadow {
  /** Unit direction on the ground, away from the light. */
  dirX: number;
  dirZ: number;
  length: number;
  /** How much longer than MAX_SHADOW_LENGTH it would be, 0 (LONG_SHADOW or under) to 1. */
  clipped: number;
  /** Across at the feet, and how many times that it is at the far end. */
  width: number;
  spread: number;
  /** 0..1 of the light that the caster takes away right here. */
  strength: number;
}

/** A street lamp's light: its lens, over the pool it throws toward the lane. */
export function lampShadowSources(lamps: readonly LampPlacement[]): LightShadowSource[] {
  return lamps.map((lamp) => {
    const lens = lampLensPosition(lamp);
    return {
      ...(lamp.id ? { id: lamp.id } : {}),
      x: lens.x,
      z: lens.z,
      lightY: lens.y,
      poolX: lamp.x + Math.sin(lamp.facing) * LAMP_POOL_SHAPE[lamp.style].reach,
      poolZ: lamp.z + Math.cos(lamp.facing) * LAMP_POOL_SHAPE[lamp.style].reach,
      radius: LAMP_POOL_SHAPE[lamp.style].along,
      poolOnly: true,
      flicker: flickerSpecForPosition(lamp.x, lamp.z, 'street_light'),
    };
  });
}

/** A lit board shines both ways from the middle of its face. */
export function signShadowSources(signs: readonly NoSignPlacement[]): LightShadowSource[] {
  return signs.map((sign) => ({
    ...(sign.id ? { id: sign.id } : {}),
    x: sign.x,
    z: sign.z,
    lightY: (sign.y ?? 0) + NO_SIGN_LIGHT_HEIGHT,
    poolX: sign.x,
    poolZ: sign.z,
    radius: NO_SIGN_SPILL_RADIUS,
    flicker: signFlicker(sign),
  }));
}

/** A traffic light shines both ways from its mast, as a board does. */
export function trafficSignalShadowSources(signals: readonly TrafficSignal[]): LightShadowSource[] {
  return signals.map((signal) => ({
    ...(signal.id ? { id: signal.id } : {}),
    x: signal.x,
    z: signal.z,
    lightY: signalLightPosition(signal, 1).y,
    poolX: signal.x,
    poolZ: signal.z,
    radius: SIGNAL_SPILL_RADIUS,
  }));
}

/**
 * The shadow `caster` throws on the ground by `source`: straight away from the light, its
 * length d·h / (H − h) for a light of height H, clamped. Null outside the pool.
 */
export function lightShadow(source: LightShadowSource, caster: LightShadowCaster): LightShadow | null {
  const strength = lampPoolFalloff(Math.hypot(caster.x - source.poolX, caster.z - source.poolZ), source.radius);
  if (strength <= 0) return null;
  const dx = caster.x - source.x;
  const dz = caster.z - source.z;
  const distance = Math.hypot(dx, dz);
  const lightHeight = source.lightY - caster.y;
  const clearance = Math.max(lightHeight - caster.height, 0.35);
  const length = (distance * caster.height) / clearance;
  return {
    // Right under the light there is no way for it to point, and no length to show it.
    dirX: distance > 1e-3 ? dx / distance : 1,
    dirZ: distance > 1e-3 ? dz / distance : 0,
    length: Math.min(MAX_SHADOW_LENGTH, length),
    clipped: THREE.MathUtils.smoothstep(length, LONG_SHADOW, MAX_SHADOW_LENGTH),
    width: caster.radius * 2,
    spread: Math.min(3, (clearance + caster.height) / clearance),
    strength,
  };
}

/**
 * How dark each shadow is drawn, strongest light first, of `found` sorted that way: the
 * light's share of all that falls here, since a shadow takes out one light and leaves the
 * others'. The last ones fade as a light left out comes level with them, so that one passing
 * another changes places unseen. Pure.
 */
export function shadowShares(strengths: readonly number[], limit: number): number[] {
  const total = Math.max(1, strengths.reduce((sum, strength) => sum + strength, 0));
  const leftOut = strengths[limit] ?? 0;
  return strengths.slice(0, limit).map((strength) => (
    (strength / total) * Math.min(1, Math.max(0, (strength - leftOut) / (0.25 * strength)))
  ));
}

const VERTEX_SHADER = `
  uniform mat4 uToTexture;

  varying vec2 vGround;
  varying vec4 vOutline;

  #include <common>
  #include <logdepthbuf_pars_vertex>

  void main() {
    // Metres along the shadow from the middle of the body, and across it.
    vGround = uv;
    vOutline = uToTexture * vec4(position, 1.0);
    #include <begin_vertex>
    #include <project_vertex>
    #include <logdepthbuf_vertex>
  }
`;

/** The body's outline read back along the line to the light, or a soft patch: either way
 * sharp at the feet and softer away from them, as the penumbra of a light with some width. */
const FRAGMENT_SHADER = `
  #define SILHOUETTE_TILE ${SILHOUETTE_TILE.toFixed(1)}

  uniform float uStrength;
  uniform float uLength;
  uniform float uClipped;
  uniform float uHalfWidth;
  uniform float uSpread;
  uniform bool uHasOutline;
  uniform sampler2D uOutlines;
  // The tile's sides in the texture, and what a tile's side is of the texture's.
  uniform vec2 uTile;
  // The soft edge at the feet and per metre from them, in tiles.
  uniform vec2 uSoft;

  varying vec2 vGround;
  varying vec4 vOutline;

  #include <common>
  #include <logdepthbuf_pars_fragment>

  float outline(vec2 at, vec2 offset, float level) {
    // Never the next tile's body, nor its half texel.
    vec2 uv = at + offset * vec2(uTile.y - uTile.x, 1.0);
    uv.x = clamp(uv.x, uTile.x + 0.004, uTile.y - 0.004);
    return textureLod(uOutlines, uv, level).a;
  }

  void main() {
    float along = clamp(vGround.x / max(uLength, 0.001), 0.0, 1.0);
    float body = 0.0;
    if (uHasOutline) {
      if (vOutline.w > 0.0) {
        vec2 at = vOutline.xy / vOutline.w;
        float soft = min(uSoft.x + uSoft.y * max(vGround.x, 0.0), 0.085);
        // Texels as wide as the gap between two samples.
        float level = clamp(log2(soft * SILHOUETTE_TILE * 0.5), 0.0, 3.0);
        vec2 near = vec2(0.5, 0.0) * soft;
        vec2 far = vec2(0.7071, 0.7071) * soft;
        body = 0.2 * outline(at, vec2(0.0), level)
          + 0.125 * (outline(at, near.xy, level) + outline(at, -near.xy, level)
            + outline(at, near.yx, level) + outline(at, -near.yx, level))
          + 0.075 * (outline(at, far, level) + outline(at, -far, level)
            + outline(at, vec2(far.x, -far.y), level) + outline(at, vec2(-far.x, far.y), level));
      }
    } else {
      // Distance to the line the shadow lies along, so it is round at both ends.
      float reach = uHalfWidth * mix(1.0, uSpread, along);
      float off = length(vec2(vGround.x - clamp(vGround.x, 0.0, uLength), vGround.y));
      body = 1.0 - smoothstep(reach * mix(0.45, 0.1, along), reach * 1.25, off);
    }
    // One cut short has to be gone where it is cut; a whole one only thins towards the head.
    float fade = 1.0 - mix(0.45, 1.0, uClipped) * smoothstep(0.25, 1.0, along);
    gl_FragColor = vec4(0.0, 0.0, 0.0, body * fade * uStrength);

    #include <logdepthbuf_fragment>
  }
`;

export interface LightShadowBatch {
  group: THREE.Group;
  /** `nightFactor` (0..1): the lights are on, and so shadows, at the lamps' own strike. */
  setNight(nightFactor: number): void;
  /** The clock the lights flicker by. Shows from the next setCaster. */
  setTime(timeSeconds: number): void;
  /** Where the one thing that throws shadows stands now, or null for nothing. Cheap every
   * frame: it scans the lights once and draws the strongest few. */
  setCaster(caster: LightShadowCaster | null): void;
  /** Draws the outlines the shadows on show are cut from. Every frame, before the scene. */
  drawOutlines(renderer: SilhouetteRenderer): void;
  /** Stops a knocked-over lamp or board from casting fallback shadow decals. */
  setDisabled(id: string): void;
}

/** A strip of quads over DRAPE, two corners a row, whose corners move with its shadow. */
function shadowStrip(): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  for (const [name, size] of [['position', 3], ['uv', 2]] as const) {
    const attribute = new THREE.BufferAttribute(new Float32Array(DRAPE.length * 2 * size), size);
    attribute.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute(name, attribute);
  }
  const index: number[] = [];
  for (let row = 0; row < DRAPE.length - 1; row += 1) {
    const a = row * 2;
    index.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
  }
  geometry.setIndex(index);
  return geometry;
}

interface Decal {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  /** What its strip was last laid for. */
  laid: { x: number; y: number; z: number; dirX: number; dirZ: number; length: number; width: number };
}

function createDecal(group: THREE.Group, index: number, silhouettes: BodySilhouettes | null): Decal {
  const material = new THREE.ShaderMaterial({
    vertexShader: VERTEX_SHADER,
    fragmentShader: withGroundSurfacePull(FRAGMENT_SHADER),
    uniforms: {
      uStrength: { value: 0 },
      uLength: { value: 1 },
      uClipped: { value: 0 },
      uHalfWidth: { value: 0 },
      uSpread: { value: 1 },
      uHasOutline: { value: false },
      uOutlines: { value: silhouettes?.texture ?? null },
      uToTexture: { value: new THREE.Matrix4() },
      uTile: { value: silhouettes?.tileRange(index, new THREE.Vector2()) ?? new THREE.Vector2() },
      uSoft: { value: new THREE.Vector2() },
    },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const mesh = new THREE.Mesh(shadowStrip(), material);
  mesh.name = `${group.name}:${index}`;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  // After the roads, which blend and write no depth: see LAMP_HALO_RENDER_ORDER.
  mesh.renderOrder = LAMP_HALO_RENDER_ORDER + 1;
  mesh.visible = false;
  mesh.matrixAutoUpdate = false;
  group.add(mesh);
  return { mesh, laid: { x: NaN, y: NaN, z: NaN, dirX: 0, dirZ: 0, length: 0, width: 0 } };
}

/** Lays a decal's strip over the ground from behind the body to past the shadow's end. */
function lay(
  { mesh, laid }: Decal,
  shadow: Pick<LightShadow, 'dirX' | 'dirZ' | 'length'>,
  from: LightShadowCaster,
  back: number,
  halfWidth: number,
): void {
  const length = shadow.length + back;
  if (Math.hypot(from.x - laid.x, from.y - laid.y, from.z - laid.z) < DRAPE_STEP
    && laid.dirX === shadow.dirX && laid.dirZ === shadow.dirZ
    && Math.abs(laid.length - length) < DRAPE_STEP && laid.width === halfWidth) return;
  Object.assign(laid, { x: from.x, y: from.y, z: from.z, dirX: shadow.dirX, dirZ: shadow.dirZ, length, width: halfWidth });
  const position = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
  const uv = mesh.geometry.getAttribute('uv') as THREE.BufferAttribute;
  // From the ground under the body, which in the middle of a jump is not at its feet.
  const under = from.groundAt ? from.groundAt(from.x, from.z) - from.y : 0;
  let height = Number.isFinite(under) ? under : 0;
  let previous = 0;
  DRAPE.forEach((share, row) => {
    const along = -back + (length + back) * share;
    const x = shadow.dirX * along;
    const z = shadow.dirZ * along;
    if (from.groundAt) {
      const ground = from.groundAt(from.x + x, from.z + z) - from.y;
      const steepest = MAX_DRAPE_SLOPE * (row === 0 ? back : along - previous);
      if (Number.isFinite(ground) && Math.abs(ground - height) <= Math.max(0.2, steepest)) height = ground;
    }
    previous = along;
    for (const side of [-1, 1]) {
      const corner = row * 2 + (side > 0 ? 1 : 0);
      const across = side * halfWidth;
      position.setXYZ(corner, x - shadow.dirZ * across, height + SHADOW_LIFT, z + shadow.dirX * across);
      uv.setXY(corner, along, across);
    }
  });
  position.needsUpdate = true;
  uv.needsUpdate = true;
  mesh.position.set(from.x, from.y, from.z);
  // By hand: the world's layers have their transforms fixed where they stood when they
  // went in (stillTransforms.ts), and every shadow lay unseen at the world's origin.
  mesh.updateMatrix();
  mesh.matrixWorldNeedsUpdate = true;
}

/** `silhouettes` outlives a batch, which goes with its street layer; without it every shadow
 * is a patch. */
export function createLightShadows(
  sources: readonly LightShadowSource[],
  silhouettes: BodySilhouettes | null = null,
): LightShadowBatch {
  const group = new THREE.Group();
  group.name = 'world:light-shadows';
  if (!sources.length) {
    return { group, setNight: () => {}, setTime: () => {}, setCaster: () => {}, drawOutlines: () => {}, setDisabled: () => {} };
  }

  const decals = Array.from({ length: MAX_LIGHT_SHADOWS }, (_, index) => createDecal(group, index, silhouettes));

  const light = new THREE.Vector3();
  const centre = new THREE.Vector3();
  const toWorld = new THREE.Matrix4();
  let strike = 0;
  let now = 0;
  let caster: LightShadowCaster | null = null;
  let outlines = 0;
  const disabled = new Set<string>();
  const apply = () => {
    outlines = 0;
    const found: Array<{ source: LightShadowSource; shadow: LightShadow }> = [];
    if (caster && strike > 0.02) {
      for (const source of sources) {
        if (source.id && disabled.has(source.id)) continue;
        if (caster.poolOnly && !source.poolOnly) continue;
        if (Math.abs(source.poolX - caster.x) > source.radius || Math.abs(source.poolZ - caster.z) > source.radius) continue;
        const shadow = lightShadow(source, caster);
        if (!shadow) continue;
        if (source.flicker) shadow.strength *= lightLevel(source.flicker, now);
        if (shadow.strength > 0) found.push({ source, shadow });
      }
      found.sort((a, b) => b.shadow.strength - a.shadow.strength);
    }
    const limit = Math.min(MAX_LIGHT_SHADOWS, caster?.limit ?? MAX_LIGHT_SHADOWS);
    const shares = shadowShares(found.map(({ shadow }) => shadow.strength), limit);
    decals.forEach((decal, index) => {
      const { mesh } = decal;
      mesh.visible = !!caster && (shares[index] ?? 0) > 0;
      if (!mesh.visible || !caster) return;
      const { source, shadow } = found[index];
      const uniforms = mesh.material.uniforms;
      const reach = caster.reach ?? caster.radius + 0.4;
      const radius = Math.hypot(caster.height / 2, reach);
      light.set(source.x, source.lightY, source.z);
      centre.set(caster.x, caster.y + caster.height / 2, caster.z);
      const outlined = !!silhouettes && !!caster.body && silhouettes.aim(index, light, centre, radius);
      if (outlined) outlines = index + 1;
      // Room for the soft edge all round, and for an arm or a leg out behind.
      const halfWidth = outlined ? reach * shadow.spread : caster.radius * shadow.spread * 1.3;
      lay(decal, shadow, caster, outlined ? reach : caster.radius * 1.3, halfWidth);
      if (silhouettes && outlined) {
        silhouettes.toTexture(index, uniforms.uToTexture.value).multiply(toWorld.makeTranslation(caster.x, caster.y, caster.z));
        const tilesPerMetre = 0.39 / radius;
        uniforms.uSoft.value.set(0.025 * tilesPerMetre * 2, (LIGHT_SIZE / light.distanceTo(centre)) * tilesPerMetre);
      }
      uniforms.uHasOutline.value = outlined;
      uniforms.uLength.value = shadow.length;
      uniforms.uClipped.value = shadow.clipped;
      uniforms.uHalfWidth.value = shadow.width / 2;
      uniforms.uSpread.value = shadow.spread;
      uniforms.uStrength.value = shares[index] * SHADOW_DENSITY * strike;
    });
  };

  return {
    group,
    setNight(nightFactor) {
      strike = lampStrike(nightFactor);
      apply();
    },
    setTime(timeSeconds) {
      now = timeSeconds;
    },
    setCaster(next) {
      caster = next;
      apply();
    },
    drawOutlines(renderer) {
      if (caster?.body) silhouettes?.draw(renderer, caster.body, outlines);
    },
    setDisabled(id) {
      if (disabled.has(id)) return;
      disabled.add(id);
      apply();
    },
  };
}

export interface ContactShadow {
  group: THREE.Group;
  setCaster(caster: LightShadowCaster | null): void;
}

/** The small round shadow right under the player when shadows are switched off, by day and by
 * night, so that the body still stands on the ground. With shadows on it is not drawn: the
 * body's own meet its feet. */
export function createContactShadow(): ContactShadow {
  const group = new THREE.Group();
  group.name = 'world:contact-shadow';
  const decal = createDecal(group, 0, null);
  const { mesh } = decal;
  const { uniforms } = mesh.material;
  uniforms.uLength.value = 0;
  return {
    group,
    setCaster(caster) {
      const ground = caster?.groundAt?.(caster.x, caster.z) ?? caster?.y ?? 0;
      const strength = caster ? 1 - THREE.MathUtils.smoothstep(caster.y - ground, 0, CONTACT.gone) : 0;
      mesh.visible = strength > 0;
      if (!caster || !mesh.visible) return;
      const radius = caster.radius * CONTACT.size;
      // The patch's soft edge runs a quarter past its radius.
      lay(decal, { dirX: 1, dirZ: 0, length: 0 }, caster, radius * 1.3, radius * 1.3);
      uniforms.uHalfWidth.value = radius;
      uniforms.uStrength.value = strength * CONTACT.density;
    },
  };
}
