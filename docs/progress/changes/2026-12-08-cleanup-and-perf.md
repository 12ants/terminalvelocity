# Repo cleanup, chunk splitting, and world-build hotspot pass

Date: 2026-12-08

Repo cleanup, chunk splitting, and world-build hotspot pass
(`chore/cleanup-and-perf`): removed tracked `package-lock.json` and root throwaway
screenshot, fixed `pnpm lint` 2 GB heap OOM (`eslint.config.mjs` ignores and
`NODE_OPTIONS=--max-old-space-size=4096`), removed ineffective dynamic imports in
`remoteAvatars.ts`, split `vendor-geo` (115.72 kB) in `vite.config.ts` (`index`
1,305.32 kB to 1,188.98 kB), and optimized `bridgeRailings.ts`, `groundCuts.ts`,
`polygonOps.ts`, and `bridgeDecks.ts` with unchanged `perf:build` fingerprints, and fixed
freecam so it does not update the environment and resets/re-seeds its pose on mode
switches ([log](../../logs/2026-12-08-cleanup-and-perf.md)).
