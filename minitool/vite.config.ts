import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const root = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  root,
  base: './',
  publicDir: resolve(root, '../public'),
  build: {
    target: 'es2022',
    outDir: resolve(root, 'dist'),
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 4000,
    sourcemap: false,
  },
  server: {
    port: 5200,
    host: true,
    strictPort: false,
    fs: { allow: [resolve(root, '..')] },
  },
  preview: { port: 4174, host: true },
});
