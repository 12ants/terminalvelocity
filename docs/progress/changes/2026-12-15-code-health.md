# Code-health pass: a CI gate, a coverage script, stricter lint, GET UP removed

Date: 2026-12-15

Code-health pass. `.github/workflows/check.yml` runs `pnpm check` on every
pull request and push to `main`; `pnpm test:coverage` gives a V8 coverage report on
demand; ESLint pins `no-explicit-any` at error and warns on non-null assertions in
`src/`; the switched-off GET UP button is gone; `docs/README.md` lists the dev bridges
and notes that MapLibre is lazily split ([log](../../logs/2026-12-15-code-health.md)).
