/**
 * The posters on the roadside advertising boards (noSigns.ts): eight retro ads, one
 * image file each under src/assets/ads, shown on the boards in one draw.
 *
 * The files are packed into a single atlas at runtime, a 4 x 2 grid of cells, so every
 * board in a build stays one instanced mesh picking its cell by a per-instance index
 * rather than a mesh and a material per poster. The atlas is built once and shared for
 * the world's lifetime, like the facade materials: a rebuild makes a new board batch
 * several times a minute, and reloading eight images and re-uploading a texture each
 * time would be pure waste. disposeMeshesIn disposes materials, which leaves a texture
 * held in a uniform alone, so the atlas survives every rebuild.
 *
 * Until the atlas is ready (and wherever it cannot be made: no DOM, no 2D canvas) the
 * boards show their lit colour with the "no" lettering they had before posters, so a
 * slow or failed load is a plainer board, never a black one.
 */
import * as THREE from 'three';

export interface AdPoster {
  name: string;
  url: string;
  /** The board's light at night and the pool it throws: the poster's own main colour, so
   * a pink ad glows pink. */
  color: number;
}

const PINK = 0xff2d95;
const CYAN = 0x2de2ff;
const YELLOW = 0xfff02d;

const asset = (file: string) => new URL(`../../assets/ads/${file}`, import.meta.url).href;

/** In atlas order: cell `index` is column index % 4, row floor(index / 4). */
export const AD_POSTERS: readonly AdPoster[] = [
  { name: 'Brainol', url: asset('brainol.jpg'), color: PINK },
  { name: 'Clonify', url: asset('clonify.jpg'), color: CYAN },
  { name: 'Pethuman', url: asset('pethuman.jpg'), color: CYAN },
  { name: 'Meatpop', url: asset('meatpop.jpg'), color: YELLOW },
  { name: 'Dreamfeed', url: asset('dreamfeed.jpg'), color: CYAN },
  { name: 'Smilex', url: asset('smilex.jpg'), color: PINK },
  { name: 'Memorase', url: asset('memorase.jpg'), color: CYAN },
  { name: 'Infinitee', url: asset('infinitee.jpg'), color: PINK },
];

export const AD_ATLAS_COLUMNS = 4;
export const AD_ATLAS_ROWS = 2;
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

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.decoding = 'async';
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`poster failed to load: ${url}`));
    image.src = url;
  });
}

async function buildAtlas(): Promise<THREE.Texture | null> {
  const canvas = document.createElement('canvas');
  canvas.width = (AD_CELL_WIDTH + AD_ATLAS_PADDING * 2) * AD_ATLAS_COLUMNS;
  canvas.height = (AD_CELL_HEIGHT + AD_ATLAS_PADDING * 2) * AD_ATLAS_ROWS;
  const context = canvas.getContext('2d');
  if (!context) return null;
  const images = await Promise.all(AD_POSTERS.map((poster) => loadImage(poster.url)));
  context.fillStyle = '#0d0d0e';
  context.fillRect(0, 0, canvas.width, canvas.height);
  images.forEach((image, index) => {
    const column = index % AD_ATLAS_COLUMNS;
    const row = Math.floor(index / AD_ATLAS_COLUMNS);
    context.drawImage(
      image,
      column * (AD_CELL_WIDTH + AD_ATLAS_PADDING * 2) + AD_ATLAS_PADDING,
      row * (AD_CELL_HEIGHT + AD_ATLAS_PADDING * 2) + AD_ATLAS_PADDING,
      AD_CELL_WIDTH,
      AD_CELL_HEIGHT,
    );
  });
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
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
  if (!loading && typeof document !== 'undefined' && typeof Image !== 'undefined') {
    loading = true;
    buildAtlas()
      .then((texture) => {
        if (!texture) return;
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
