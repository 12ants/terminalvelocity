// scripts/lib/webpDecode.mjs
//
// createImageBitmap and OffscreenCanvas, as far as src/world/providers/elevationSource.ts
// uses them, so the game's own ground loader runs unmodified in Node, which has no WebP
// decoder. Only that far: the bitmap is drawn whole at 0,0 and its pixels read back.
import sharp from 'sharp';

/** The pixels of a WebP as RGBA bytes, untouched: a terrain tile's bytes are its heights. */
export async function decodeWebp(bytes) {
  const { data, info } = await sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height, data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength) };
}

/** Installs both globals and returns what takes them away again. */
export function installWebpDecoding() {
  const before = { createImageBitmap: globalThis.createImageBitmap, OffscreenCanvas: globalThis.OffscreenCanvas };
  globalThis.createImageBitmap = async (blob) => ({
    ...await decodeWebp(Buffer.from(await blob.arrayBuffer())),
    close() {},
  });
  globalThis.OffscreenCanvas = class {
    constructor(width, height) {
      this.width = width;
      this.height = height;
    }

    getContext() {
      let drawn = null;
      return {
        drawImage: (bitmap) => {
          // Scaling heights would be wrong ground, quietly: the browser would, this does not.
          if (bitmap.width !== this.width || bitmap.height !== this.height) {
            throw new Error(`Expected a ${this.width}x${this.height} tile, got ${bitmap.width}x${bitmap.height}`);
          }
          drawn = bitmap;
        },
        getImageData: () => ({ data: drawn.data }),
      };
    }
  };
  return () => Object.assign(globalThis, before);
}
