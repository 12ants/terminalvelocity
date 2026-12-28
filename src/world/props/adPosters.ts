/**
 * The posters on the roadside advertising boards (noSigns.ts): eight retro ads, shown on the
 * boards in one draw.
 *
 * They come packed into a single atlas, a 4 x 2 grid of cells, so every board in a build stays
 * one instanced mesh picking its cell by a per-instance index rather than a mesh and a material
 * per poster. scripts/compress-textures.mjs --posters packs it from the pictures beside it: run
 * it again after changing one. The atlas stays compressed on the graphics chip, a megabyte
 * instead of nine. It is loaded once and shared for the world's lifetime, like the facade
 * materials: a rebuild makes a new board batch several times a minute. disposeMeshesIn disposes
 * materials, which leaves a texture held in a uniform alone, so the atlas survives them.
 *
 * Until the atlas is ready (and wherever it cannot be: no renderer, a failed load) the
 * boards show their lit colour with the "no" lettering they had before posters, so a
 * slow or failed load is a plainer board, never a black one.
 */
import type * as THREE from 'three';
import { loadKtx2 } from '@/world/render/ktx2Textures';

export interface AdPoster {
  name: string;
  /** The board's light at night and the pool it throws: the poster's own main colour, so
   * a pink ad glows pink. */
  color: number;
}

const PINK = 0xff2d95;
const CYAN = 0x2de2ff;
const YELLOW = 0xfff02d;

/** In atlas order: cell `index` is column index % 4, row floor(index / 4). */
export const AD_POSTERS: readonly AdPoster[] = [
  { name: 'Brainol', color: PINK },
  { name: 'Clonify', color: CYAN },
  { name: 'Pethuman', color: CYAN },
  { name: 'Meatpop', color: YELLOW },
  { name: 'Dreamfeed', color: CYAN },
  { name: 'Smilex', color: PINK },
  { name: 'Memorase', color: CYAN },
  { name: 'Infinitee', color: PINK },
  { name: 'Sleepno', color: CYAN },
  { name: 'Syncco', color: YELLOW },
  { name: 'Scream-O', color: PINK },
  { name: 'Walkmax', color: CYAN },
  { name: 'Parkbot', color: PINK },
  { name: 'Fikazine', color: YELLOW },
];

export const AD_ATLAS_COLUMNS = 4;
export const AD_ATLAS_ROWS = 4;
/** One cell's pixels: the posters are 3:4, as is the board's face. */
export const AD_CELL_WIDTH = 384;
export const AD_CELL_HEIGHT = 512;
/** Dark padding round each poster inside its cell, in pixels. The atlas is mipmapped, and
 * without it a distant board's smaller mip levels would average in the neighbouring
 * poster along its edges. */
export const AD_ATLAS_PADDING = 8;

let atlas: THREE.Texture | null = null;
let loading = false;
const waiting = new Set<(texture: THREE.Texture) => void>();

async function loadAtlas(): Promise<THREE.Texture> {
  const texture = await loadKtx2(new URL('../../assets/ads/atlas.ktx2', import.meta.url).href);
  // Boards are read at a glance from a moving car, mostly at a slant.
  texture.anisotropy = 4;
  texture.name = 'world:ad-posters';
  return texture;
}

/**
 * Calls `ready` with the shared atlas: at once if it is built, otherwise when it is.
 * Returns a cancel for a batch disposed before the load finished. Starts the one load on
 * first use; a failed load leaves the boards on their fallback for the session.
 */
export function whenAdAtlasReady(ready: (texture: THREE.Texture) => void): () => void {
  if (atlas) {
    ready(atlas);
    return () => {};
  }
  waiting.add(ready);
  if (!loading && typeof document !== 'undefined') {
    loading = true;
    loadAtlas()
      .then((texture) => {
        atlas = texture;
        for (const callback of waiting) callback(texture);
        waiting.clear();
      })
      .catch(() => {
        // The boards keep their fallback face; nothing else depends on the posters.
      });
  }
  return () => { waiting.delete(ready); };
}
