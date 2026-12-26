import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { CHARACTER_IDS, CHARACTERS, DEFAULT_CHARACTER, isCharacterId, isMainCharacter } from '@/game/player/characterCatalog';

interface GltfJson {
  nodes: Array<{ name?: string; children?: number[]; mesh?: number; skin?: number }>;
  skins?: Array<{ joints: number[] }>;
  animations?: Array<{ name?: string; channels: Array<{ target: { node?: number; path: string } }> }>;
  meshes: Array<{ primitives: Array<{ attributes: Record<string, number> }> }>;
}

/** The JSON chunk of a GLB: enough to check a skeleton and its clips without decoding the
 * meshopt-compressed buffers behind them. */
function readGlbJson(path: string): GltfJson {
  const bytes = readFileSync(path);
  const length = bytes.readUInt32LE(12);
  return JSON.parse(bytes.subarray(20, 20 + length).toString('utf8')) as GltfJson;
}

const ASSETS = resolve(__dirname, '../../../src/assets/models');
const pathOf = (id: string) => (id === 'boxman' ? `${ASSETS}/gta/boxman.glb` : `${ASSETS}/player/rigged/${id}.glb`);

function skeletonOf(gltf: GltfJson) {
  const skin = gltf.skins?.[0];
  if (!skin) throw new Error('no skin');
  const names = skin.joints.map((joint) => gltf.nodes[joint].name);
  const parents = skin.joints.map((joint) => {
    const parent = gltf.nodes.findIndex((node) => node.children?.includes(joint));
    return skin.joints.includes(parent) ? gltf.nodes[parent].name : null;
  });
  return { names, parents };
}

describe('characterCatalog', () => {
  it('lists the main characters first, one of them the default, each id once, each with a label', () => {
    expect(CHARACTER_IDS.slice(0, 4)).toEqual(['maja', 'elias', 'signe', 'amir']);
    expect(DEFAULT_CHARACTER).toBe('maja');
    for (const id of CHARACTER_IDS) expect(Boolean(CHARACTERS[id].about)).toBe(isMainCharacter(id));
    expect(new Set(CHARACTER_IDS).size).toBe(CHARACTER_IDS.length);
    for (const id of CHARACTER_IDS) expect(CHARACTERS[id].label).not.toBe('');
  });

  it('has a picture of every one (scripts/photograph-characters.mjs)', () => {
    for (const id of CHARACTER_IDS) {
      expect(CHARACTERS[id].picture).toContain(`${id}.webp`);
      expect(existsSync(`${ASSETS}/../images/characters/${id}.webp`)).toBe(true);
    }
  });

  it('knows its own ids and nothing else', () => {
    for (const id of CHARACTER_IDS) expect(isCharacterId(id)).toBe(true);
    for (const value of ['astronaut', '', null, undefined, 3, {}]) expect(isCharacterId(value)).toBe(false);
  });

  // What lets boxmanModel.ts and boxmanAnimation.ts drive every body alike: the same bones,
  // under the same names and parents, and every one of the boxman's clips.
  describe.each(CHARACTER_IDS.filter((id) => id !== 'boxman'))('the baked %s', (id) => {
    const boxman = readGlbJson(pathOf('boxman'));
    const gltf = readGlbJson(pathOf(id));

    it("is skinned to the boxman's skeleton", () => {
      expect(skeletonOf(gltf)).toEqual(skeletonOf(boxman));
      const skinned = gltf.nodes.filter((node) => node.mesh !== undefined);
      expect(skinned.length).toBeGreaterThan(0);
      for (const node of skinned) {
        expect(node.skin).toBe(0);
        for (const primitive of gltf.meshes[node.mesh!].primitives) {
          expect(primitive.attributes).toHaveProperty('JOINTS_0');
          expect(primitive.attributes).toHaveProperty('WEIGHTS_0');
        }
      }
    });

    it("carries every one of the boxman's clips, keyed on its joints alone", () => {
      const names = (json: GltfJson) => (json.animations ?? []).map((animation) => animation.name).sort();
      expect(names(gltf)).toEqual(names(boxman));
      const joints = new Set(gltf.skins![0].joints);
      for (const animation of gltf.animations ?? []) {
        for (const channel of animation.channels) expect(joints.has(channel.target.node!)).toBe(true);
      }
    });
  });
});
