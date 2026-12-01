import { describe, expect, it } from 'vitest';

import { planRoadSurface, planTileSidewalk } from '@/world/roads/roadSurface';
import { BACK_LIP, KERB_HEIGHT, buildSidewalkIndex, buildSidewalkPiece, sidewalkGeometry, type SidewalkGround } from '@/world/roads/sidewalks';

const ROAD = 0.05;
const GROUND = 0.02;
const ground: SidewalkGround = {
  paving: { heightAt: () => GROUND + BACK_LIP, contoursIn: () => [] },
  roadAt: () => ROAD,
};

/** A street along z = 60 with a 2.5m sidewalk either side, as the planner lays it. */
function street() {
  const plan = planRoadSurface([{ points: [{ x: 14, z: 60 }, { x: 114, z: 60 }], halfWidth: 4, layer: 'carriageway', pavement: 2.5 }]);
  const tile = plan.tiles[0];
  return buildSidewalkPiece(planTileSidewalk(tile), tile.carriageway, ground, tile.box);
}

describe('sidewalks', () => {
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
    expect(position.count).toBe(piece.top.x.length + (piece.faces.length / 8) * 4);
    // The paving looks up, and a kerb face out over the road.
    const normal = geometry.getAttribute('normal');
    let facesOut = 0;
    for (let index = 0; index < position.count; index += 1) {
      if (pave.getZ(index) === 0) {
        expect(normal.getY(index)).toBeGreaterThan(0.9);
      } else if (pave.getZ(index) === 1 && position.getX(index) > 13.99 && position.getX(index) < 114.01) {
        // Toward the centreline at z = 60.
        expect(Math.sign(normal.getZ(index))).toBe(Math.sign(60 - position.getZ(index)));
        facesOut += 1;
      }
    }
    expect(facesOut).toBeGreaterThanOrEqual(8);
    expect(sidewalkGeometry([])).toBeNull();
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
});
