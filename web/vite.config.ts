import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };

const daemon = `http://127.0.0.1:${process.env.TORRE_PORT || 4477}`;

// In dev, Vite serves the UI on :5173 and forwards API and WebSocket calls to the daemon.
// changeOrigin rewrites Host so the daemon's Host check passes; the daemon accepts the
// :5173 Origin only when started with TORRE_DEV=1 (npm run dev).
export default defineConfig({
  plugins: [react()],
  define: { __VERSION__: JSON.stringify(version) },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': { target: daemon, changeOrigin: true },
      '/auth': { target: daemon, changeOrigin: true },
      '/ws': { target: daemon, changeOrigin: true, ws: true },
    },
  },
});
