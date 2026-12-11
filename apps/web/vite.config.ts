import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

/**
 * Emits sw.js (from sw/sw.js) into the build with the list of built files to precache and a
 * version derived from it, so a new deploy replaces the old app shell. Production builds only.
 */
function imsServiceWorker(): Plugin {
  const source = fileURLToPath(new URL('./sw/sw.js', import.meta.url));
  const publicFiles = ['/icon.svg', '/manifest.webmanifest'];
  return {
    name: 'ims-service-worker',
    apply: 'build',
    generateBundle(_options, bundle) {
      const built = Object.keys(bundle)
        .filter((f) => !f.endsWith('.map') && f !== 'index.html')
        .map((f) => `/${f}`);
      const precache = [...built, ...publicFiles].sort();
      const version = createHash('sha256').update(precache.join('\n')).digest('hex').slice(0, 12);
      const code = readFileSync(source, 'utf8')
        .replace('__IMS_SW_VERSION__', version)
        .replace("'__IMS_PRECACHE__'", JSON.stringify(JSON.stringify(precache)));
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: code });
    },
  };
}

const apiTarget = process.env.IMS_API_PROXY ?? 'http://localhost:3000';
// Proxy the API so session cookies are same-origin (dev server and `vite preview`).
const proxy = {
  '/v1': { target: apiTarget, changeOrigin: false },
  '/health': { target: apiTarget, changeOrigin: false },
};

export default defineConfig({
  plugins: [react(), imsServiceWorker()],
  server: {
    port: 5173,
    proxy,
  },
  // Used by the end-to-end tests (e2e/) to serve the production build.
  preview: {
    port: 4173,
    strictPort: true,
    proxy,
  },
  build: {
    sourcemap: true,
  },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
    setupFiles: ['src/test/setup.ts'],
  },
});
