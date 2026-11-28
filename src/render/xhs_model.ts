// Xiaohongshu mini-app builds cannot ship .glb/.bin files, so each GLB is
// stored as base64 inside a .json wrapper. Decode it locally: Three's
// FileLoader resolves glTF buffer URIs with Request+fetch, which the mini-app
// sandbox rejects for very long `data:` URLs ("Failed to load buffer").
import type { GLTF, GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

export async function parseXhsGltf(loader: GLTFLoader, response: Response, path: string): Promise<GLTF> {
  if (!response.ok) throw new Error(`xhs model fetch failed: ${response.status}`);
  const text = await response.text();
  const head = text.trimStart()[0];
  if (head !== '{' && head !== '[') {
    throw new Error(`xhs model response is not JSON (${text.slice(0, 48)}): ${path}`);
  }
  const payload = JSON.parse(text) as { glb?: string };
  if (typeof payload.glb !== 'string') throw new Error('xhs model payload has no glb field');
  const binary = atob(payload.glb);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  // Parse the original GLB container: its binary buffer is internal, so no
  // data URI ever goes through fetch. External textures still use `path`.
  return loader.parseAsync(bytes.buffer, path);
}
