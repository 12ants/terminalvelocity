/**
 * The clip the CRT TV plays: a muted, looping `<video>` behind a `VideoTexture`.
 *
 * The file is fetched whole and played from a blob URL rather than handed to the
 * `<video>` as a URL. A `<video>` asks for byte ranges, and the service worker serves
 * `/assets/*` cache-first: a 206 answer cannot go into the Cache API, and a cached 200
 * answering a range request is something Safari refuses to play. A blob has neither
 * problem, and the clip is small enough to hold whole.
 *
 * Muted and inline is what every browser lets play without a gesture. Where one still
 * refuses (iOS in Low Power Mode does), the next key, click or tap starts it.
 */
import * as THREE from 'three';

export const CRT_CLIP_URL = new URL('../../assets/video/armborst.mp4', import.meta.url).href;

export interface CrtVideo {
  texture: THREE.VideoTexture;
  video: HTMLVideoElement;
  dispose(): void;
}

/** The presses that carry the user activation play() needs, as App.tsx's audio unlock
 * listens: a touch grants it on touchend, not on pointerdown. Caught in the capture phase,
 * so a control that stops its own presses from bubbling still lets them through. */
const GESTURES = ['pointerdown', 'keydown', 'touchend'] as const;
const CAPTURE = { capture: true } as const;

export function createCrtVideo(
  url: string,
  fetcher: typeof fetch = (input, init) => fetch(input, init),
): CrtVideo {
  const video = document.createElement('video');
  video.muted = true;
  video.defaultMuted = true;
  video.loop = true;
  video.playsInline = true;
  video.preload = 'auto';

  const texture = new THREE.VideoTexture(video);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;

  const controller = new AbortController();
  let objectUrl: string | null = null;
  let disposed = false;

  const removeGestureRetry = () => {
    for (const name of GESTURES) window.removeEventListener(name, retry, CAPTURE);
  };
  const start = () => {
    // Through a promise even where play() throws or (in older engines) returns nothing,
    // so a refusal can never surface as an unhandled rejection.
    Promise.resolve().then(() => video.play()).catch((error: unknown) => {
      // Only a refused autoplay waits for a press: a clip the browser cannot decode would
      // otherwise be tried again on every key for the rest of the session.
      if (disposed || (error as { name?: string } | null)?.name !== 'NotAllowedError') return;
      for (const name of GESTURES) window.addEventListener(name, retry, CAPTURE);
    });
  };
  function retry() {
    removeGestureRetry();
    if (!disposed) start();
  }

  fetcher(url, { signal: controller.signal })
    .then((response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.blob();
    })
    .then((blob) => {
      if (disposed) return;
      objectUrl = URL.createObjectURL(blob);
      video.src = objectUrl;
      start();
    })
    .catch((error: unknown) => {
      if (!disposed) console.warn('[terminalvelocity] the CRT clip failed to load; the screen stays dark', error);
    });

  return {
    texture,
    video,
    dispose() {
      if (disposed) return;
      disposed = true;
      controller.abort();
      removeGestureRetry();
      video.pause();
      // Dropping the source and reloading is what lets the browser release the decoder;
      // a paused element keeps it.
      video.removeAttribute('src');
      video.load();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      objectUrl = null;
      texture.dispose();
    },
  };
}
