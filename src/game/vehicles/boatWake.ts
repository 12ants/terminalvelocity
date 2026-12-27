/**
 * The wake behind the boat being driven: the churned strip astern and the two arms that
 * spread from it.
 *
 * A ribbon through the last seconds of where the stern has been, laid again each frame from
 * those places and the simulation's clock, so a pause or a dropped frame changes nothing
 * about it. One small mesh with a lit material of three's own: it darkens with the evening
 * and fades into the haze like everything else, and adds no shader.
 */
import * as THREE from 'three';
import { trafficHash } from './trafficVehicles';

export const WAKE_LIFE = 7;
/** Metres between two places on the ribbon, and how many are kept: enough for the fastest
 * boat's whole WAKE_LIFE. */
const STEP = 2.4;
const PLACES = 72;
/** Over the sheet of water, metres, and drawn after its foam (threeWorld's renderOrder 4). */
const LIFT = 0.035;
const RENDER_ORDER = 5;
const LEAST_SPEED = 0.8;
const FULL_SPEED = 7;
/** Further than this from the last place, she was put there and not driven. */
const MAX_GAP = 12;
/** How fast the arms draw apart, m/s for each side. */
const SPREAD = 0.62;
const FOAM = new THREE.Color(0xe6eef0);

/** Across the ribbon: where a line of vertices lies, as a share of its half width, and how
 * white it is. Dark water between the churn in the middle and each arm. */
const ACROSS: ReadonlyArray<readonly [number, number]> = [
  [-1, 0], [-0.88, 0.8], [-0.62, 0.12], [-0.34, 0.2], [0, 1], [0.34, 0.2], [0.62, 0.12], [0.88, 0.8], [1, 0],
];

interface Place { x: number; y: number; z: number; sideX: number; sideZ: number; born: number; strength: number; beam: number; joined: boolean; along: number }

/** Side of the foam's texture in texels, and in metres of water. */
const FOAM_TEXELS = 64;
const FOAM_METERS = 5;

/** Froth: patches with holes in them, tiling, in the alpha alone. Without it the wake was
 * three smooth white stripes. */
