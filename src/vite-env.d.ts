/// <reference types="vite/client" />

/** Injected by vite.config.ts's `define`. */
declare const __BUILD_TIME__: string;

interface ImportMetaEnv {
  /** The multiplayer relay's WebSocket URL (server/relay.mjs). Unset, the page looks for
   * one on its own host at port 3001: see multiplayerConfig.relayUrl. */
  readonly VITE_MULTIPLAYER_URL?: string;
}
