import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';

import { applyPropFade, createLodFadeUniforms, setLodFade } from '@/world/render/lodFade';
import { createViewRuns } from '@/world/render/viewRuns';
import { createViewWatch, VIEW_MOVE } from '@/world/render/viewWatch';

const COUNT = 1_000;
/** A strip of small triangles two metres apart along x, from -1 000 to 1 000. */
function strip(indexed: boolean): THREE.Mesh {
  const at = new Float32Array(COUNT * 9);
  for (let face = 0; face < COUNT; face += 1) {
    const x = (face - COUNT / 2) * 2;
    at.set([x, 0, 0, x + 1, 0, 0, x, 0, 1], face * 9);
  }
  const geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(at, 3));
  if (indexed) geometry.setIndex(Array.from({ length: COUNT * 3 }, (_value, corner) => corner));
  return new THREE.Mesh(geometry, new THREE.MeshBasicMaterial());
}

/** At (x, 0), looking along +x, or -x. */
function cameraAt(x: number, toward = 1): THREE.PerspectiveCamera {
  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 5_000);
  camera.position.set(x, 2, 0);
  camera.lookAt(x + toward, 2, 0);
  camera.updateMatrixWorld();
  return camera;
}

/** The x of each triangle a mesh is drawn with. */
function drawnAt(mesh: THREE.Mesh): number[] {
  const { index, drawRange, attributes } = mesh.geometry;
  const xs: number[] = [];
  for (let corner = drawRange.start; corner < drawRange.start + drawRange.count; corner += 3) xs.push(attributes.position.getX(index!.getX(corner)));
  return xs;
}

const shadow = (mesh: THREE.Mesh, hook: 'onBeforeShadow' | 'onAfterShadow') =>
  (mesh[hook] as (...args: unknown[]) => void)(null, mesh, null, null, mesh.geometry, null, null);

describe('the view watch', () => {
  it('is the same view until the camera has moved, turned or zoomed, or the fog has changed', () => {
    const watch = createViewWatch();
    const view = watch.look(cameraAt(0), 400);
    expect(watch.look(cameraAt(1), 404)).toBe(view);
    expect(watch.look(cameraAt(VIEW_MOVE + 1), 400)).not.toBe(view);
    const back = watch.look(cameraAt(VIEW_MOVE + 1, -1), 400);
    expect(watch.look(cameraAt(VIEW_MOVE + 1, -1), 400)).toBe(back);
    expect(watch.look(cameraAt(VIEW_MOVE + 1, -1), 300)).not.toBe(back);
  });

  it('has another view to pick for some way before the last is outgrown', () => {
    const watch = createViewWatch();
    const view = watch.look(cameraAt(0), 400);
    const next = watch.look(cameraAt(VIEW_MOVE - 1), 400);
    expect(next).not.toBe(view);
    expect([watch.outgrown(view), watch.outgrown(next)]).toEqual([false, false]);
    watch.look(cameraAt(VIEW_MOVE + 1), 400);
    expect([watch.outgrown(view), watch.outgrown(next)]).toEqual([true, false]);
    // Gone back to, it is still outgrown: what was picked since may have been thrown away.
    watch.look(cameraAt(0), 400);
    expect(watch.outgrown(view)).toBe(true);
  });

  it('stands a lens that widens a little, as one does with speed', () => {
    const watch = createViewWatch();
    const camera = cameraAt(0);
    const view = watch.look(camera, 400);
    const widen = (fov: number) => {
      camera.fov = fov;
      camera.updateProjectionMatrix();
      return watch.look(camera, 400);
    };
    expect(widen(66)).toBe(view);
    expect(widen(80)).not.toBe(view);
    expect(watch.outgrown(view)).toBe(false);
    widen(90);
    expect(watch.outgrown(view)).toBe(true);
    // Zoomed in, there is less to pick.
    const wide = widen(90);
    expect(widen(30)).not.toBe(wide);
  });

  it('sees to the fog and no further, and without any as far as there is', () => {
    const watch = createViewWatch();
    watch.look(cameraAt(0), 400);
    expect(watch.sees(300, 0, 0, 1, 1, 1)).toBe(true);
    expect(watch.sees(900, 0, 0, 1, 1, 1)).toBe(false);
    expect(watch.sees(900, 0, 0, 600, 1, 1)).toBe(true);
    expect(watch.sees(-200, 0, 0, 1, 1, 1)).toBe(false);
    watch.look(cameraAt(0), Infinity);
    expect(watch.sees(900, 0, 0, 1, 1, 1)).toBe(true);
  });
});

