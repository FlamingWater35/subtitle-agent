import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const r = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      '@subtitle-agent/core-domain': r('./packages/core-domain/src/index.ts'),
      '@subtitle-agent/platform-ports': r('./packages/platform-ports/src/index.ts'),
      '@subtitle-agent/ai-orchestrator': r('./packages/ai-orchestrator/src/index.ts'),
      '@subtitle-agent/adapter-web': r('./packages/adapter-web/src/index.ts'),
      '@subtitle-agent/adapter-tauri': r('./packages/adapter-tauri/src/index.ts'),
    },
  },
  test: {
    include: ['packages/**/*.test.ts', 'apps/**/*.test.ts', 'apps/**/*.test.tsx', 'tests/**/*.test.ts'],
    environment: 'node',
    globals: true,
    // The default forks pool spawns child processes; threads stays inside one process,
    // which is also faster for this pure-TS suite.
    pool: 'threads',
    fileParallelism: false,
    setupFiles: ['tests/setup.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
      include: ['packages/core-domain/src/**', 'packages/ai-orchestrator/src/**', 'packages/adapter-web/src/**'],
      exclude: ['**/index.ts', '**/*.test.ts'],
    },
  },
});