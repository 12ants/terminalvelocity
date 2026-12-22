# Rebrand to terminalvelocity, move hosting to Vercel, and clean the repository

Date: 2026-12-05

The repository became `12ants/terminalvelocity` and the game is called
Terminal Velocity (`terminalvelocity` in every machine-readable name: package, storage
keys, service worker caches, User Timing marks, debug globals, `TERMINALVELOCITY_E2E_*`
env vars) after earlier names (nacka, snacka, onana, hello, terminal-velocity). Hosting
moved from a Cloudflare static-assets Worker to Vercel (`vercel.json`); wrangler, the
Checkly monitor, Vercel Speed Insights, the npm lockfile, unused GLB models and the
historical session logs, specs and plans were removed.
([log](../../logs/2026-12-05-rebrand-terminalvelocity-and-vercel.md))
