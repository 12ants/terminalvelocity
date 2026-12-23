# Repository cleanup: stale config, dead exports, one wrapAngle, docs links

Date: 2026-12-18

Repository cleanup, no behaviour change. The Fly.io leftovers (`Dockerfile`,
`fly.toml`, `.dockerignore`), the token-optimizer scaffolding (its block in `CLAUDE.md`,
`docs/INDEX.md`, `.contextignore`) and the stale generated `PROJECT_ANATOMY.md` are gone;
about 80 exports nothing imported are module-local, six dead helpers are deleted, the eight
copies of `wrapAngle` are one (`world/angle.ts`); the vehicle layout and parked-car
numbers moved out of the runtime into `gtaVehicleCatalog.ts` and `trafficVehicles.ts`;
dangling doc links and the finished `suggestions/code-health.md` are cleaned up
([log](../../logs/2026-12-18-repository-cleanup.md)).
