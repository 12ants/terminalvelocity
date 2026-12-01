/**
 * The "no usable data" fallback: a deterministic street grid shown instead of a world when
 * a provider returns too little to play in.
 */
import type { WorldArea, WorldBuilding, WorldData, WorldRoad, WorldSource } from './types';
import { attachEntrancesToBuildings } from '@/world/buildings/buildingEntrances';

function rect(id: string, x: number, z: number, width: number, depth: number, kind: string): WorldArea {
  return {
    id,
    kind,
    rings: [[
      { x: x - width / 2, z: z - depth / 2 },
      { x: x + width / 2, z: z - depth / 2 },
      { x: x + width / 2, z: z + depth / 2 },
      { x: x - width / 2, z: z + depth / 2 },
    ]],
  };
}

export function createPreviewWorld(source: WorldSource): WorldData {
  const roads: WorldRoad[] = [];
  const buildings: WorldBuilding[] = [];
  const labels: WorldData['labels'] = [];
  const tint = 0;

  for (let line = -4; line <= 4; line += 1) {
    const offset = line * 72;
    roads.push({ id: `${source}:road:x:${line}`, kind: line === 0 ? 'primary' : 'residential', width: line === 0 ? 12 : 7, points: [{ x: -520, z: offset }, { x: 520, z: offset }] });
    roads.push({ id: `${source}:road:z:${line}`, kind: line === 0 ? 'primary' : 'residential', width: line === 0 ? 12 : 7, points: [{ x: offset, z: -520 }, { x: offset, z: 520 }] });
  }

  for (let gx = -4; gx < 4; gx += 1) {
    for (let gz = -4; gz < 4; gz += 1) {
      if (gx === -4 && gz > 0) continue;
      const x = gx * 72 + 36;
      const z = gz * 72 + 36;
      const margin = 12 + ((gx * 7 + gz * 11 + tint) & 3);
      const footprint = rect(`${source}:building:${gx}:${gz}`, x, z, 72 - margin * 2, 72 - margin * 2, 'building');
      buildings.push({
        ...footprint,
        height: 14 + Math.abs((gx * 17 + gz * 23 + tint) % 42),
        properties: { type: 'apartments', class: 'residential' },
      });
    }
  }

  // Deliberately not the real start-location name: this grid is the "no usable data"
  // fallback, and labelling it as the actual city would hide that from the player.
  labels.push({ id: `${source}:center`, text: 'Preview grid', point: { x: 22, z: -22 }, category: 'Area' });
  return {
    source,
    roads,
    buildings,
    water: [rect(`${source}:water`, -310, 300, 170, 460, 'water')],
    parks: [rect(`${source}:park`, 250, -185, 120, 120, 'park')],
    labels,
    objects: [],
  };
}

/**
 * The provider's data, or the preview grid where it holds nothing at all. A place with
 * next to no streets or houses is still a place: the open sea, where the tiles carry the
 * ocean, a desert's sand, farmland with one track across it. Judged by streets and houses
 * alone, all of them came up as the grid's made-up block of flats, the mid-Atlantic
 * included. The grid is for a load that came back with nothing, which is what a failed
 * fetch looks like.
 */
export function mergeWithPreview(source: WorldSource, data: Omit<WorldData, 'source'>): WorldData {
  return hasMapData(data) ? attachEntrancesToBuildings({ source, ...data }) : createPreviewWorld(source);
}

/** Whether a load says anything about the place: some streets or houses, or any water,
 * ground or track. What the runtime takes for a failed load is the opposite of this, so a
 * place of sea or sand is played rather than reported as a load that came back empty. */
export function hasMapData(data: Pick<WorldData, 'roads' | 'buildings' | 'water' | 'parks' | 'railways'>): boolean {
  const built = data.roads.length + data.buildings.length;
  const mapped = data.water.length + data.parks.length + (data.railways?.length ?? 0);
  return built > 8 || mapped > 0;
}
