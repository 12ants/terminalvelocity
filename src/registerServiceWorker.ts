/**
 * Registers the service worker (vendor/sw.js, served from the site root) that makes the
 * game installable as an app. Production builds only: in dev it would cache Vite's
 * modules and serve a stale page over every hot reload, and the e2e suite runs the dev
 * server.
 */
export function registerServiceWorker(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((error: unknown) => {
      console.warn('[terminal-velocity] service worker registration failed', error);
    });
  });
}
