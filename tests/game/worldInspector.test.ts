import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import {
  buildingHighlightGeometry, createWorldInspector, highlightGeometryForIntersection, highlightParts, pickInspected,
  recordForIntersection, roadHighlightGeometry, type InspectorFrame,
} from '@/game/worldInspector';
import { FaceRecords, INSPECTION_USER_DATA_KEY, type WorldInspectionRecord } from '@/world/inspection';

const records: WorldInspectionRecord[] = [
  { id: 'road:a', category: 'road', title: 'Road A', source: 'maplibre', properties: {} },
  { id: 'road:b', category: 'road', title: 'Road B', source: 'maplibre', properties: {} },
];

/** A stand-in for threeWorld.ts's merged per-style-key road mesh: two roads, two
 * triangles (one quad) each, sharing one buffer, with its inspection records by face —
 * road A's faces are `perFaceRecords[0]`'s, road B's `perFaceRecords[1]`'s, as the real
 * merge builds it. */
function mergedRoadMesh(): { mesh: THREE.Mesh; perFaceRecords: WorldInspectionRecord[] } {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(8 * 3), 3));
  geometry.setIndex([0, 1, 2, 2, 1, 3, 4, 5, 6, 6, 5, 7]);
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial());
  const perFaceRecords = records;
  const faces = new FaceRecords();
  for (const record of perFaceRecords.slice(0, 2)) faces.add(record, 2);
  mesh.userData[INSPECTION_USER_DATA_KEY] = faces;
  return { mesh, perFaceRecords };
}

describe('recordForIntersection', () => {
  it('resolves ordinary and instanced inspection records', () => {
    const ordinary = new THREE.Mesh();
    ordinary.userData[INSPECTION_USER_DATA_KEY] = records[0];
    expect(recordForIntersection({ object: ordinary } as unknown as THREE.Intersection)).toBe(records[0]);

    const instanced = new THREE.InstancedMesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial(), 2);
    instanced.userData[INSPECTION_USER_DATA_KEY] = records;
    expect(recordForIntersection({ object: instanced, instanceId: 1 } as unknown as THREE.Intersection)).toBe(records[1]);
  });

  it('rejects missing, stale, and out-of-range instance metadata', () => {
    const mesh = new THREE.InstancedMesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial(), 2);
    mesh.userData[INSPECTION_USER_DATA_KEY] = records;
    expect(recordForIntersection({ object: mesh } as unknown as THREE.Intersection)).toBeNull();
    expect(recordForIntersection({ object: mesh, instanceId: 9 } as unknown as THREE.Intersection)).toBeNull();
    expect(recordForIntersection({ object: new THREE.Mesh() } as unknown as THREE.Intersection)).toBeNull();
  });

  it('falls back to the hit face for a merged, non-instanced mesh', () => {
    const { mesh, perFaceRecords } = mergedRoadMesh();
    expect(recordForIntersection({ object: mesh, faceIndex: 0 } as unknown as THREE.Intersection)).toBe(perFaceRecords[0]);
    expect(recordForIntersection({ object: mesh, faceIndex: 2 } as unknown as THREE.Intersection)).toBe(perFaceRecords[1]);
    expect(recordForIntersection({ object: mesh } as unknown as THREE.Intersection)).toBeNull();
  });
});