describe('the runs in view', () => {
  for (const indexed of [false, true]) {
    it(`draws those of ${indexed ? 'an indexed' : 'a plain'} mesh in its own order, and gives it back whole`, () => {
      const mesh = strip(indexed);
      const whole = mesh.geometry;
      const runs = createViewRuns();
      const watch = createViewWatch();
      runs.before([mesh], watch, watch.look(cameraAt(0), 400));
      const xs = drawnAt(mesh);
      expect(xs.length).toBeLessThan(COUNT / 2);
      // Everything from the camera to where the fog closes, none left out.
      for (let x = 0; x <= 400; x += 2) expect(xs).toContain(x);
      // Behind it only the margin, and what is left of a run.
      expect(Math.min(...xs)).toBeGreaterThan(-150);
      expect([...xs].sort((a, b) => a - b)).toEqual(xs);
      runs.after();
      expect(mesh.geometry).toBe(whole);
      expect(whole.drawRange.count).toBe(Infinity);

      // Turned round.
      runs.before([mesh], watch, watch.look(cameraAt(0, -1), 400));
      expect(drawnAt(mesh)).toContain(-400);
      expect(drawnAt(mesh)).not.toContain(400);
      runs.after();
    });
  }

  it('never asks for more corners to be uploaded than there are, its last run half full', () => {
    const mesh = strip(true);
    const corners = mesh.geometry.index!.count;
    expect(corners % 48).not.toBe(0);
    const runs = createViewRuns();
    const watch = createViewWatch();
    runs.before([mesh], watch, watch.look(cameraAt(-1_100), 5_000));
    const { index, drawRange } = mesh.geometry;
    expect(drawRange.count).toBe(corners);
    for (const { start, count } of index!.updateRanges) expect(start + count).toBeLessThanOrEqual(index!.array.length);
  });

  it('leaves out what is thinner than a quarter of a pixel, more of it the fewer pixels there are', () => {
    const mesh = strip(false);
    mesh.userData.viewDetail = { size: 0.2 };
    const runs = createViewRuns();
    const farthest = (focal: number) => {
      const watch = createViewWatch();
      runs.before([mesh], watch, watch.look(cameraAt(0), 900) + focal, undefined, focal);
      const x = Math.max(...drawnAt(mesh));
      runs.after();
      return x;
    };
    expect(farthest(250)).toBeGreaterThan(200);
    expect(farthest(250)).toBeLessThan(200 + VIEW_MOVE + 32);
    expect(farthest(500)).toBeGreaterThan(400);
  });

  it('leaves out only the upright part of a pavement, from close by', () => {
    const mesh = strip(true);
    const position = mesh.geometry.attributes.position as THREE.BufferAttribute;
    // Every other triangle stands on its edge.
    for (let face = 1; face < COUNT; face += 2) position.setXYZ(face * 3 + 2, (face - COUNT / 2) * 2, 1, 0);
    mesh.userData.viewDetail = { uprightSize: 0.1 };
    const runs = createViewRuns();
    const watch = createViewWatch();
    const view = watch.look(cameraAt(0), 400);
    // Told apart in one frame, measured in the next.
    for (let frame = 0; frame < 2; frame += 1) {
      runs.before([mesh], watch, view, undefined, 250);
      runs.after();
    }
    runs.before([mesh], watch, view, undefined, 250);
    const xs = drawnAt(mesh);
    const flat = xs.filter((x) => ((x / 2) + COUNT / 2) % 2 === 0);
    const upright = xs.filter((x) => ((x / 2) + COUNT / 2) % 2 === 1);
    expect(flat).toEqual([...flat].sort((a, b) => a - b));
    expect(Math.max(...flat)).toBeGreaterThan(398);
    expect(upright).toContain(98);
    expect(Math.max(...upright)).toBeLessThan(100 + VIEW_MOVE + 64);
    runs.after();
  });

  it('leaves out the slivers along a kerb before the kerb itself, and none of the paving', () => {
    const mesh = strip(true);
    const position = mesh.geometry.attributes.position as THREE.BufferAttribute;
    // In fours: paving, a sliver of paving, a stone's bevel, a stone's side.
    const kinds = new Float32Array(COUNT * 3);
    for (let face = 0; face < COUNT; face += 1) {
      const x = (face - COUNT / 2) * 2;
      const kind = face % 4;
      if (kind === 1 || kind === 2) position.setXYZ(face * 3 + 2, x, 0, 0.02);
      if (kind === 3) position.setXYZ(face * 3 + 2, x, 1, 0);
      kinds.fill(kind > 1 ? 1 : 0, face * 3, face * 3 + 3);
    }
    mesh.geometry.setAttribute('kind', new THREE.BufferAttribute(kinds, 1));
    mesh.userData.viewDetail = { uprightSize: 0.2, trim: { size: 0.05, thinner: 0.04, of: ['kind', 0, 1] } };
    const runs = createViewRuns();
    const watch = createViewWatch();
    const view = watch.look(cameraAt(0), 400);
    for (let frame = 0; frame < 2; frame += 1) {
      runs.before([mesh], watch, view, undefined, 250);
      runs.after();
    }
    runs.before([mesh], watch, view, undefined, 250);
    const farthest = [0, 1, 2, 3].map((kind) => Math.max(...drawnAt(mesh).filter((x) => ((x / 2) + COUNT / 2) % 4 === kind)));
    expect(farthest[0]).toBeGreaterThan(390);
    expect(farthest[1]).toBeGreaterThan(390);
    // Seen to 50 m and to 200 m, and a run of sixteen past that: they are 128 m long here.
    expect(farthest[2]).toBeGreaterThan(48);
    expect(farthest[2]).toBeLessThan(50 + VIEW_MOVE + 128);
    expect(farthest[3]).toBeGreaterThan(farthest[2]);
    expect(farthest[3]).toBeLessThan(200 + VIEW_MOVE + 128);
    runs.after();
    // All of it is there again, and once each.
    expect(mesh.geometry.index!.count).toBe(COUNT * 3);
  });

  it('draws the far part of a street with fewer triangles, once they are made', async () => {
    const mesh = strip(true);
    mesh.userData.viewDetail = { coarse: { size: 0.1 } };
    // Stands in for meshoptimizer: every other triangle.
    const runs = createViewRuns(async () => (corners) => corners.filter((_corner, at) => Math.floor(at / 3) % 2 === 0));
    const watch = createViewWatch();
    const roots = [mesh];
    /** What is seen where a metre is `focal` pixels, a metre off. */
    const seenAt = (focal: number) => {
      const view = watch.look(cameraAt(-1_000), 5_000);
      runs.before(roots, watch, view, Infinity, focal);
      const xs = drawnAt(mesh);
      runs.after();
      return xs;
    };
    seenAt(500);
    seenAt(500);
    await Promise.resolve();
    for (let frame = 0; frame < 5; frame += 1) seenAt(500);
    // A tenth of a metre is a quarter of a pixel at 200 m; pieces of 256 triangles are 512 m.
    const xs = seenAt(500);
    expect(xs.filter((x) => x < -488)).toHaveLength(256);
    expect(xs.filter((x) => x >= -488)).toHaveLength((COUNT - 256) / 2);
    expect(xs).toEqual([...xs].sort((a, b) => a - b));
    expect(mesh.geometry.index!.count).toBe(COUNT * 3);
  });

  it('picks a few meshes a frame while the last view will do, and all of them once it will not', () => {
    const meshes = [strip(false), strip(false), strip(false)];
    const runs = createViewRuns();
    const watch = createViewWatch();
    /** How many times each has been picked by the end of a frame seen from `x`. */
    const frame = (x: number) => {
      runs.before(meshes, watch, watch.look(cameraAt(x), 400), 1);
      const picked = meshes.map((mesh) => mesh.geometry.index?.version ?? 0);
      runs.after();
      return picked.sort();
    };
    // Measured one a frame, and drawn whole until then.
    expect(frame(0)).toEqual([0, 0, 1]);
    frame(0);
    expect(frame(0)).toEqual([1, 1, 1]);
    expect(frame(10)).toEqual([1, 1, 2]);
    expect(frame(10)).toEqual([1, 2, 2]);
    expect(frame(10)).toEqual([2, 2, 2]);
    expect(frame(10)).toEqual([2, 2, 2]);
    expect(frame(60)).toEqual([3, 3, 3]);
  });

  it('casts a mesh whole, and leaves one that casts nothing out when none of it is in view', () => {
    const caster = strip(false);
    caster.castShadow = true;
    const plain = strip(false);
    const runs = createViewRuns();
    const watch = createViewWatch();
    const view = watch.look(cameraAt(5_000), 400);
    // Measured one a frame.
    for (let frame = 0; frame < 2; frame += 1) {
      runs.after();
      runs.before([caster, plain], watch, view);
    }
    expect(plain.layers.mask).toBe(0);
    expect(caster.layers.mask).toBe(1);
    expect(drawnAt(caster)).toHaveLength(0);
    shadow(caster, 'onBeforeShadow');
    expect(drawnAt(caster)).toHaveLength(COUNT);
    shadow(caster, 'onAfterShadow');
    expect(drawnAt(caster)).toHaveLength(0);
    runs.after();
    expect(plain.layers.mask).toBe(1);
  });

  it('draws a mesh whole that has been written to since, and frees its index with it', () => {
    const mesh = strip(false);
    const runs = createViewRuns();
    const watch = createViewWatch();
    const view = watch.look(cameraAt(0), 400);
    runs.before([mesh], watch, view);
    const freed = vi.fn();
    const drawn = mesh.geometry;
    drawn.addEventListener('dispose', freed);
    runs.after();
    const whole = mesh.geometry;
    expect(whole).not.toBe(drawn);
    whole.attributes.position.needsUpdate = true;
    runs.before([mesh], watch, view);
    expect(mesh.geometry).toBe(whole);
    whole.dispose();
    expect(freed).toHaveBeenCalledOnce();
  });
});

