import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { loadEnv } from 'vite';
import { defineConfig } from 'vitest/config';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));

export default defineConfig(({ mode }) => {
  // The API port comes from the shared repo-root .env (default 4000).
  const env = loadEnv(mode, repoRoot, '');
  const apiTarget = `http://localhost:${env.PORT || '4000'}`;

  return {
    plugins: [react()],
    server: {
      port: 5173,
      proxy: { '/api': { target: apiTarget, changeOrigin: true } },
    },
    build: {
      // Recharts alone is ~500 kB minified; the app is a single screen, so one chunk is fine.
      chunkSizeWarningLimit: 900,
    },
    preview: {
      proxy: { '/api': { target: apiTarget, changeOrigin: true } },
    },
    test: {
      environment: 'node',
      include: ['src/**/*.test.ts'],
    },
  };
});
