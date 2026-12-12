import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath, URL } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));
const workspace = fileURLToPath(new URL('../..', import.meta.url));

export default defineConfig({
  root,
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@subtitle-agent/core-domain': `${workspace}/packages/core-domain/src/index.ts`,
      '@subtitle-agent/platform-ports': `${workspace}/packages/platform-ports/src/index.ts`,
      '@subtitle-agent/ai-orchestrator': `${workspace}/packages/ai-orchestrator/src/index.ts`,
      '@subtitle-agent/adapter-web': `${workspace}/packages/adapter-web/src/index.ts`,
      '@subtitle-agent/adapter-tauri': `${workspace}/packages/adapter-tauri/src/index.ts`,
    },
  },
  server: {
    port: 5173,
    strictPort: false,
    host: '127.0.0.1',
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
    chunkSizeWarningLimit: 1400,
  },
  preview: {
    port: 4173,
    host: '127.0.0.1',
  },
});