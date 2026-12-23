import react from '@vitejs/plugin-react';
import path from 'path';
import { fileURLToPath } from 'url';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import { buildDefine, currentSurfaceBake, startPreloadScript } from './build-meta.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * Serves api/realtime/auth.ts under `vite`, where Vercel's functions do not run, so
 * multiplayer can be tried locally. The secret comes from .env.local (APINATOR_APP_ID,
 * APINATOR_SECRET); without them the endpoint answers 503 and says what is missing.
 */
function realtimeAuthDev(): Plugin {
  return {
    name: 'terminalvelocity:realtime-auth-dev',
    configureServer(server) {
      for (const [key, value] of Object.entries(loadEnv(server.config.mode, process.cwd(), ''))) {
        if (key.startsWith('APINATOR_') && process.env[key] === undefined) process.env[key] = value;
      }
      server.middlewares.use('/api/realtime/auth', (req, res) => {
        const chunks: Buffer[] = [];
        req.on('data', (chunk: Buffer) => chunks.push(chunk));
        req.on('end', () => {
          void server.ssrLoadModule('/api/realtime/auth.ts').then(({ default: handler }) => {
            const reply = {
              status(code: number) { res.statusCode = code; return reply; },
              setHeader(name: string, value: string) { res.setHeader(name, value); },
              json(body: unknown) { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(body)); },
            };
            handler({ method: req.method, url: req.url, body: Buffer.concat(chunks).toString('utf8') }, reply);
          });
        });
      });
    },
  };
}

/**
 * Serves api/mapbox/landmarks.ts under `vite`, where Vercel's functions do not run, so
 * Mapbox 3D landmarks can be proxied locally with a token in .env.local
 * (MAPBOX_ACCESS_TOKEN, MAPBOX_TOKEN, or MAPBOX).
 */
function mapboxLandmarksDev(): Plugin {
  return {
    name: 'terminalvelocity:mapbox-landmarks-dev',
    configureServer(server) {
      for (const [key, value] of Object.entries(loadEnv(server.config.mode, process.cwd(), ''))) {
        if ((key === 'MAPBOX' || key.startsWith('MAPBOX_')) && process.env[key] === undefined) {
          process.env[key] = value;
        }
      }
      server.middlewares.use('/api/mapbox/landmarks', (req, res) => {
        void server.ssrLoadModule('/api/mapbox/landmarks.ts').then(({ default: handler }) => {
          const reply = {
            status(code: number) { res.statusCode = code; return reply; },
            setHeader(name: string, value: string) { res.setHeader(name, value); },
            json(body: unknown) { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(body)); },
            send(body: Buffer | string) { res.end(body); },
            end() { res.end(); },
          };
          void handler({ method: req.method, url: req.url }, reply);
        });
      });
    },
  };
}

/** Starts the first load's data with the page (startPreloadScript in build-meta.ts). */
function startPreload(): Plugin {
  return {
    name: 'terminalvelocity:start-preload',
    apply: 'build',
    transformIndexHtml() {
      const script = startPreloadScript(__dirname);
      return script ? [{ tag: 'script', children: script, injectTo: 'head' }] : [];
    },
  };
}

export default defineConfig(({ command }) => ({
  // Never under the dev server, whose code changes under the bake.
  define: buildDefine(command === 'build' ? currentSurfaceBake(__dirname) : null),
  plugins: [react(), startPreload(), realtimeAuthDev(), mapboxLandmarksDev()],
  publicDir: 'vendor',
  server: {
    port: 3000,
    host: '0.0.0.0',
    allowedHosts: true,
    watch: {
      // Worktrees live under .worktrees/ (see AGENTS.md). Without this, creating one
      // mid-run full-reloads the page under whatever Playwright spec is running.
      ignored: ['**/.worktrees/**'],
    },
    forwardConsole: {
      unhandledErrors: true,
      logLevels: ['error'],
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  worker: {
    // Module workers, as both pools construct them: the road-surface planner's Clipper is
    // WebAssembly instantiated by a top-level await, which a classic (iife) worker cannot hold.
    format: 'es',
  },
  build: {
    rolldownOptions: {
      output: {
        // Engine-sized dependencies change much less often than the app code. Keep them as
        // explicit cache boundaries so a gameplay deployment does not invalidate the
        // browser's Three/React/react-three-fiber downloads (immutable under
        // vendor/_headers). Groups claim their modules in priority order and pull in their
        // dependencies, so three and React go first: at equal standing, the fiber group
        // swallowed three's core and left a 55 kB vendor-three behind. Each group is named
        // package by package rather than "the rest of node_modules", which would pull the
        // lazily imported maplibre-gl into a chunk the first paint waits on.
        codeSplitting: {
          groups: [
            { name: 'vendor-three', test: /node_modules[\\/]three[\\/]/, priority: 3 },
            { name: 'vendor-react', test: /node_modules[\\/](?:react|react-dom|scheduler)[\\/]/, priority: 3 },
            {
              name: 'vendor-r3f',
              test: /node_modules[\\/](?:@react-three[\\/]fiber|its-fine|zustand|react-use-measure|suspend-react|use-sync-external-store)[\\/]/,
              priority: 2,
            },
            {
              name: 'vendor-geo',
              test: /node_modules[\\/](?:js-angusj-clipper|ngraph\.graph|ngraph\.path|ngraph\.events|@mapbox[\\/]vector-tile|pbf)[\\/]/,
              priority: 2,
            },
          ],
        },
      },
    },
  },
}));
