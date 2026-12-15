import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Web build: index.html at the repo root, output in dist/web (served by Workers Static Assets).
// Dev: `bun run dev` runs wrangler (8787) and Vite together; Vite proxies /api to wrangler.
export default defineConfig({
  plugins: [react()],
  publicDir: 'public',
  build: {
    outDir: 'dist/web',
    emptyOutDir: true,
  },
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': { target: 'http://127.0.0.1:8787', changeOrigin: false },
    },
  },
});
