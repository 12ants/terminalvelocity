/// <reference types="vite/client" />

/** Injected by vite.config.ts's `define`. */
declare const __BUILD_TIME__: string;

interface ImportMetaEnv {
  /** The Apinator app key and cluster multiplayer connects to; see multiplayerConfig.ts
   * for the defaults. Public values: the secret is server-side only. */
  readonly VITE_APINATOR_APP_KEY?: string;
  readonly VITE_APINATOR_CLUSTER?: string;
}
