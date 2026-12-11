import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { samplePayload } from './dev/sample-payload';

/** Dev server only: answers /api/wrapped with a sample payload. Never part of the build. */
function samplePayloadApi(): Plugin {
  return {
    name: 'git-wrapped-sample-payload',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/api/wrapped', (_req, res) => {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify(samplePayload));
      });
    },
  };
}

export default defineConfig(({ command }) => {
  // The published bundle must be React's production build, also when the caller has
  // NODE_ENV set to something else (vitest sets "test" for the e2e build).
  if (command === 'build') process.env.NODE_ENV = 'production';
  return {
    root: fileURLToPath(new URL('.', import.meta.url)),
    base: './',
    plugins: [react(), samplePayloadApi()],
    build: {
      outDir: '../dist/web',
      emptyOutDir: true,
    },
  };
});
