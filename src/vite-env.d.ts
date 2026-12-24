/// <reference types="vite/client" />

/** Injected by vite.config.ts's `define`. */
declare const __BUILD_TIME__: string;

/** The file of surfaces planned at deploy, under /worldcache/areas/, or null without one
 * (build-meta.ts). */
declare const __SURFACE_BAKE__: { title: string; intro: string } | null;

interface ImportMetaEnv {
  /** The Apinator app key and cluster multiplayer connects to; see multiplayerConfig.ts
   * for the defaults. Public values: the secret is server-side only. */
  readonly VITE_APINATOR_APP_KEY?: string;
  readonly VITE_APINATOR_CLUSTER?: string;
  /** Optional public Mapbox token used directly by landmarkSource.ts on static hosts
   * without /api/mapbox/landmarks (e.g. GitHub Pages). */
  readonly VITE_MAPBOX_ACCESS_TOKEN?: string;
}
