import { resolve } from 'node:path';
import { build, defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const SW_ENTRY = 'src/web/sw/sw.ts';

/**
 * Staff service worker (domain-contract §2.9.9), served at the fixed path /sw.js:
 * - build: after the app bundle is written, a second Vite build bundles src/web/sw/sw.ts into
 *   dist/web/sw.js as one classic (IIFE) script with no hash, so Workers Static Assets serves it directly.
 * - dev: /sw.js is answered by a middleware with Vite's transform of sw.ts (an ES module), and
 *   push-client.ts registers it with { type: 'module' } in dev only. Chromium supports module service workers;
 *   test push in dev with Chrome/Edge, or use `bunx vite build && wrangler dev` for other browsers.
 */
function serviceWorker(): Plugin[] {
  let outDir = 'dist/web';
  let root = process.cwd();
  return [
    {
      name: 'ss4-sw-dev',
      apply: 'serve',
      configureServer(server) {
        server.middlewares.use('/sw.js', (req, res, next) => {
          if (req.method !== 'GET') return next();
          server
            .transformRequest(`/${SW_ENTRY}`)
            .then((r) => {
              if (!r) return next();
              res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
              res.setHeader('Cache-Control', 'no-cache');
              res.end(r.code);
            })
            .catch(next);
        });
      },
    },
    {
      name: 'ss4-sw-build',
      apply: 'build',
      configResolved(cfg) {
        outDir = cfg.build.outDir;
        root = cfg.root;
      },
      async closeBundle() {
        await build({
          configFile: false,
          root,
          logLevel: 'warn',
          publicDir: false,
          build: {
            outDir,
            emptyOutDir: false,
            copyPublicDir: false,
            sourcemap: false,
            minify: true,
            lib: {
              entry: resolve(root, SW_ENTRY),
              formats: ['iife'],
              name: 'ss4ServiceWorker',
              fileName: () => 'sw.js',
            },
          },
        });
      },
    },
  ];
}

// Web build: index.html at the repo root, output in dist/web (served by Workers Static Assets).
// Dev: `bun run dev` runs wrangler (8787) and Vite together; Vite proxies /api to wrangler.
export default defineConfig({
  plugins: [react(), ...serviceWorker()],
  publicDir: 'public',
  build: {
    outDir: 'dist/web',
    emptyOutDir: true,
    // Fonts always ship as files: the CSP says font-src 'self', which blocks data: URLs (Vite inlines small assets).
    assetsInlineLimit: (file) => (/\.(woff2?|ttf|otf)$/.test(file) ? false : undefined),
  },
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': { target: 'http://127.0.0.1:8787', changeOrigin: false, ws: true }, // ws: the live channel
    },
  },
});
