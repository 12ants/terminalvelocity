/**
 * The lights that say a place still has something to search: a green emergency lamp over the
 * door, its sign lit and its windows glowing from the street, and a battery lantern at each
 * shelf, fridge, till, kitchen and pump nobody has searched yet, lighting what stands round
 * it. A searched spot's lantern goes out, and with the last of them the place goes dark.
 *
 * None of it is a light of the scene's: the number of those is compiled into every lit
 * program and each costs every lit pixel (render/fewLights.ts). What a lantern lights is
 * worked out once, when the place is built, as faces laid a few millimetres over the ones
 * they light and added onto them, so a room of lanterns is one draw, and putting one out
 * rewrites its own corners' colours and nothing else.
 */
import * as THREE from 'three';
import { createLampHaloMesh, LAMP_HALO_RENDER_ORDER, setLampHaloInstanceLit, setLampHaloLevel } from '@/world/props/lampHalos';
import { rectToWorld } from './placeRect';
import type { WorldPlace } from '@/world/types';
import type { PlaceLayout } from './placeLayout';
import type { PlaceGround, Resolver } from './placeMesh';

/** The lanterns inside and on the pumps: the amber of a lamp somebody left burning. */
const LANTERN = new THREE.Color(0xffb054);
/** The lamp over the door. Every street lamp is amber, so the one light to look for down a
 * street is the other side of the wheel: the green of an emergency exit. */
const DOOR_LAMP = new THREE.Color(0x3dff9a);
/** How far a lantern's light reaches, and the door lamp's. */
const LANTERN_REACH = 4;
const DOOR_REACH = 5;
/** Faces are lit at their corners, so a long one is cut into pieces about this big. */
const CELL = 0.75;
const MAX_CELLS = 40;
/** How far off the face it lights a lit face lies, toward the light: in every depth buffer
 * the scene can have (render/depthBias.ts), and less than can be seen from the side. */
const LIFT = 0.006;
/** Off the ground, which the landuse is drawn up to 3 cm over (LANDUSE_PULL). */
const GROUND_LIFT = 0.06;
/** Light fainter than this is not worth a face. */
const FAINTEST = 0.02;
/** Metres from the player over which the light on the ground and the pumps fades out. It
 * takes no fog, which would add the haze's own colour to it. */
const GROUND_FADE = [110, 150] as const;
/** The windows' glow is faint to someone near, who can see in, and full from here on, where
 * the fittings are not drawn (placeLayer's INSIDE_REACH) and it stands for the lit room. */
const WINDOW_NEAR = 12;
const WINDOW_FAR = 70;
/** The door lamp's glow, in metres, and the least of the screen it shrinks to: twice a
 * street lamp's (lampHalos.ts), to be picked out among them from the far end of a street. */
const DOOR_HALO_RADIUS = 3.6;
const DOOR_HALO_MIN_SCREEN = 0.022;
/** The most a glow spreads past its lamp, at the far edge of what is built. */
const HALO_ROOM = 10;
/** Triangles worked through between two yields of the build. */
const FACES_PER_SLICE = 80;
const DARK = new THREE.Color(0.05, 0.05, 0.045);

interface Glow {
  x: number;
  y: number;
  z: number;
  reach: number;
  color: THREE.Color;
}

/** Lit faces as they are worked out, straight into typed arrays: turning lists of numbers into
 * them at the end was 4 ms in one frame for a large station. */
class LitFaces {
  positions = new Float32Array(3 * 2048);
  /** 0..255 a channel. */
  colors = new Uint8Array(3 * 2048);
  indices = new Uint32Array(6 * 1024);
  vertices = 0;
  indexCount = 0;

  /** Adds a corner; `r`, `g` and `b` are 0..1. */
  corner(x: number, y: number, z: number, r: number, g: number, b: number): void {
    const at = this.vertices * 3;
    if (at === this.positions.length) {
      this.positions = doubled(this.positions, new Float32Array(at * 2));
      this.colors = doubled(this.colors, new Uint8Array(at * 2));
    }
    this.positions[at] = x;
    this.positions[at + 1] = y;
    this.positions[at + 2] = z;
    this.colors[at] = Math.min(255, r * 255);
    this.colors[at + 1] = Math.min(255, g * 255);
    this.colors[at + 2] = Math.min(255, b * 255);
    this.vertices += 1;
  }

