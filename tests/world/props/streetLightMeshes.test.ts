import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { streetLightProps } from '@/world/props/registerWorldProps';
import { createStreetLightInstances, createStreetLightMaterials, LAMP_BASE_HEIGHT } from '@/world/props/streetLightMeshes';
import { LAMP_SHAPES, lampLensPosition, type LampPlacement } from '@/world/props/streetLights';

/** Three lamps beside a road running along z at x=0, one of each style, all facing it. */
const lamps: LampPlacement[] = [
  { x: 5.4, z: 0, y: 0, yaw: 0, facing: -Math.PI / 2, onDeck: false, style: 'arm' },
  { x: -5.4, z: 45, y: 0.6, yaw: 0, facing: Math.PI / 2, onDeck: false, style: 'post' },
  { x: 3.3, z: 90, y: 6, yaw: 0, facing: -Math.PI / 2, onDeck: true, style: 'deck' },
];

const PART_NAMES = ['bases', 'poles', 'arms', 'heads', 'bulbs', 'halos'].map((part) => `world:street-lights:${part}`);

function part(group: THREE.Object3D, name: string): THREE.InstancedMesh {
  return group.getObjectByName(`world:street-lights:${name}`) as THREE.InstancedMesh;
}

/** World-space bounds of one instance of a part. */
function instanceBox(mesh: THREE.InstancedMesh, index: number): THREE.Box3 {
  const matrix = new THREE.Matrix4();
  mesh.getMatrixAt(index, matrix);
  mesh.geometry.computeBoundingBox();
  return mesh.geometry.boundingBox!.clone().applyMatrix4(matrix);
}

