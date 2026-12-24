import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { withPavingPattern } from '@/world/roads/pavements';
import { planRoadSurface, planTileSidewalk, tileRamps } from '@/world/roads/roadSurface';
import {
  BACK_LIP, BACK_SINK, KERB_HEIGHT, KERB_STONE_LIP, KERB_STONE_WIDTH, buildSidewalkIndex, buildSidewalkPiece, sidewalkGeometry, tileSidewalkPieceJob,
  type SidewalkGround, type SidewalkPiece,
} from '@/world/roads/sidewalks';
import { ElevationSampler } from '@/world/terrain/elevation';
import { drapeOnLattice } from '@/world/terrain/latticeDrape';

const ROAD = 0.05;
const GROUND = 0.02;
const ground: SidewalkGround = {
  paving: { heightAt: () => GROUND + BACK_LIP, contoursIn: () => [] },
  roadAt: () => ROAD,
};

/** A street along z = 60 with a 2.5m sidewalk either side, as the planner lays it; or
 * along z = `along`, in the tile it falls in. */
function street(over: SidewalkGround = ground, along = 60) {
  const plan = planRoadSurface([{ points: [{ x: 14, z: along }, { x: 114, z: along }], halfWidth: 4, layer: 'carriageway', pavement: 2.5 }]);
  const tile = plan.tiles[0];
  return buildSidewalkPiece(planTileSidewalk(tile), tile.carriageway, over, tile.box);
}

/** Ground that rises and falls under the test street, on an 8m lattice. */
function hills(): ElevationSampler {
  const columns = 20;
  const rows = 12;
  const heights = new Float32Array(columns * rows);
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) heights[row * columns + column] = Math.sin(column * 0.7) * 3 + Math.cos(row * 0.9) * 2;
  }
  return new ElevationSampler({ minX: -8, minZ: 0, cellSize: 8, columns, rows, heights }, 1);
}

/** A geometry's attributes and index as plain numbers. */
function arrays(geometry: THREE.BufferGeometry) {
  return {
    position: Array.from(geometry.getAttribute('position').array),
    normal: Array.from(geometry.getAttribute('normal').array),
    pave: Array.from(geometry.getAttribute('aPave').array),
    blend: Array.from(geometry.getAttribute('aPaveBlend').array),
    index: Array.from(geometry.getIndex()!.array),
  };
}

/** The highest paving top under (x, z), asked of every triangle of every piece. */
function topOfAll(pieces: readonly SidewalkPiece[], px: number, pz: number): number | null {
  let best: number | null = null;
  for (const { top: { x, y, z, indices } } of pieces) {
    for (let at = 0; at < indices.length; at += 3) {
      const a = indices[at], b = indices[at + 1], c = indices[at + 2];
      const det = (z[b] - z[c]) * (x[a] - x[c]) + (x[c] - x[b]) * (z[a] - z[c]);
      if (Math.abs(det) < 1e-12) continue;
      const u = ((z[b] - z[c]) * (px - x[c]) + (x[c] - x[b]) * (pz - z[c])) / det;
      const v = ((z[c] - z[a]) * (px - x[c]) + (x[a] - x[c]) * (pz - z[c])) / det;
      if (u < -1e-6 || v < -1e-6 || u + v > 1 + 1e-6) continue;
      const height = u * y[a] + v * y[b] + (1 - u - v) * y[c];
      if (best === null || height > best) best = height;
    }
  }
  return best;
}

/** Vertices a piece's geometry takes: its top, four a plain face, sixteen a kerb stone and
 * five a stone's end. */
function verticesOf(piece: ReturnType<typeof street>): number {
  let caps = 0;
  for (let face = 0; face < piece.kerbFaces; face += 1) caps += piece.stones![face * 6 + 4] + piece.stones![face * 6 + 5];
  return piece.top.x.length + (piece.faces.length / 8 - piece.kerbFaces) * 4 + piece.kerbFaces * 16 + caps * 5;
}

