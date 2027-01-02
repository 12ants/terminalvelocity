/**
 * Draws the horde in three draws, however many there are: the near ones, the rest with a third of
 * the corners, and the soft shade under those on the ground. A zombie is eleven numbers; its
 * body is read out of the baked textures (hordeBake.ts) by the vertex shader.
 *
 * The one patched material this takes is what three's own ways cost more than: skinning three
 * hundred skeletons, a draw for each frame of each clip, or every corner written here.
 *
 * They cast no real shadow, as the night's enemies do not: a moving caster has the whole shadow
 * map drawn again. Those out of the camera's sight are not sent at all.
 */
import * as THREE from 'three';
import { setInstanceCount } from '@/world/render/instanceCount';
import { bakeHordeJob, CLIPS, type HordeBake } from './hordeBake';
import { HORDE, type HordeZombie } from './hordeMind';

/** Everyone up, and room for those still falling. */
const MOST = HORDE.size + 160;
/** Most drawn in full, and the metres from the camera they are within when there are fewer. */
const MOST_NEAR = 56;
const NEAR = 14;
/** Metres from the camera the shade is seen to. */
const SHADE_REACH = 32;
const SHADE_SIDES = 8;
const SHADE_STRENGTH = 0.42;
const SHADE_LIFT = 0.05;
/** Poses baked a frame while the first of a horde are on their way: done in half a second. */
const POSES_PER_FRAME = 4;
const LYING_LIFT = 0.13;
const HIT_FLASH_SECONDS = 0.1;
/** Radius round a zombie's middle it is all inside, arms and all. */
const GIRTH = 1.5;

interface HordeUniforms {
  [name: string]: THREE.IUniform<THREE.Texture | null>;
  uHordePoses: THREE.IUniform<THREE.Texture | null>;
  uHordeCoats: THREE.IUniform<THREE.Texture | null>;
}

const VERTEX_PARS = /* glsl */ `
uniform highp sampler2D uHordePoses;
uniform highp sampler2D uHordeCoats;
// Place and heading; the two frames, how far between them, and the coat; tipped back, size, white.
attribute vec4 hordePlace;
attribute vec4 hordePose;
attribute vec3 hordeState;
varying vec4 vHorde;
`;
const VERTEX = /* glsl */ `
vec3 transformed;
{
  vec3 held = mix(
    texelFetch(uHordePoses, ivec2(gl_VertexID, int(hordePose.x)), 0).xyz,
    texelFetch(uHordePoses, ivec2(gl_VertexID, int(hordePose.y)), 0).xyz,
    hordePose.z) * hordeState.y;
  float tipS = sin(hordeState.x);
  float tipC = cos(hordeState.x);
  held = vec3(held.x, held.y * tipC + held.z * tipS, held.z * tipC - held.y * tipS);
  float turnS = sin(hordePlace.w);
  float turnC = cos(hordePlace.w);
  transformed = hordePlace.xyz + vec3(held.x * turnC + held.z * turnS, held.y, held.z * turnC - held.x * turnS);
  vHorde = texelFetch(uHordeCoats, ivec2(gl_VertexID, int(hordePose.w)), 0);
  vHorde.rgb = mix(vHorde.rgb * vHorde.rgb, vec3(1.0), hordeState.z);
}
`;