  triangle(a: number, b: number, c: number): void {
    if (this.indexCount === this.indices.length) this.indices = doubled(this.indices, new Uint32Array(this.indexCount * 2));
    this.indices[this.indexCount] = a;
    this.indices[this.indexCount + 1] = b;
    this.indices[this.indexCount + 2] = c;
    this.indexCount += 3;
  }
}

function doubled<T extends Float32Array | Uint8Array | Uint32Array>(from: T, to: T): T {
  to.set(from);
  return to;
}

/** How much of a light at `glow` a face at (x, y, z) facing (nx, ny, nz) takes, 0..1: gone
 * at the reach, and a little of it past a right angle, as a room's own walls throw it. */
export function glowAt(glow: Pick<Glow, 'x' | 'y' | 'z' | 'reach'>, x: number, y: number, z: number, nx: number, ny: number, nz: number): number {
  const dx = glow.x - x;
  const dy = glow.y - y;
  const dz = glow.z - z;
  const distance = Math.hypot(dx, dy, dz);
  if (distance >= glow.reach) return 0;
  const cosine = distance > 1e-6 ? (dx * nx + dy * ny + dz * nz) / distance : 1;
  const facing = Math.max(0, (cosine + 0.2) / 1.2);
  const left = 1 - distance / glow.reach;
  return facing * left * left;
}

/** Adds the faces of merged boxes (placeMesh's mergeBoxesJob: two triangles a face, a b d
 * and b c d) that `glow` lights, in their own colours. */
function* lightFaces(out: LitFaces, source: THREE.BufferGeometry, glow: Glow): Generator<void, void, void> {
  const p = source.getAttribute('position').array;
  const n = source.getAttribute('normal').array;
  const c = source.getAttribute('color').array;
  let worked = 0;
  for (let face = 0; face < p.length; face += 18) {
    if ((worked += 1) % FACES_PER_SLICE === 0) yield;
    // a, then along to b and to d; a box's face is a parallelogram, so c follows.
    const ax = p[face], ay = p[face + 1], az = p[face + 2];
    const ux = p[face + 3] - ax, uy = p[face + 4] - ay, uz = p[face + 5] - az;
    const vx = p[face + 6] - ax, vy = p[face + 7] - ay, vz = p[face + 8] - az;
    const nx = n[face], ny = n[face + 1], nz = n[face + 2];
    // Behind it, or further off than its plane's distance allows.
    const height = (glow.x - ax) * nx + (glow.y - ay) * ny + (glow.z - az) * nz;
    if (height < -0.8 || height > glow.reach) continue;
    const across = Math.hypot(ux, uy, uz);
    const down = Math.hypot(vx, vy, vz);
    const radius = Math.hypot(across, down) / 2;
    if (Math.hypot(ax + (ux + vx) / 2 - glow.x, ay + (uy + vy) / 2 - glow.y, az + (uz + vz) / 2 - glow.z) > glow.reach + radius) continue;
    const columns = Math.min(MAX_CELLS, Math.max(1, Math.ceil(across / CELL)));
    const rows = Math.min(MAX_CELLS, Math.max(1, Math.ceil(down / CELL)));
    const light = (s: number, t: number) => glowAt(glow, ax + ux * s + vx * t, ay + uy * s + vy * t, az + uz * s + vz * t, nx, ny, nz);
    const corner = (s: number, t: number, level: number) => {
      out.corner(
        ax + ux * s + vx * t + nx * LIFT, ay + uy * s + vy * t + ny * LIFT, az + uz * s + vz * t + nz * LIFT,
        c[face] * glow.color.r * level, c[face + 1] * glow.color.g * level, c[face + 2] * glow.color.b * level,
      );
    };
    for (let row = 0; row < rows; row += 1) {
      for (let column = 0; column < columns; column += 1) {
        const s0 = column / columns, s1 = (column + 1) / columns;
        const t0 = row / rows, t1 = (row + 1) / rows;
        const la = light(s0, t0), lb = light(s1, t0), ld = light(s0, t1), lc = light(s1, t1);
        if (Math.max(la, lb, lc, ld) < FAINTEST) continue;
        const first = out.vertices;
        corner(s0, t0, la);
        corner(s1, t0, lb);
        corner(s1, t1, lc);
        corner(s0, t1, ld);
        // The box's own winding: a, b, d and b, c, d.
        out.triangle(first, first + 1, first + 3);
        out.triangle(first + 1, first + 2, first + 3);
      }
    }
  }
}

