// 微信小游戏构建配置：把 src/sim/ 纯物理与成长核心 + weGame/src 轻量 Three.js 渲染与 Canvas HUD
// 打包成单个 IIFE 脚本 weGame/dist/bundle.js，主包严格控制在 4MB 以内。
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const projectRoot = path.resolve(root, '..');

export default defineConfig({
  root,
  base: './',
  build: {
    outDir: path.join(root, 'dist'),
    emptyOutDir: true,
    target: ['es2017', 'chrome61'],
    minify: 'esbuild',
    sourcemap: false,
    lib: {
      entry: path.join(root, 'src', 'index.ts'),
      formats: ['iife'],
      name: 'ApexVelocityWx',
      fileName: () => 'bundle.js',
    },
  },
  resolve: {
    alias: { '@': projectRoot },
  },
  define: {
    'import.meta.env.MODE': JSON.stringify('wechatgame'),
    'import.meta.env.BASE_URL': JSON.stringify('subpackages/world/'),
  },
});
