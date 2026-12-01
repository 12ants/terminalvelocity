# Hosting

Workers Builds, production deploys, the osmik.se domain. Part of the [backlog](README.md);
anything finished moves to [`PROGRESS.md`](../PROGRESS.md) and gets a `logs/` entry.

- ~~**Fix Workers Builds for non-`main` branches.**~~ Found 2026-11-01 from the build log:
  branch builds run `npx wrangler preview` (Worker Previews), which stops with "Your
  Wrangler configuration is missing a `previews` block" and fails the build in CI.
  `wrangler.jsonc` has one now. Check the first branch build after it goes green.
- **Production deploys stopped after 21:11 UTC on 2026-11-01.** `main`'s `2857a5b` and
  `5e17852` never deployed; the live site is still `769b71d`. If `main`'s deploy command
  in the dashboard is also `npx wrangler preview`, its builds failed the same way, and
  with the `previews` block they would make a Preview rather than deploy: production's
  deploy command should be `npx wrangler deploy`.
- **Serve the game at osmik.se.** On 2026-11-01 the domain was not registered (`.se`
  answers NXDOMAIN) and was not a zone in the Cloudflare account; Cloudflare Registrar
  does not sell `.se`. Register it with a `.se` registrar, add it to Cloudflare as a zone,
  point its nameservers at the two Cloudflare assigns, then add
  `"routes": [{ "pattern": "osmik.se", "custom_domain": true }]` to `wrangler.jsonc` and
  apply the zone settings listed in
  [`logs/2026-11-01-bootstrap-doctor-and-cloudflare.md`](../logs/2026-11-01-bootstrap-doctor-and-cloudflare.md).