/** Flat-shaded, so it needs no normals: three takes them from the surface itself. */
function createHordeMaterial(uniforms: HordeUniforms): THREE.MeshLambertMaterial {
  // A little self-lit, as the night's enemies are.
  const material = new THREE.MeshLambertMaterial({ flatShading: true, emissive: 0x0b0d10 });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERTEX_PARS}`)
      .replace('#include <begin_vertex>', VERTEX);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec4 vHorde;')
      .replace('#include <color_fragment>', 'diffuseColor.rgb *= vHorde.rgb;')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += vHorde.rgb * vHorde.a;');
  };
  material.customProgramCacheKey = () => 'horde';
  return material;
}

class Crowd {
  readonly geometry = new THREE.InstancedBufferGeometry();
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.MeshLambertMaterial>;
  readonly uniforms: HordeUniforms = { uHordePoses: { value: null }, uHordeCoats: { value: null } };
  count = 0;
  private bake: HordeBake | null = null;
  private job: Generator<void, HordeBake, void> | null = null;
  private readonly place: THREE.InstancedBufferAttribute;
  private readonly pose: THREE.InstancedBufferAttribute;
  private readonly state: THREE.InstancedBufferAttribute;

  constructor(readonly lean: boolean, readonly most: number) {
    const numbers = (size: number) => new THREE.InstancedBufferAttribute(new Float32Array(most * size), size).setUsage(THREE.DynamicDrawUsage);
    this.place = numbers(4);
    this.pose = numbers(4);
    this.state = numbers(3);
    this.geometry.setAttribute('hordePlace', this.place);
    this.geometry.setAttribute('hordePose', this.pose);
    this.geometry.setAttribute('hordeState', this.state);
    // Three wants one; the corners' places are the texture's.
    this.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(3), 3));
    this.geometry.instanceCount = 0;
    this.mesh = new THREE.Mesh(this.geometry, createHordeMaterial(this.uniforms));
    this.mesh.name = lean ? 'combat:horde-far' : 'combat:horde-near';
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.visible = false;
    this.mesh.raycast = () => {};
  }

  /** Takes the baking on by `poses`: whether it is done. Not begun before there is a horde, which
   * most games never have. */
  prepare(poses: number): boolean {
    if (this.bake) return true;
    this.job ??= bakeHordeJob(this.lean);
    for (let k = 0; k < poses; k += 1) {
      const step = this.job.next();
      if (!step.done) continue;
      const bake = step.value;
      this.bake = bake;
      this.job = null;
      this.uniforms.uHordePoses.value = bake.poses;
      this.uniforms.uHordeCoats.value = bake.coats;
      this.geometry.setIndex(new THREE.BufferAttribute(bake.index, 1));
      this.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(bake.corners * 3), 3));
      return true;
    }
    return false;
  }

  put(zombie: HordeZombie, now: number, ox: number, oy: number, oz: number): void {
    if (this.count >= this.most || !this.bake) return;
    const at = this.count;
    this.count += 1;
    const { from, count } = CLIPS[zombie.clip];
    const frame = (zombie.phase - Math.floor(zombie.phase)) * count;
    const whole = Math.min(count - 1, Math.floor(frame));
    this.pose.setXYZW(at, from + whole, from + ((whole + 1) % count), frame - whole, zombie.id % this.bake.coatCount);
    let tip = 0;
    let size = 1 + ((zombie.id * 7) % 11 - 5) * 0.012;
    if (zombie.diedAt !== null) {
      const since = now - zombie.diedAt;
      const down = Math.min(1, since / 0.45);
      tip = down * down * Math.PI * 0.48;
      // Into the ground it lies on, at the last.
      size *= Math.max(0.01, Math.min(1, (HORDE.dyingSeconds - since) / 0.3));
    }
    // On its back it lies on its back's thickness, not through the ground.
    this.place.setXYZW(at, zombie.x - ox, zombie.y - oy + Math.sin(tip) * LYING_LIFT, zombie.z - oz, zombie.heading);
    this.state.setXYZ(at, tip, size, now - zombie.hitAt < HIT_FLASH_SECONDS ? 0.8 : 0);
  }

  send(): void {
    this.geometry.instanceCount = this.count;
    this.mesh.visible = this.count > 0;
    if (this.count === 0) return;
    for (const attribute of [this.place, this.pose, this.state]) {
      attribute.clearUpdateRanges();
      attribute.addUpdateRange(0, this.count * attribute.itemSize);
      attribute.needsUpdate = true;
    }
  }

  dispose(): void {
    this.geometry.dispose();
    this.mesh.material.dispose();
    this.bake?.dispose();
  }
}

export interface HordeModels {
  group: THREE.Group;
  draw(zombies: readonly HordeZombie[], now: number, camera: THREE.Camera): void;
  dispose(): void;
}

export function createHordeModels(): HordeModels {
  const near = new Crowd(false, MOST_NEAR);
  const far = new Crowd(true, MOST);

  const shadeGeometry = new THREE.BufferGeometry();
  const rim = Array.from({ length: SHADE_SIDES }, (_, k) => (k / SHADE_SIDES) * Math.PI * 2);
  shadeGeometry.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, ...rim.flatMap((a) => [Math.sin(a) * 0.46, 0, Math.cos(a) * 0.46])], 3));
  shadeGeometry.setAttribute('color', new THREE.Float32BufferAttribute([0, 0, 0, SHADE_STRENGTH, ...rim.flatMap(() => [0, 0, 0, 0])], 4));
  shadeGeometry.setIndex(rim.flatMap((_, k) => [0, 1 + k, 1 + ((k + 1) % SHADE_SIDES)]));
  const shade = new THREE.InstancedMesh(
    shadeGeometry, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false }), HORDE.size,
  );
  shade.name = 'combat:horde-shade';
  shade.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  shade.frustumCulled = false;
  shade.matrixAutoUpdate = false;
  shade.raycast = () => {};
  // Identity but for the place, which is all that is written from here on.
  for (let k = 0; k < HORDE.size; k += 1) shade.setMatrixAt(k, new THREE.Matrix4());
  setInstanceCount(shade, 0);

  const group = new THREE.Group();
  group.name = 'combat:horde';
  group.add(near.mesh, far.mesh, shade);

  const frustum = new THREE.Frustum();
  const seen = new THREE.Matrix4();
  const body = new THREE.Sphere(new THREE.Vector3(), GIRTH);
  let nearReach = NEAR;
  let empty = true;

  return {
    group,
    draw(zombies, now, camera) {
      if (zombies.length === 0 && empty) return;
      near.count = far.count = 0;
      let shaded = 0;
      empty = zombies.length === 0;
      // The far ones first: nobody is near yet.
      if (!empty && far.prepare(POSES_PER_FRAME) && near.prepare(POSES_PER_FRAME)) {
        // Kept near them: ten kilometres from the origin a float is a millimetre wide.
        group.position.set(Math.round(zombies[0].x), Math.round(zombies[0].y), Math.round(zombies[0].z));
        const { x: ox, y: oy, z: oz } = group.position;
        frustum.setFromProjectionMatrix(
          seen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), camera.coordinateSystem, camera.reversedDepth,
        );
        const eye = camera.matrixWorld.elements;
        const matrices = shade.instanceMatrix.array;
        for (const zombie of zombies) {
          body.center.set(zombie.x, zombie.y + 0.9, zombie.z);
          if (!frustum.intersectsSphere(body)) continue;
          const dx = zombie.x - eye[12];
          const dy = zombie.y - eye[13];
          const dz = zombie.z - eye[14];
          const away = dx * dx + dy * dy + dz * dz;
          if (away < nearReach * nearReach && near.count < near.most) near.put(zombie, now, ox, oy, oz);
          else far.put(zombie, now, ox, oy, oz);
          // Under those who are on their way: a crowd standing still is its own shade.
          if (zombie.clip !== 'run' || zombie.onOthers || away > SHADE_REACH * SHADE_REACH || shaded >= HORDE.size) continue;
          const at = shaded * 16 + 12;
          matrices[at] = zombie.x - ox;
          matrices[at + 1] = zombie.y - oy + SHADE_LIFT;
          matrices[at + 2] = zombie.z - oz;
          shaded += 1;
        }
        // The nearest are the ones drawn in full, without sorting them: the circle comes in
        // while it holds too many. The gap between the two limits keeps it from hunting.
        if (near.count >= MOST_NEAR) nearReach *= 0.94;
        else if (near.count < MOST_NEAR * 0.7) nearReach = Math.min(NEAR, nearReach * 1.02);
      }
      near.send();
      far.send();
      setInstanceCount(shade, shaded);
      if (shaded > 0) {
        shade.instanceMatrix.clearUpdateRanges();
        shade.instanceMatrix.addUpdateRange(0, shaded * 16);
        shade.instanceMatrix.needsUpdate = true;
      }
    },
    dispose() {
      group.removeFromParent();
      near.dispose();
      far.dispose();
      shadeGeometry.dispose();
      shade.material.dispose();
      shade.dispose();
    },
  };
}
