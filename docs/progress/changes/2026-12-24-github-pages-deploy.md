# GitHub Pages deployment workflow

Date: 2026-12-24

Added `.github/workflows/pages.yml` to build the release bundle (`pnpm run build:release`)
and deploy `dist/` to GitHub Pages on pushes to `main` and manual runs, alongside
`VITE_BASE` subpath support across Vite, `index.html`, preload links, `worldcache/`
providers, the service worker, and the web app manifest so both root (Vercel) and
`/terminalvelocity/` (GitHub Pages) deploys work from the same code
([log](../../logs/2026-12-24-github-pages-deploy.md)).