describe('highlightGeometryForIntersection', () => {
  it('returns the object geometry unchanged for a single-record hit', () => {
    const mesh = new THREE.Mesh(new THREE.BufferGeometry());
    mesh.userData[INSPECTION_USER_DATA_KEY] = records[0];
    expect(highlightGeometryForIntersection({ object: mesh } as unknown as THREE.Intersection)).toBe(mesh.geometry);
  });

  it('returns the template geometry unchanged for an instanced hit', () => {
    const instanced = new THREE.InstancedMesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial(), 2);
    instanced.userData[INSPECTION_USER_DATA_KEY] = records;
    const result = highlightGeometryForIntersection({ object: instanced, instanceId: 1, faceIndex: 0 } as unknown as THREE.Intersection);
    expect(result).toBe(instanced.geometry);
  });

  it('narrows a merged mesh hit to just the hit road, without touching the source drawRange', () => {
    const { mesh } = mergedRoadMesh();
    const result = highlightGeometryForIntersection({ object: mesh, faceIndex: 2 } as unknown as THREE.Intersection);
    expect(result).not.toBe(mesh.geometry);
    expect(result.index).toBe(mesh.geometry.index);
    // Road B occupies faces 2-3 -> indices [6, 12).
    expect(result.drawRange).toEqual({ start: 6, count: 6 });
    // The source mesh still draws its full geometry — only the highlight helper's copy
    // was narrowed.
    expect(mesh.geometry.drawRange).toEqual({ start: 0, count: Infinity });
  });
});

/** A unit box at `z` on the view axis, with an inspection record. */
function box(id: string, z: number, category: WorldInspectionRecord['category'] = 'object', x = 0): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
  mesh.position.set(x, 0, z);
  mesh.updateMatrixWorld();
  mesh.userData[INSPECTION_USER_DATA_KEY] = { id, category, title: id, source: 'runtime', properties: { kind: id } } satisfies WorldInspectionRecord;
  return mesh;
}

const ahead = () => new THREE.Raycaster(new THREE.Vector3(), new THREE.Vector3(0, 0, -1));

describe('pickInspected', () => {
  it('takes the nearest thing drawn, past the player and anything hidden', () => {
    const player = box('player', -3);
    const hidden = box('hidden', -5);
    hidden.visible = false;
    const inHiddenGroup = box('culled', -6);
    const group = new THREE.Group();
    group.visible = false;
    group.add(inHiddenGroup);
    expect(pickInspected(ahead(), [box('far', -20), player, hidden, inHiddenGroup, box('near', -10)], [player])?.record.id).toBe('near');
  });

  it('gives what lies flush in the ground before the ground, and the ground before what is behind it', () => {
    const ground = box('ground', -10, 'area');
    expect(pickInspected(ahead(), [ground, box('lawn', -10, 'area')])?.record.id).toBe('lawn');
    expect(pickInspected(ahead(), [ground, box('house', -30, 'building')])?.record.id).toBe('ground');
  });

  it('reads the smaller of two areas on one spot, which is the one drawn on top', () => {
    const sizes: Record<string, number> = { quarter: 9000, lawn: 200 };
    const pick = pickInspected(ahead(), [box('lawn', -10, 'area'), box('quarter', -10, 'area')], [], (id) => sizes[id]);
    expect(pick?.record.id).toBe('lawn');
  });

  it('finds a vehicle by any of its parts', () => {
    const vehicle = new THREE.Group();
    vehicle.userData[INSPECTION_USER_DATA_KEY] = { id: 'car', category: 'vehicle', title: 'Car', source: 'runtime', properties: {} };
    const wheel = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
    const body = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
    wheel.position.z = -4;
    body.position.z = -6;
    vehicle.add(wheel, body);
    vehicle.updateMatrixWorld(true);
    const pick = pickInspected(ahead(), [vehicle]);
    expect(pick?.record.id).toBe('car');
    // All of it is lit, not the wheel alone.
    expect(pick && highlightParts(pick).map(({ source }) => source)).toEqual([wheel, body]);
  });
});

