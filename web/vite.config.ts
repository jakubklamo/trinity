import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { translate } from './i18n/plugin.mjs';

export default defineConfig({
  plugins: [translate(), react()],
  server: {
    port: 5173,
    proxy: { '/api': { target: 'http://localhost:6482', changeOrigin: false } },
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        manualChunks: (id) => (id.includes('codemirror') || id.includes('@lezer') ? 'editor' : undefined),
      },
    },
  },
});
