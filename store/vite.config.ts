import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const SRC = path.resolve(__dirname, 'src');
const OVERRIDE = path.join(SRC, 'theme', 'override');

/**
 * A store's own look (docs/WEBSITE.md, "A store's own theme").
 *
 * A client branch can add store/src/theme/override/<path>: every import of src/<path> then gets
 * that file instead, e.g. theme/override/components/Layout.tsx replaces components/Layout.tsx.
 * main has no override folder, so it builds the standard store, and merges into a client branch
 * never touch the theme. An override reaches the standard file it replaces through '@base/<path>'.
 */
export function storeTheme(): Plugin {
  return {
    name: 'store-theme-override',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      if (source.startsWith('@base/')) {
        const r = await this.resolve(path.join(SRC, source.slice(6)), importer, { ...options, skipSelf: true });
        return r;
      }
      if (!importer || !fs.existsSync(OVERRIDE)) return null;
      const r = await this.resolve(source, importer, { ...options, skipSelf: true });
      if (!r || r.external || !r.id.startsWith(SRC + path.sep) || r.id.startsWith(OVERRIDE + path.sep)) return null;
      const own = path.join(OVERRIDE, path.relative(SRC, r.id.split('?')[0]));
      return fs.existsSync(own) ? own : null;
    },
  };
}

// The store website. Files are served from /store/…; every page path of a store host
// (plustorex.store, sy.plustorex.store) returns index.html from the worker (src/web/serve.ts).
export default defineConfig(({ command }) => ({
  // built files live under /store/; the dev server serves the app at / like the worker does
  base: command === 'build' ? '/store/' : '/',
  plugins: [storeTheme(), react()],
  build: {
    outDir: '../public/store',
    emptyOutDir: true,
    chunkSizeWarningLimit: 900,
  },
  server: {
    port: 5174,
    proxy: {
      '/api': 'http://127.0.0.1:8787',
      '/assets': 'http://127.0.0.1:8787',
    },
  },
}));
