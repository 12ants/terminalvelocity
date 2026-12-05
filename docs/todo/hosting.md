# Hosting

Vercel project setup and the osmik.se domain. Part of the [backlog](README.md);
anything finished moves to [`PROGRESS.md`](../PROGRESS.md) and gets a `logs/` entry.

The game is a static Vite build served by Vercel; the configuration is
[`vercel.json`](../../vercel.json) and "Deploying" in [`AGENTS.md`](../../AGENTS.md#deploying)
explains it.

- **Create the Vercel project.** Import `12ants/terminalvelocity` in Vercel (or
  `vercel link`); the framework, install and build commands and the output directory
  come from `vercel.json`, so nothing needs setting in the dashboard. Check the first
  deployment: `/` loads the game, `/worldcache/tiles/manifest.json` is JSON, a tile under
  `/worldcache/tiles/14/` is `application/x-protobuf`, and a missing tile is a 404 (not
  `index.html`).
- **Serve the game at osmik.se.** On 2026-11-01 the domain was not registered (`.se`
  answered NXDOMAIN). Register it with a `.se` registrar, add it to the Vercel project's
  domains and set the DNS records Vercel shows.
