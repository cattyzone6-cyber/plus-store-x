import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The store website. Files are served from /store/…; every page path of a store host
// (plustorex.store, sy.plustorex.store) returns index.html from the worker (src/web/serve.ts).
export default defineConfig(({ command }) => ({
  // built files live under /store/; the dev server serves the app at / like the worker does
  base: command === 'build' ? '/store/' : '/',
  plugins: [react()],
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