describe('createStreetLightInstances', () => {
  it('holds exactly one instance per lamp in every part, in lamp order', () => {
    const { group } = createStreetLightInstances(lamps, true);
    const meshes = group.children.filter((child): child is THREE.InstancedMesh => child instanceof THREE.InstancedMesh);
    expect(meshes.map((mesh) => mesh.name)).toEqual(PART_NAMES);
    for (const mesh of meshes) expect(mesh.count).toBe(lamps.length);
  });

  it('draws nothing of a lamp above its style\'s top, and reaches it', () => {
    // What a tree's crown is told to clear (pavementOccupancy.ts): too low, and a crown
    // admitted over a lantern swallowed its cap.
    const { group } = createStreetLightInstances(lamps, false);
    lamps.forEach((lamp, index) => {
      const highest = Math.max(...['poles', 'arms', 'heads', 'bulbs'].map((name) => instanceBox(part(group, name), index).max.y));
      expect(highest - lamp.y).toBeCloseTo(LAMP_SHAPES[lamp.style].top, 6);
    });
  });

  it('stands each column at its style\'s height on its base, on the surface under it', () => {
    const { group } = createStreetLightInstances(lamps, false);
    const poles = part(group, 'poles');
    const bases = part(group, 'bases');
    lamps.forEach((lamp, index) => {
      const base = instanceBox(bases, index);
      expect(base.min.y).toBeCloseTo(lamp.y);
      expect(base.max.y).toBeCloseTo(lamp.y + LAMP_BASE_HEIGHT);
      const box = instanceBox(poles, index);
      expect(box.min.y).toBeCloseTo(lamp.y + LAMP_BASE_HEIGHT);
      expect(box.max.y).toBeCloseTo(lamp.y + LAMP_SHAPES[lamp.style].poleHeight);
    });
  });

  it('runs the arm out over the road from an arm column, and draws no arm on the others', () => {
    const { group } = createStreetLightInstances(lamps, false);
    const arms = part(group, 'arms');
    const arm = instanceBox(arms, 0);
    // From the column toward the centreline, by the outreach, at the top of the column.
    expect(arm.max.x).toBeCloseTo(lamps[0].x);
    expect(arm.min.x).toBeCloseTo(lamps[0].x - LAMP_SHAPES.arm.outreach);
    expect(arm.max.y).toBeCloseTo(LAMP_SHAPES.arm.poleHeight);
    for (const index of [1, 2]) {
      const box = instanceBox(arms, index);
      expect(box.max.clone().sub(box.min).length()).toBe(0);
      // Collapsed at its own post, not at the origin, so the prop frame stays local.
      expect(box.min.x).toBeCloseTo(lamps[index].x);
      expect(box.min.z).toBeCloseTo(lamps[index].z);
    }
  });

  it('puts every lens, housing and halo where lampLensPosition says the light is', () => {
    const { group } = createStreetLightInstances(lamps, true);
    const bulbs = part(group, 'bulbs');
    const heads = part(group, 'heads');
    const halos = part(group, 'halos');
    lamps.forEach((lamp, index) => {
      const lens = lampLensPosition(lamp);
      const centre = instanceBox(bulbs, index).getCenter(new THREE.Vector3());
      expect(centre.x).toBeCloseTo(lens.x);
      expect(centre.y).toBeCloseTo(lens.y);
      expect(centre.z).toBeCloseTo(lens.z);
      const halo = new THREE.Vector3().setFromMatrixPosition(
        new THREE.Matrix4().fromArray(halos.instanceMatrix.array, index * 16),
      );
      expect(halo.distanceTo(centre)).toBeLessThan(1e-6);
      // The housing caps the lens from above, over the same spot.
      const head = instanceBox(heads, index).getCenter(new THREE.Vector3());
      expect(head.y).toBeGreaterThan(lens.y);
      expect(Math.hypot(head.x - lens.x, head.z - lens.z)).toBeLessThan(1e-6);
    });
    // The arm luminaire is a flat lens lying along the arm, not a ball.
    const armLens = instanceBox(bulbs, 0);
    expect(armLens.max.x - armLens.min.x).toBeGreaterThan(2 * (armLens.max.y - armLens.min.y));
  });

  it('lights only the lens and the halo at night; the metal stays metal', () => {
    const batch = createStreetLightInstances(lamps, true);
    const lens = part(batch.group, 'bulbs').material as THREE.MeshBasicMaterial;
    const metal = part(batch.group, 'poles').material as THREE.MeshStandardMaterial;
    const metalByDay = metal.color.getHex();
    batch.setNight(0);
    const lensByDay = lens.color.getHex();
    batch.setNight(1);
    expect(lens.color.getHex()).not.toBe(lensByDay);
    expect(metal.color.getHex()).toBe(metalByDay);
    for (const name of ['arms', 'heads']) {
      expect((part(batch.group, name).material as THREE.MeshStandardMaterial).color.getHex()).toBe(metalByDay);
    }
    expect((part(batch.group, 'halos').material as THREE.ShaderMaterial).uniforms.uNight.value).toBe(1);
  });

  it('breaks a lamp into the base it leaves standing, its column and its head', () => {
    const { group } = createStreetLightInstances(lamps, true);
    const props = streetLightProps(group, lamps, 0, 0);
    props.forEach((prop, index) => {
      const lamp = lamps[index];
      const pieces = prop.pieces!;
      expect(pieces.map((piece) => piece.id)).toEqual(['base', 'column', 'head']);
      expect(pieces.map((piece) => piece.stays)).toEqual([true, false, false]);
      expect(pieces[0].parts.map((entry) => entry.mesh.name)).toEqual(['world:street-lights:bases']);
      expect(pieces[1].parts.map((entry) => entry.mesh.name)).toEqual(['world:street-lights:poles']);
      expect(pieces[2].parts.map((entry) => entry.mesh.name).sort()).toEqual(
        ['arms', 'bulbs', 'halos', 'heads'].map((name) => `world:street-lights:${name}`),
      );
      // The head turns about its lens: where lampLensPosition puts it, in the lamp's frame.
      const lens = lampLensPosition(lamp);
      const origin = pieces[2].origin.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), lamp.yaw);
      expect(origin.x + lamp.x).toBeCloseTo(lens.x, 6);
      expect(origin.y + lamp.y).toBeCloseTo(lens.y, 6);
      expect(origin.z + lamp.z).toBeCloseTo(lens.z, 6);
      // The column above the base, as tall as it is drawn.
      const column = pieces[1].colliders[0].shape as { halfExtents: { y: number } };
      expect(column.halfExtents.y * 2).toBeCloseTo(LAMP_SHAPES[lamp.style].poleHeight - LAMP_BASE_HEIGHT);
      expect(pieces[1].origin.y).toBeCloseTo(LAMP_BASE_HEIGHT + (LAMP_SHAPES[lamp.style].poleHeight - LAMP_BASE_HEIGHT) / 2);
      expect(pieces[2].kick.along).toBeGreaterThan(0);
    });
  });

  it('gives a knocked-over lamp every part of itself and a column as tall as it is drawn', () => {
    const { group } = createStreetLightInstances(lamps, true);
    const props = streetLightProps(group, lamps, 0, 0);
    expect(props).toHaveLength(lamps.length);
    props.forEach((prop, index) => {
      expect(prop.parts.map((entry) => [entry.mesh.name, entry.index])).toEqual(PART_NAMES.map((name) => [name, index]));
      const column = prop.colliders[0];
      const halfHeight = (column.shape as { halfExtents: { y: number } }).halfExtents.y;
      expect(halfHeight * 2).toBeCloseTo(LAMP_SHAPES[lamps[index].style].poleHeight);
    });
  });

  it('extinguishes one lamp lens and halo via setLit without touching its neighbours', () => {
    const batch = createStreetLightInstances(lamps, true);
    const bulbs = part(batch.group, 'bulbs');
    const halos = part(batch.group, 'halos');
    expect(Array.from(bulbs.geometry.getAttribute('aLit').array)).toEqual([1, 1, 1]);
    expect(Array.from(halos.geometry.getAttribute('aLit').array)).toEqual([1, 1, 1]);
    batch.setLit(1, false);
    expect(Array.from(bulbs.geometry.getAttribute('aLit').array)).toEqual([1, 0, 1]);
    expect(Array.from(halos.geometry.getAttribute('aLit').array)).toEqual([1, 0, 1]);
  });

  it('throws a lit lamp\'s light on its own post, and takes it off again by day and when it breaks', () => {
    const lights = createStreetLightMaterials();
    const batch = createStreetLightInstances(lamps, true, lights);
    batch.setNight(0);
    expect(lights.glow.value.getHex()).toBe(0);
    batch.setNight(1);
    expect(lights.glow.value.r).toBeGreaterThan(0.1);
    // Most under the cap, next to the lens, and least at the foot.
    const most = (name: string) => Math.max(...part(batch.group, name).geometry.getAttribute('aGlow').array);
    expect(most('heads')).toBeGreaterThan(most('poles'));
    expect(most('poles')).toBeGreaterThan(most('bases'));
    batch.setLit(1, false);
    for (const name of ['bases', 'poles', 'arms', 'heads']) {
      expect(Array.from(part(batch.group, name).geometry.getAttribute('aLit').array)).toEqual([1, 0, 1]);
    }
  });

  it('gives each lamp bulb and halo matching flicker attributes and advances halo uTime via setTime', () => {
    const batch = createStreetLightInstances(lamps, true);
    const bulbs = part(batch.group, 'bulbs');
    const halos = part(batch.group, 'halos');
    expect(Array.from(bulbs.geometry.getAttribute('aFlicker').array)).toEqual(
      Array.from(halos.geometry.getAttribute('aFlicker').array),
    );
    batch.setTime(7.25);
    expect((halos.material as THREE.ShaderMaterial).uniforms.uTime.value).toBe(7.25);
  });
});
