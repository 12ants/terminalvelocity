import react from '@vitejs/plugin-react';
import path from 'path';
import { fileURLToPath } from 'url';
import { defineConfig } from 'vite';
import { buildDefine } from './build-meta.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export default defineConfig({
  define: buildDefine(),
  plugins: [react()],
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
      logLevels: ['info', 'warn', 'error'],
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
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
          ],
        },
      },
    },
  },
});
