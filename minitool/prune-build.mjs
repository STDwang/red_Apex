import { readFile, readdir, rmdir, unlink, writeFile } from 'node:fs/promises';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const dist = resolve(root, 'dist');
const allowedExtensions = new Set([
  '.css', '.gif', '.html', '.jpeg', '.jpg', '.js', '.json', '.png', '.svg', '.webp', '.woff', '.woff2',
]);

function glbToJson(buffer, path) {
  if (buffer.toString('ascii', 0, 4) !== 'glTF' || buffer.readUInt32LE(4) !== 2) {
    throw new Error(`Unsupported GLB version: ${path}`);
  }
  // Keep the whole GLB container as base64. Emitting glTF JSON with a data:
  // buffer URI makes THREE.FileLoader fetch that URL; the mini-app sandbox
  // rejects it and the game fails to start. The runtime decodes locally and
  // hands the GLB ArrayBuffer straight to GLTFLoader.parseAsync.
  return JSON.stringify({ glb: buffer.toString('base64') });
}

async function visit(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) {
      await visit(path);
      continue;
    }
    if (/\.glb$/i.test(entry.name)) {
      const relativePath = relative(dist, path).replace(/\\/g, '/');
      const convert = /(?:_lod1|^assets\/env\/)/i.test(relativePath);
      if (convert) {
        const target = path.replace(/\.glb$/i, '.json');
        await writeFile(target, glbToJson(await readFile(path), path));
      }
      await unlink(path);
      continue;
    }
    if (entry.name.endsWith('_thumb.webp') || /\.(gltf|ttf|txt)$/i.test(entry.name)) {
      await unlink(path);
      continue;
    }
    const extension = entry.name.includes('.') ? `.${entry.name.split('.').pop()}`.toLowerCase() : '';
    if (!allowedExtensions.has(extension)) {
      throw new Error(`Unsupported minitool upload file type: ${path}`);
    }
  }
  const remaining = await readdir(directory);
  if (remaining.length === 0 && directory !== dist) {
    await rmdir(directory);
  }
}

await visit(dist);
const manifestPath = resolve(dist, 'assets', 'env', 'manifest.json');
const manifest = await readFile(manifestPath, 'utf8');
await writeFile(manifestPath, manifest.replace(/\.glb\b/g, '.json'));
console.log('Removed unsupported models/fonts and unused car thumbnails; upload file types are supported.');
