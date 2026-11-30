import { defineConfig } from 'vite';

export default defineConfig({
  server: { host: true, port: 5173 },
  build: { target: 'es2022', sourcemap: true, chunkSizeWarningLimit: 8000 },
  optimizeDeps: { exclude: ['@babylonjs/core', '@babylonjs/gui', '@babylonjs/loaders'] },
});
