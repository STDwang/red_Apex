import { readFile, readdir, unlink, writeFile } from 'node:fs/promises';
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
  let offset = 12;
  let document;
  let binary;
  while (offset < buffer.length) {
    const length = buffer.readUInt32LE(offset);
    const type = buffer.readUInt32LE(offset + 4);
    offset += 8;
    const chunk = buffer.subarray(offset, offset + length);
    offset += length;
    if (type === 0x4e4f534a) document = JSON.parse(chunk.toString('utf8').replace(/\0+$/, '').trim());
    if (type === 0x004e4942) binary = chunk;
  }
  if (!document || !document.buffers?.length || !binary || document.buffers.length !== 1) {
    throw new Error(`GLB must contain one JSON document and one binary buffer: ${path}`);
  }
  document.buffers[0].uri = `data:application/octet-stream;base64,${binary.toString('base64')}`;
  return JSON.stringify(document);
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
}

await visit(dist);
const manifestPath = resolve(dist, 'assets', 'env', 'manifest.json');
const manifest = await readFile(manifestPath, 'utf8');
await writeFile(manifestPath, manifest.replace(/\.glb\b/g, '.json'));
console.log('Removed unsupported models/fonts and unused car thumbnails; upload file types are supported.');