describe('sidewalks', () => {
  it('stands level with the ramp it lies beside, and is let down to the ground everywhere else', () => {
    // A street ending at x = 64, its sidewalk going on round the end either side of a ramp.
    const plan = planRoadSurface([
      { points: [{ x: 14, z: 60 }, { x: 64, z: 60 }], halfWidth: 4, layer: 'carriageway', pavement: 5.8 },
      { points: [{ x: 64, z: 60 }, { x: 90, z: 60 }], halfWidth: 4, layer: 'ramp', pavement: 0 },
    ]);
    const [tile] = plan.tiles;
    const lay = (ramps: Parameters<typeof buildSidewalkPiece>[6]) => buildSidewalkPiece(planTileSidewalk(tile), tile.carriageway, {
      ...ground, backSink: BACK_SINK,
    }, tile.box, [], null, ramps);
    expect(tileRamps(tile)).toHaveLength(1);
    // Beside the ramp: under the ground without it known, a kerb over the road with.
    expect(topOfAll([lay([])], 68, 64.02)!).toBeLessThan(GROUND + 0.001);
    const piece = lay(tileRamps(tile));
    expect(topOfAll([piece], 68, 64.02)!).toBeGreaterThan(ROAD + KERB_HEIGHT - 0.01);
    // Its outer edge still goes down into the lawn.
    const { top } = piece;
    for (let index = 0; index < top.x.length; index += 1) {
      if (Math.hypot(top.x[index] - 64, top.z[index] - 60) > 9.7 && top.x[index] > 64 && Math.abs(top.z[index] - 60) > 4.05) expect(top.y[index]).toBeCloseTo(GROUND + BACK_LIP - BACK_SINK, 6);
    }
  });

  it('raises the paving to the kerb along the carriageway and lets it down to the ground behind', () => {
    const { top } = street();
    let kerb = 0;
    let back = 0;
    for (let index = 0; index < top.x.length; index += 1) {
      const fromCentre = Math.abs(top.z[index] - 60);
      // The straight of it: round the street's two ends the band is an arc.
      if (top.x[index] < 13.99 || top.x[index] > 114.01) continue;
      if (Math.abs(fromCentre - 4) < 0.02) {
        expect(top.y[index]).toBeCloseTo(ROAD + KERB_HEIGHT, 6);
        kerb += 1;
      } else if (Math.abs(fromCentre - 6.5) < 0.02) {
        expect(top.y[index]).toBeCloseTo(GROUND + BACK_LIP, 6);
        back += 1;
      }
    }
    expect(kerb).toBeGreaterThanOrEqual(4);
    expect(back).toBeGreaterThanOrEqual(4);
  });

  it('stands a kerb face along the carriageway and a skirt along the back, and nothing else', () => {
    const piece = street();
    expect(piece.kerbFaces).toBeGreaterThan(3);
    const faces = piece.faces.length / 8;
    expect(faces).toBeGreaterThan(piece.kerbFaces);
    for (let face = 0; face < faces; face += 1) {
      const [ax, az, aTop, aFoot, bx, bz, bTop, bFoot] = piece.faces.slice(face * 8, face * 8 + 8);
      const kerbFace = face < piece.kerbFaces;
      for (const [x, z, faceTop, foot] of [[ax, az, aTop, aFoot], [bx, bz, bTop, bFoot]]) {
        const fromCentre = Math.hypot(Math.max(14 - x, 0, x - 114), z - 60);
        if (kerbFace) {
          // On the carriageway's edge, from under the road to the kerb's top.
          expect(Math.abs(fromCentre - 4)).toBeLessThan(0.06);
          expect(faceTop).toBeCloseTo(ROAD + KERB_HEIGHT, 6);
          expect(foot).toBeLessThan(ROAD);
        } else {
          expect(foot).toBeLessThan(faceTop);
        }
      }
    }
  });

  it('builds one geometry with the paving material\'s attributes', () => {
    const piece = street();
    const geometry = sidewalkGeometry([piece])!;
    const position = geometry.getAttribute('position');
    const pave = geometry.getAttribute('aPave');
    expect(pave.count).toBe(position.count);
    expect(geometry.getAttribute('aPaveTactile').count).toBe(position.count);
    expect(geometry.getAttribute('aPaveBlend').count).toBe(position.count);
    expect(position.count).toBe(verticesOf(piece));
    // The paving looks up, and a kerb face out over the road.
    const normal = geometry.getAttribute('normal');
    let facesOut = 0;
    for (let index = 0; index < position.count; index += 1) {
      if (pave.getZ(index) === 0) {
        expect(normal.getY(index)).toBeGreaterThan(0.9);
      } else if (pave.getZ(index) === 1 && position.getX(index) > 13.99 && position.getX(index) < 114.01
        && Math.abs(normal.getY(index)) < 0.1 && Math.abs(Math.abs(position.getZ(index) - 60) - 4) < 0.01) {
        // The stone's face, on the kerb line: toward the centreline at z = 60.
        expect(Math.sign(normal.getZ(index))).toBe(Math.sign(60 - position.getZ(index)));
        facesOut += 1;
      }
    }
    expect(facesOut).toBeGreaterThanOrEqual(8);
    expect(sidewalkGeometry([])).toBeNull();
  });

  it('stands a stone along the kerb, proud of the paving, bevelled to the road and wide as a kerb stone', () => {
    const geometry = sidewalkGeometry([street()])!;
    const position = geometry.getAttribute('position');
    const pave = geometry.getAttribute('aPave');
    const normal = geometry.getAttribute('normal');
    let crowns = 0;
    let bevels = 0;
    let backs = 0;
    for (let index = 0; index < position.count; index += 1) {
      if (pave.getZ(index) !== 1) continue;
      const x = position.getX(index);
      // The straight: a kerb face there runs its whole length, end to end.
      if (x < 13.99 || x > 114.01) continue;
      const fromCentre = Math.abs(position.getZ(index) - 60);
      const toRoad = Math.sign(60 - position.getZ(index));
      const ny = normal.getY(index);
      if (ny > 0.99) {
        // The stone's top: level, over the kerb by the lip, from the bevel back to its width.
        expect(position.getY(index)).toBeCloseTo(ROAD + KERB_HEIGHT + KERB_STONE_LIP, 6);
        expect(fromCentre).toBeGreaterThan(4);
        expect(fromCentre).toBeLessThanOrEqual(4 + KERB_STONE_WIDTH + 1e-4);
        crowns += 1;
      } else if (ny > 0.5) {
        // The bevel leans out over the road.
        expect(Math.sign(normal.getZ(index))).toBe(toRoad);
        bevels += 1;
      } else if (Math.abs(ny) < 0.1 && Math.abs(fromCentre - 4 - KERB_STONE_WIDTH) < 1e-4) {
        // The back looks into the paving, and goes down under it.
        expect(Math.sign(normal.getZ(index))).toBe(-toRoad);
        backs += 1;
      }
    }
    expect(crowns).toBeGreaterThanOrEqual(4);
    expect(bevels).toBeGreaterThanOrEqual(4);
    expect(backs).toBeGreaterThanOrEqual(4);
  });

  it('miters the stone where two kerb faces meet, so its back runs on unbroken', () => {
    const piece = street();
    const stones = piece.stones!;
    const reach = new Map<string, string>();
    for (let face = 0; face < piece.kerbFaces; face += 1) {
      const [ax, az, , , bx, bz] = piece.faces.slice(face * 8, face * 8 + 8);
      for (const [px, pz, ix, iz] of [[ax, az, stones[face * 6], stones[face * 6 + 1]], [bx, bz, stones[face * 6 + 2], stones[face * 6 + 3]]]) {
        const key = `${px.toFixed(3)},${pz.toFixed(3)}`;
        const value = `${ix.toFixed(4)},${iz.toFixed(4)}`;
        // Both faces at a corner reach the same way from it.
        if (reach.has(key)) expect(reach.get(key)).toBe(value);
        else reach.set(key, value);
        // Into the paving, away from the road.
        expect(Math.sign(iz) * Math.sign(pz - 60)).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it('lets the back down under the ground where asked, with no skirt left to stand over it', () => {
    const piece = street({ ...ground, backSink: BACK_SINK });
    const { top } = piece;
    let back = 0;
    for (let index = 0; index < top.x.length; index += 1) {
      if (top.x[index] < 14.01 || top.x[index] > 113.99) continue;
      if (Math.abs(Math.abs(top.z[index] - 60) - 6.5) < 0.02) {
        expect(top.y[index]).toBeCloseTo(GROUND + BACK_LIP - BACK_SINK, 6);
        expect(top.y[index]).toBeLessThan(GROUND);
        back += 1;
      }
    }
    expect(back).toBeGreaterThanOrEqual(4);
    // Every face left has a kerb end: the back's skirts went with the step they hid.
    for (let face = piece.kerbFaces; face < piece.faces.length / 8; face += 1) {
      const [, , aTop, , , , bTop] = piece.faces.slice(face * 8, face * 8 + 8);
      expect(Math.max(aTop, bTop)).toBeGreaterThan(GROUND);
    }
    expect(piece.faces.length / 8 - piece.kerbFaces).toBeLessThan(street().faces.length / 8 - street().kerbFaces);
  });

  it('measures each vertex of the paving from the kerb', () => {
    const { top, behind } = street();
    for (let index = 0; index < top.x.length; index += 1) {
      if (top.x[index] < 14.01 || top.x[index] > 113.99) continue;
      expect(behind![index]).toBeCloseTo(Math.abs(top.z[index] - 60) - 4, 1);
    }
  });

  it('measures each vertex along the kerb, so the slabs run with it', () => {
    const { top, behind, along } = street();
    // Along one straight kerb the coordinate moves with x one for one, whichever way round
    // the outline runs: the slabs' rows are square to the kerb, not to the world.
    const pairs: [number, number][] = [];
    for (let index = 0; index < top.x.length; index += 1) {
      // On the far kerb, and measured from it rather than round the carriageway's end.
      if (top.z[index] < 60 || behind![index] >= 8 || Math.abs(behind![index] - (top.z[index] - 64)) > 0.01) continue;
      expect(Number.isNaN(along![index])).toBe(false);
      pairs.push([top.x[index], along![index]]);
    }
    expect(pairs.length).toBeGreaterThan(1);
    const [x0, a0] = pairs[0];
    for (const [x, a] of pairs) expect(Math.abs(a - a0)).toBeCloseTo(Math.abs(x - x0), 3);
  });

  it('gives each vertex the normal three.js would, a piece at a time', () => {
    // Two pieces, so the second's triangles index past the first's vertices.
    const geometry = sidewalkGeometry([street(), street()])!;
    const own = Array.from(geometry.getAttribute('normal').array);
    geometry.deleteAttribute('normal');
    geometry.computeVertexNormals();
    const three = Array.from(geometry.getAttribute('normal').array);
    expect(own).toHaveLength(three.length);
    for (let index = 0; index < own.length; index += 1) expect(own[index]).toBeCloseTo(three[index], 5);
  });

  it('answers the paving\'s top where there is paving and nothing elsewhere', () => {
    const index = buildSidewalkIndex([street()]);
    const top = index.topAt(60, 65.25);
    // Half way down from the kerb to the back.
    expect(top).not.toBeNull();
    expect(top!).toBeGreaterThan(GROUND + BACK_LIP);
    expect(top!).toBeLessThan(ROAD + KERB_HEIGHT);
    expect(index.topAt(60, 64.2)!).toBeGreaterThan(top!);
    // On the carriageway, past the back, off the map.
    expect(index.topAt(60, 60)).toBeNull();
    expect(index.topAt(60, 70)).toBeNull();
    expect(index.topAt(9_000, 9_000)).toBeNull();
    expect(index.topAt(-9_000, 60)).toBeNull();
    // Under a ceiling lower than the paving there is none to stand on.
    expect(index.topAt(60, 65.25, 0.01)).toBeNull();
    expect(buildSidewalkIndex([]).topAt(0, 0)).toBeNull();
    // Over real ground the answer stands on it.
    expect(buildSidewalkIndex([street()], () => 10).topAt(60, 65.25)!).toBeCloseTo(top! + 10, 6);
  });

  it('marks sunk outer edges for ground blending and lays paving slabs in world XZ without warping', () => {
    const piece = street({ ...ground, backSink: BACK_SINK });
    const geometry = sidewalkGeometry([piece])!;
    const position = geometry.getAttribute('position');
    const pave = geometry.getAttribute('aPave');
    const blend = geometry.getAttribute('aPaveBlend');
    let blendedBack = 0;
    for (let index = 0; index < position.count; index += 1) {
      if (pave.getZ(index) === 0 && Math.abs(Math.abs(position.getZ(index) - 60) - 6.5) < 0.02
        && position.getX(index) > 14.01 && position.getX(index) < 113.99) {
        expect(blend.getX(index)).toBe(1);
        blendedBack += 1;
      } else if (pave.getZ(index) === 1) {
        expect(blend.getX(index)).toBe(0);
      }
    }
    expect(blendedBack).toBeGreaterThanOrEqual(4);

    const material = withPavingPattern(new THREE.MeshStandardMaterial({ color: 0xffffff }));
    const shader = {
      uniforms: {} as Record<string, THREE.IUniform>,
      vertexShader: '#include <common>\n#include <begin_vertex>\n#include <project_vertex>\n#include <logdepthbuf_vertex>',
      fragmentShader: '#include <common>\n#include <color_fragment>\n#include <logdepthbuf_fragment>',
    };
    material.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);
    expect(shader.vertexShader).toContain('vPaveBlend = aPaveBlend;');
    expect(shader.fragmentShader).toContain('vec2 slabFrame = vPaveWorld;');
    expect(shader.fragmentShader).not.toContain('alongRate');
  });
});

describe('sidewalks laid again', () => {
  it('copies a piece laid before back in exactly as it was first laid', () => {
    const piece = street();
    const alone = arrays(sidewalkGeometry([piece])!);
    expect(arrays(sidewalkGeometry([piece])!)).toEqual(alone);
    // First of two, its vertices are the first; second, its corners number past the other's.
    const other = street(ground, 300);
    const first = arrays(sidewalkGeometry([piece, other])!);
    expect(first.position.slice(0, alone.position.length)).toEqual(alone.position);
    expect(first.index.slice(0, alone.index.length)).toEqual(alone.index);
    const second = arrays(sidewalkGeometry([other, piece])!);
    const vertices = second.blend.length - alone.blend.length;
    expect(second.position.slice(vertices * 3)).toEqual(alone.position);
    expect(second.index.slice(second.index.length - alone.index.length)).toEqual(alone.index.map((corner) => corner + vertices));
  });

  it('lays each piece on the ground as laying them all at once did', () => {
    const sampler = hills();
    // Pieces of their own, so nothing kept from another test stands in for them.
    const whole = arrays(drapeOnLattice(sidewalkGeometry([street(), street(ground, 30)])!, sampler, { absolute: false }));
    const pieces = [street(), street(ground, 30)];
    const each = arrays(sidewalkGeometry(pieces, { sampler })!);
    expect(each).toEqual(whole);
    // Asked again over the same ground, the parts kept; over other ground, laid again.
    expect(arrays(sidewalkGeometry(pieces, { sampler })!)).toEqual(whole);
    expect(arrays(sidewalkGeometry(pieces)!)).toEqual(arrays(sidewalkGeometry([street(), street(ground, 30)])!));
  });

  it('finds the top a search of every triangle of every piece finds', () => {
    const pieces = [street(), street(ground, 300), street({ ...ground, roadAt: () => 1 }, 64)];
    const index = buildSidewalkIndex(pieces);
    let found = 0;
    for (let z = 40; z <= 320; z += 0.75) {
      for (let x = 0; x <= 130; x += 1.5) {
        const expected = topOfAll(pieces, x, z);
        expect(index.topAt(x, z)).toBe(expected);
        if (expected !== null) found += 1;
      }
    }
    expect(found).toBeGreaterThan(200);
  });

  it('keeps the piece laid first when two jobs lay one tile at once', () => {
    const plan = planRoadSurface([{ points: [{ x: 14, z: 60 }, { x: 114, z: 60 }], halfWidth: 4, layer: 'carriageway', pavement: 2.5 }]);
    const tile = plan.tiles[0];
    const polygons = planTileSidewalk(tile);
    const a = tileSidewalkPieceJob(tile, polygons, ground, 7);
    const b = tileSidewalkPieceJob(tile, polygons, ground, 7);
    let stepA = a.next();
    let stepB = b.next();
    while (!stepA.done) stepA = a.next();
    while (!stepB.done) stepB = b.next();
    expect(stepB.value).toBe(stepA.value);
  });
});