describe('the instances in view', () => {
  /** Posts at each x, each coloured and told its own x. */
  function posts(xs: readonly number[]): THREE.InstancedMesh {
    const geometry = new THREE.IcosahedronGeometry(1, 2);
    geometry.setAttribute('aLit', new THREE.InstancedBufferAttribute(Float32Array.from(xs), 1));
    const mesh = new THREE.InstancedMesh(geometry, new THREE.MeshBasicMaterial(), xs.length);
    mesh.castShadow = true;
    xs.forEach((x, index) => {
      mesh.setMatrixAt(index, new THREE.Matrix4().makeTranslation(x, 0, 0));
      mesh.setColorAt(index, new THREE.Color(x, 0, 0));
    });
    return mesh;
  }
  const told = (mesh: THREE.InstancedMesh, count = mesh.count) => Array.from({ length: count }, (_value, index) => [
    mesh.instanceMatrix.array[index * 16 + 12], mesh.instanceColor!.array[index * 3], mesh.geometry.attributes.aLit.getX(index),
  ]).sort((a, b) => a[0] - b[0]);

  it('draws those, each with its own colour and lamp, and casts all of them', () => {
    const mesh = posts([-300, 50, 900, 100]);
    const { geometry, instanceMatrix, instanceColor } = mesh;
    const runs = createViewRuns();
    const watch = createViewWatch();
    const view = watch.look(cameraAt(0), 400);
    runs.before([mesh], watch, view);
    expect(told(mesh)).toEqual([[50, 50, 50], [100, 100, 100]]);
    shadow(mesh, 'onBeforeShadow');
    expect(told(mesh).map(([x]) => x)).toEqual([-300, 50, 100, 900]);
    shadow(mesh, 'onAfterShadow');
    expect(mesh.count).toBe(2);
    runs.after();
    expect([mesh.geometry, mesh.instanceMatrix, mesh.instanceColor, mesh.count]).toEqual([geometry, instanceMatrix, instanceColor, 4]);
    // For the whole row: what three culls it by.
    expect(mesh.boundingSphere!.radius).toBeGreaterThan(500);

    // A lamp going out shows at once, in the same view.
    const lit = geometry.attributes.aLit as THREE.InstancedBufferAttribute;
    lit.setX(1, 0);
    lit.needsUpdate = true;
    runs.before([mesh], watch, view);
    expect(told(mesh)).toEqual([[50, 50, 0], [100, 100, 100]]);
    runs.after();
  });

  it('neither draws nor casts what stands past its own edge, and follows the player there', () => {
    const mesh = posts([-300, -95, 50, 150]);
    const work = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
    work.position.set(150, 0, 0);
    const group = new THREE.Group().add(mesh, work);
    group.updateMatrixWorld();
    const edge = createLodFadeUniforms();
    setLodFade(edge, 0, 0, 100);
    applyPropFade(group, edge);
    const runs = createViewRuns();
    const watch = createViewWatch();
    const view = watch.look(cameraAt(0), 400);
    runs.before([group], watch, view);
    expect(told(mesh)).toEqual([[50, 50, 50]]);
    expect(work.layers.mask).toBe(0);
    shadow(mesh, 'onBeforeShadow');
    // The one behind the camera throws its shadow into view; those past the edge do not.
    expect(told(mesh).map(([x]) => x)).toEqual([-95, 50]);
    shadow(mesh, 'onAfterShadow');
    runs.after();
    expect([mesh.count, work.layers.mask]).toEqual([4, 1]);

    // In the same view, once the player has walked up to them.
    setLodFade(edge, 50, 0, 100);
    runs.before([group], watch, view);
    expect(told(mesh).map(([x]) => x)).toEqual([50, 150]);
    expect(work.layers.mask).toBe(1);
    runs.after();
  });

  it('draws a row by its simple model once all of it in view is far off, and by its own from any nearer', () => {
    const plain = new THREE.PlaneGeometry();
    const drawnAt = (xs: readonly number[]) => {
      const mesh = posts(xs);
      // At this focal length a thing half a metre across is a quarter of a pixel at 200 m.
      mesh.userData.farModel = { geometry: plain, size: 0.5 };
      const own = mesh.geometry;
      const runs = createViewRuns();
      const watch = createViewWatch();
      runs.before([mesh], watch, watch.look(cameraAt(0), 600), undefined, 100);
      const isPlain = mesh.geometry === plain;
      runs.after();
      expect(mesh.geometry).toBe(own);
      return isPlain;
    };
    expect(drawnAt([300, 350, 360, 370])).toBe(true);
    expect(drawnAt([100, 350, 360, 370])).toBe(false);
    // One close by but behind the camera is not seen.
    expect(drawnAt([-100, 350, 360, 370])).toBe(true);
  });

  it('leaves out an instance too thin to see, and one scaled to nothing', () => {
    const mesh = posts([50, 300, 60, 310]);
    mesh.setMatrixAt(2, new THREE.Matrix4().makeScale(0, 0, 0).setPosition(60, 0, 0));
    mesh.userData.viewDetail = { size: 0.5 };
    const runs = createViewRuns();
    const watch = createViewWatch();
    runs.before([mesh], watch, watch.look(cameraAt(0), 600), undefined, 100);
    expect(told(mesh).map(([x]) => x)).toEqual([50]);
    shadow(mesh, 'onBeforeShadow');
    expect(told(mesh).map(([x]) => x)).toEqual([50, 300, 310]);
    shadow(mesh, 'onAfterShadow');
    runs.after();
  });

  it('passes over a group that is only kept', () => {
    const mesh = posts([50]);
    const kept = new THREE.Group();
    kept.add(mesh);
    kept.visible = false;
    const runs = createViewRuns();
    const watch = createViewWatch();
    const { instanceMatrix } = mesh;
    runs.before([kept], watch, watch.look(cameraAt(0), 400));
    expect(mesh.instanceMatrix).toBe(instanceMatrix);
  });
});