function foamTexture(): THREE.DataTexture {
  const data = new Uint8Array(FOAM_TEXELS * FOAM_TEXELS * 4).fill(255);
  const cells = (size: number, x: number, z: number) => {
    const at = (cx: number, cz: number) => trafficHash(cx % size, cz % size, size) / 4294967296;
    const fx = (x / FOAM_TEXELS) * size;
    const fz = (z / FOAM_TEXELS) * size;
    const cx = Math.floor(fx);
    const cz = Math.floor(fz);
    const tx = THREE.MathUtils.smoothstep(fx - cx, 0, 1);
    const tz = THREE.MathUtils.smoothstep(fz - cz, 0, 1);
    return THREE.MathUtils.lerp(
      THREE.MathUtils.lerp(at(cx, cz), at(cx + 1, cz), tx), THREE.MathUtils.lerp(at(cx, cz + 1), at(cx + 1, cz + 1), tx), tz,
    );
  };
  for (let z = 0; z < FOAM_TEXELS; z += 1) {
    for (let x = 0; x < FOAM_TEXELS; x += 1) {
      const froth = cells(6, x, z) * 0.45 + cells(14, x, z) * 0.35 + cells(30, x, z) * 0.2;
      data[(z * FOAM_TEXELS + x) * 4 + 3] = Math.round(255 * THREE.MathUtils.smoothstep(froth, 0.34, 0.66));
    }
  }
  const texture = new THREE.DataTexture(data, FOAM_TEXELS, FOAM_TEXELS);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

export interface BoatWake {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshLambertMaterial>;
  /** Marks where the stern is this tick. */
  lay(x: number, y: number, z: number, heading: number, speed: number, beam: number, now: number): void;
  /** Once a frame: lays the ribbon out as old as it is, and hides it when it has gone. */
  update(now: number): void;
  dispose(): void;
}

export function createBoatWake(): BoatWake {
  const width = ACROSS.length;
  const geometry = new THREE.BufferGeometry();
  const position = new THREE.BufferAttribute(new Float32Array(PLACES * width * 3), 3).setUsage(THREE.DynamicDrawUsage);
  const color = new THREE.BufferAttribute(new Float32Array(PLACES * width * 4), 4).setUsage(THREE.DynamicDrawUsage);
  const normal = new Float32Array(PLACES * width * 3);
  for (let at = 1; at < normal.length; at += 3) normal[at] = 1;
  geometry.setAttribute('position', position);
  geometry.setAttribute('color', color);
  const uv = new THREE.BufferAttribute(new Float32Array(PLACES * width * 2), 2).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('uv', uv);
  geometry.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  const index: number[] = [];
  for (let place = 0; place < PLACES - 1; place += 1) {
    for (let line = 0; line < width - 1; line += 1) {
      const a = place * width + line;
      index.push(a, a + width, a + 1, a + 1, a + width, a + width + 1);
    }
  }
  geometry.setIndex(index);
  geometry.setDrawRange(0, 0);
  const map = foamTexture();
  const mesh = new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({
    name: 'boat-wake', map, vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
  }));
  mesh.name = 'game:boat-wake';
  // Laid out anew each frame right behind the camera's subject: never worth a bounds check.
  mesh.frustumCulled = false;
  mesh.renderOrder = RENDER_ORDER;
  mesh.raycast = () => {};
  mesh.visible = false;

  /** Newest last. The last one goes with the stern until it is STEP from the one before, so
   * the ribbon always reaches the boat. */
  const places: Place[] = [];

  return {
    mesh,
    lay(x, y, z, heading, speed, beam, now) {
      const strength = THREE.MathUtils.smoothstep(speed, LEAST_SPEED, FULL_SPEED);
      if (strength <= 0) return;
      const head = places.at(-1);
      const before = places.at(-2);
      const moved = head ? Math.hypot(x - head.x, z - head.z) : Infinity;
      const settled = !head || !before || moved > MAX_GAP || Math.hypot(head.x - before.x, head.z - before.z) >= STEP;
      const place = !settled ? head : places.length >= PLACES ? places.shift()! : {} as Place;
      const from = settled ? head : before;
      const gap = from ? Math.hypot(x - from.x, z - from.z) : Infinity;
      if (settled) places.push(place);
      Object.assign(place, {
        x, y, z, sideX: Math.cos(heading), sideZ: -Math.sin(heading), born: now, strength, beam, joined: gap <= MAX_GAP,
        // Started over only at a break: a wrap inside the ribbon would run the whole texture
        // backwards over one step of it.
        along: from && gap <= MAX_GAP ? from.along + gap : 0,
      });
    },
    update(now) {
      while (places.length && now - places[0].born >= WAKE_LIFE) places.shift();
      mesh.visible = places.length > 1;
      if (!mesh.visible) return;
      for (let row = 0; row < places.length; row += 1) {
        const place = places[row];
        const age = Math.max(0, now - place.born) / WAKE_LIFE;
        const half = place.beam * 0.42 + (0.3 + place.strength * SPREAD) * age * WAKE_LIFE;
        // Nothing where it breaks off, so no strip is drawn over the gap of a teleport.
        const next = places[row + 1];
        const ends = !place.joined || (next && !next.joined) ? 0 : 1;
        const white = ends * place.strength * (1 - age) ** 1.4;
        for (let line = 0; line < ACROSS.length; line += 1) {
          const [across, foam] = ACROSS[line];
          const at = row * width + line;
          position.setXYZ(at, place.x + place.sideX * across * half, place.y + LIFT, place.z + place.sideZ * across * half);
          color.setXYZW(at, FOAM.r, FOAM.g, FOAM.b, white * foam);
          uv.setXY(at, (across * half) / FOAM_METERS, place.along / FOAM_METERS);
        }
      }
      const vertices = places.length * width;
      position.clearUpdateRanges();
      position.addUpdateRange(0, vertices * 3);
      position.needsUpdate = true;
      color.clearUpdateRanges();
      color.addUpdateRange(0, vertices * 4);
      color.needsUpdate = true;
      uv.clearUpdateRanges();
      uv.addUpdateRange(0, vertices * 2);
      uv.needsUpdate = true;
      geometry.setDrawRange(0, (places.length - 1) * (width - 1) * 6);
    },
    dispose() {
      geometry.dispose();
      map.dispose();
      mesh.material.dispose();
    },
  };
}