/** Adds a round of light on the ground under `glow`, lying along it, out from `nearZ` in
 * the place's frame: the shop's front, which the ground does not go on behind. */
function lightGround(out: LitFaces, resolve: Resolver, glow: Glow, strength: number, nearZ: number): void {
  const spokes = 14;
  const rings = 4;
  const first = out.vertices;
  for (let ring = 0; ring <= rings; ring += 1) {
    const level = (1 - ring / rings) ** 2 * strength;
    for (let spoke = 0; spoke < spokes; spoke += 1) {
      const angle = (spoke / spokes) * Math.PI * 2;
      const x = glow.x + Math.cos(angle) * glow.reach * (ring / rings);
      const z = Math.max(nearZ, glow.z + Math.sin(angle) * glow.reach * (ring / rings));
      const world = rectToWorld(resolve.place.shop, x, z);
      out.corner(
        x, resolve.ground.groundAt(world.x, world.z) + GROUND_LIFT, z,
        glow.color.r * level, glow.color.g * level, glow.color.b * level,
      );
      if (ring === rings) continue;
      const next = (spoke + 1) % spokes;
      const a = first + ring * spokes + spoke;
      const b = first + ring * spokes + next;
      out.triangle(a, b, a + spokes);
      out.triangle(b, b + spokes, a + spokes);
    }
  }
}

/** One mesh of lit faces, and the run of its corners each lantern lights. */
interface LitMesh {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  lit: Uint8Array;
  runs: Array<{ id: string; from: number; to: number }>;
}

export interface LootLights {
  /** What is drawn with the fittings, and what from the street. */
  inside: THREE.Object3D[];
  outside: THREE.Object3D[];
  /** How the sign's own face glows, 0 dark. */
  signGlow: number;
  /** Puts out the lanterns of the spots searched, and the rest with the last of them. */
  setSearched(searched: ReadonlySet<string>): void;
  /** Sets it for the hour (0 day to 1 night) and for how far off the player is. */
  setView(night: number, distance: number): void;
  dispose(): void;
}

/** The lights of a place, built in slices like the rest of it (buildPlaceModelJob), from
 * the merged boxes it is drawn with. */