describe('highlight shapes', () => {
  it('faces a building outward whichever way its rings are wound, courtyard and all', () => {
    const outer = [{ x: 0, z: 0 }, { x: 10, z: 0 }, { x: 10, z: 10 }, { x: 0, z: 10 }];
    const yard = [{ x: 4, z: 4 }, { x: 6, z: 4 }, { x: 6, z: 6 }, { x: 4, z: 6 }];
    for (const rings of [[outer, yard], [[...outer].reverse(), yard], [outer, [...yard].reverse()]]) {
      const mesh = new THREE.Mesh(
        buildingHighlightGeometry({ id: 'b', height: 5, rings, properties: {} }, 2),
        new THREE.MeshBasicMaterial(),
      );
      const hitFrom = (x: number, y: number, z: number, dx: number, dy: number, dz: number) => new THREE.Raycaster(
        new THREE.Vector3(x, y, z), new THREE.Vector3(dx, dy, dz),
      ).intersectObject(mesh)[0]?.distance;
      expect(hitFrom(-5, 4, 2, 1, 0, 0)).toBeCloseTo(4.88);
      expect(hitFrom(5, 4, 5, 1, 0, 0)).toBeCloseTo(0.88);
      expect(hitFrom(2, 20, 2, 0, -1, 0)).toBeCloseTo(12.88);
      expect(hitFrom(5, 20, 5, 0, -1, 0)).toBeUndefined();
    }
  });

  it('lays a street on the ground, near the point only', () => {
    const geometry = roadHighlightGeometry(
      { id: 'r', kind: 'minor', width: 6, points: [{ x: 0, z: 0 }, { x: 1000, z: 0 }] }, { x: 0, z: 0 }, (x) => x / 10,
    );
    geometry.computeBoundingBox();
    const bounds = geometry.boundingBox as THREE.Box3;
    expect(bounds.max.x).toBeLessThan(130);
    expect(bounds.max.z - bounds.min.z).toBeCloseTo(6);
    expect(bounds.max.y).toBeCloseTo(bounds.max.x / 10 + 0.1);
  });
});

describe('createWorldInspector', () => {
  function setup() {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 100);
    camera.updateMatrixWorld();
    const middle = box('middle', -10);
    const aside = box('aside', -10, 'object', 4);
    scene.add(middle, aside);
    const inspector = createWorldInspector(scene);
    const frame = (time: number, overrides: Partial<InspectorFrame> = {}): InspectorFrame => ({
      time, camera, aim: { x: 0, y: 0 }, moved: false, hold: false, targets: () => [middle, aside], excluded: [],
      viewer: new THREE.Vector3(), world: null, groundAt: () => 0, ...overrides,
    });
    return { scene, camera, inspector, frame, middle };
  }

  it('reads the view as it turns, with no pointer moved', () => {
    const { camera, inspector, frame } = setup();
    expect(inspector.update(frame(0))?.id).toBe('middle');
    expect(inspector.update(frame(300))).toBeUndefined();
    camera.rotation.y = -Math.atan2(4, 10);
    camera.updateMatrixWorld();
    expect(inspector.update(frame(600))?.id).toBe('aside');
  });

  it('holds on to a thing while the view turns away, and lets go on a second press', () => {
    const { camera, inspector, frame } = setup();
    expect(inspector.update(frame(0, { hold: true }))).toMatchObject({ id: 'middle', held: true });
    camera.rotation.y = Math.PI;
    camera.updateMatrixWorld();
    expect(inspector.update(frame(300, { viewer: new THREE.Vector3(0, 0, 20) }))).toMatchObject({ id: 'middle', held: true, distanceMeters: 30 });
    inspector.release();
    expect(inspector.update(frame(310))).toBeNull();
    camera.rotation.y = 0;
    camera.updateMatrixWorld();
    inspector.update(frame(600, { hold: true }));
    expect(inspector.update(frame(610, { hold: true }))).toMatchObject({ id: 'middle', held: false });
  });

  it('lights nothing once it is off', () => {
    const { scene, inspector, frame } = setup();
    inspector.update(frame(0));
    const highlight = scene.getObjectByName('runtime:inspection-highlight');
    expect(highlight?.children).toHaveLength(1);
    inspector.clear();
    expect(highlight?.children).toHaveLength(0);
  });
});