export function* buildLootLightsJob(
  place: WorldPlace,
  layout: PlaceLayout,
  ground: PlaceGround,
  resolve: Resolver,
  drawn: { shell: THREE.BufferGeometry | null; inside: THREE.BufferGeometry | null; forecourt: THREE.BufferGeometry | null },
): Generator<void, LootLights, void> {
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const spots = layout.spots.filter((spot) => spot.lamp);
  const indoors = spots.filter((spot) => spot.base === 'floor');
  const frontZ = place.shop.halfDepth;
  const doorLamp = { x: layout.door.x, y: ground.floorY + layout.door.height + 0.14, z: frontZ + 0.16 };
  const noRaycast = () => {};

  function* litMesh(name: string, parts: ReadonlyArray<{ id: string; add: (out: LitFaces) => Generator<void, void, void> }>): Generator<void, LitMesh | null, void> {
    const out = new LitFaces();
    const runs: LitMesh['runs'] = [];
    for (const { id, add } of parts) {
      const from = out.vertices * 3;
      yield* add(out);
      runs.push({ id, from, to: out.vertices * 3 });
      yield;
    }
    if (!out.indexCount) return null;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(out.positions.slice(0, out.vertices * 3), 3));
    const lit = out.colors.slice(0, out.vertices * 3);
    geometry.setAttribute('color', new THREE.BufferAttribute(lit.slice(), 3, true));
    geometry.setIndex(new THREE.BufferAttribute(out.indices.slice(0, out.indexCount), 1));
    geometry.computeBoundingSphere();
    geometries.push(geometry);
    const material = new THREE.MeshBasicMaterial({
      vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false,
    });
    materials.push(material);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    // After the roads, which blend and write no depth: see LAMP_HALO_RENDER_ORDER.
    mesh.renderOrder = LAMP_HALO_RENDER_ORDER;
    mesh.raycast = noRaycast;
    return { mesh, lit, runs };
  }

  /** The light a spot's lantern gives: from where the player stands to search it, or the
   * shelf's own face, which is what it should show, would be behind the light. */
  const glowOf = (spot: (typeof spots)[number]): Glow => ({
    x: spot.x, z: spot.z, y: resolve.baseOf(spot) + Math.max(1.3, spot.lamp!.y * 0.8), reach: LANTERN_REACH, color: LANTERN,
  });
  const insideLight = drawn.inside && indoors.length ? yield* litMesh('place:loot:inside', indoors.map((spot) => ({
    id: spot.id,
    add: (out: LitFaces) => lightFaces(out, drawn.inside!, glowOf(spot)),
  }))) : null;
  const doorGlow: Glow = { x: doorLamp.x, y: doorLamp.y, z: doorLamp.z + 0.5, reach: DOOR_REACH, color: DOOR_LAMP };
  const outsideLight = yield* litMesh('place:loot:outside', [
    {
      id: '',
      * add(out: LitFaces) {
        if (drawn.shell) yield* lightFaces(out, drawn.shell, doorGlow);
        lightGround(out, resolve, { ...doorGlow, z: doorGlow.z + 1, reach: 3.6 }, 0.3, frontZ + 0.02);
      },
    },
    ...spots.filter((spot) => spot.base === 'ground').map((spot) => ({
      id: spot.id,
      * add(out: LitFaces) {
        const glow = glowOf(spot);
        if (drawn.forecourt) yield* lightFaces(out, drawn.forecourt, glow);
        lightGround(out, resolve, { ...glow, reach: 2.6 }, 0.25, frontZ + 0.02);
      },
    })),
  ]);
  yield;

  // The lamps themselves: the door's first, then a lantern a spot.
  const lampGeometry = new THREE.BoxGeometry(1, 1, 1);
  const lampMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
  geometries.push(lampGeometry);
  materials.push(lampMaterial);
  const matrix = new THREE.Matrix4();
  const lampsOf = (name: string, at: ReadonlyArray<{ x: number; y: number; z: number; size: readonly [number, number, number] }>, color: THREE.Color) => {
    const bodies = new THREE.InstancedMesh(lampGeometry, lampMaterial, at.length);
    const halos = createLampHaloMesh(at.length, color.clone().multiplyScalar(1.6));
    bodies.name = `place:loot:${name}`;
    halos.name = `place:loot:${name}-glow`;
    at.forEach(({ x, y, z, size }, index) => {
      matrix.makeScale(...size).setPosition(x, y, z);
      bodies.setMatrixAt(index, matrix);
      bodies.setColorAt(index, color);
      halos.setMatrixAt(index, matrix.makeTranslation(x, y, z));
    });
    bodies.raycast = noRaycast;
    // A batch of street lamps' glows is everywhere at once and never culled; a place's are
    // all in one spot, and behind the camera as often as not. Room round them for their size.
    halos.computeBoundingSphere();
    halos.boundingSphere?.set(halos.boundingSphere.center, halos.boundingSphere.radius + HALO_ROOM);
    halos.frustumCulled = true;
    geometries.push(halos.geometry);
    materials.push(halos.material as THREE.Material);
    return { bodies, halos, color };
  };
  const door = lampsOf('door', [{ ...doorLamp, size: [0.6, 0.13, 0.14] }], DOOR_LAMP);
  const doorHalo = (door.halos.material as THREE.ShaderMaterial).uniforms;
  doorHalo.uRadius.value = DOOR_HALO_RADIUS;
  doorHalo.uMinScreen.value = DOOR_HALO_MIN_SCREEN;
  const lanterns = spots.length ? lampsOf('lanterns', spots.map((spot) => ({
    x: spot.lamp!.x, y: resolve.baseOf(spot) + spot.lamp!.y, z: spot.lamp!.z, size: [0.13, 0.19, 0.13] as const,
  })), LANTERN) : null;

  // The windows, seen from outside only: one-sided, so whoever is in the room looks out
  // through clear glass.
  let windows: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> | null = null;
  if (layout.windows.length && indoors.length) {
    const geometry = new THREE.BufferGeometry();
    const positions: number[] = [];
    const indices: number[] = [];
    for (const { x, y, z, width, height, side } of layout.windows) {
      const first = positions.length / 3;
      // Right-handed seen from outside: along the wall with the outside toward the viewer.
      const [alongX, alongZ] = side === 'front' ? [width / 2, 0] : [0, side === 'right' ? -width / 2 : width / 2];
      for (const [along, up] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        positions.push(x + alongX * along, ground.floorY + y + (height / 2) * up, z + alongZ * along);
      }
      indices.push(first, first + 1, first + 2, first, first + 2, first + 3);
    }
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setIndex(indices);
    geometry.computeBoundingSphere();
    const material = new THREE.MeshBasicMaterial({ color: LANTERN, transparent: true, depthWrite: false, toneMapped: false });
    geometries.push(geometry);
    materials.push(material);
    windows = new THREE.Mesh(geometry, material);
    windows.name = 'place:loot:windows';
    windows.raycast = noRaycast;
  }

  let anything = spots.length > 0;
  let anythingInside = indoors.length > 0;
  const putOut = (light: LitMesh | null, lit: (id: string) => boolean) => {
    if (!light) return;
    const attribute = light.mesh.geometry.getAttribute('color') as THREE.BufferAttribute;
    for (const { id, from, to } of light.runs) {
      if (from === to) continue;
      if (lit(id)) attribute.array.set(light.lit.subarray(from, to), from);
      else attribute.array.fill(0, from, to);
    }
    attribute.needsUpdate = true;
  };

  const lights: LootLights = {
    inside: insideLight ? [insideLight.mesh] : [],
    outside: [outsideLight?.mesh, door.bodies, door.halos, lanterns?.bodies, lanterns?.halos, windows].filter((object) => !!object),
    signGlow: 0,
    setSearched(searched) {
      const left = (id: string) => !searched.has(id);
      anything = spots.some((spot) => left(spot.id));
      anythingInside = indoors.some((spot) => left(spot.id));
      putOut(insideLight, left);
      putOut(outsideLight, (id) => (id === '' ? anything : left(id)));
      door.bodies.setColorAt(0, anything ? DOOR_LAMP : DARK);
      door.bodies.instanceColor!.needsUpdate = true;
      setLampHaloInstanceLit(door.halos, 0, anything);
      if (!lanterns) return;
      spots.forEach((spot, index) => {
        lanterns.bodies.setColorAt(index, left(spot.id) ? LANTERN : DARK);
        setLampHaloInstanceLit(lanterns.halos, index, left(spot.id));
      });
      lanterns.bodies.instanceColor!.needsUpdate = true;
    },
    setView(night, distance) {
      const near = 1 - THREE.MathUtils.smoothstep(distance, GROUND_FADE[0], GROUND_FADE[1]);
      if (insideLight) insideLight.mesh.material.color.setScalar(THREE.MathUtils.lerp(0.9, 1.3, night));
      if (outsideLight) {
        // By day a lamp leaves nothing to see on sunlit ground.
        outsideLight.mesh.material.color.setScalar(THREE.MathUtils.lerp(0.3, 1.2, night) * near);
        outsideLight.mesh.visible = near > 0;
      }
      door.bodies.visible = near > 0;
      setLampHaloLevel(door.halos, anything ? THREE.MathUtils.lerp(0.5, 1, night) : 0);
      if (lanterns) {
        lanterns.bodies.visible = near > 0;
        setLampHaloLevel(lanterns.halos, anything && near > 0 ? THREE.MathUtils.lerp(0.4, 0.8, night) * near : 0);
      }
      if (windows) {
        windows.visible = anythingInside;
        windows.material.opacity = THREE.MathUtils.lerp(0.1, 0.95, THREE.MathUtils.smoothstep(distance, WINDOW_NEAR, WINDOW_FAR))
          * THREE.MathUtils.lerp(0.6, 1, night);
      }
      lights.signGlow = anything ? THREE.MathUtils.lerp(0.25, 0.9, night) : 0;
    },
    dispose() {
      for (const geometry of geometries) geometry.dispose();
      for (const material of materials) material.dispose();
      door.bodies.dispose();
      door.halos.dispose();
      lanterns?.bodies.dispose();
      lanterns?.halos.dispose();
    },
  };
  lights.setSearched(new Set());
  return lights;
}
