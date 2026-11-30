/**
 * 微信小游戏零依赖纯同步二进制 GLB 解析器（供赛车模型与 Scenery 景物共用）。
 * 支持 POSITION / NORMAL / TEXCOORD_0 / COLOR_0 / TANGENT 及 Uint8 / Uint16 / Uint32 / Float32，
 * 彻底绕过 GLTFLoader 在微信小游戏中的 Blob / URL / fetch 兼容雷。
 */
import * as THREE from 'three';

declare const wx: any;

const glbCache = new Map<string, THREE.Group | null>();

function numComponents(type: string): number {
  if (type === 'SCALAR') return 1;
  if (type === 'VEC2') return 2;
  if (type === 'VEC3') return 3;
  if (type === 'VEC4') return 4;
  return 1;
}

export function parseGlbSync(ab: ArrayBuffer): THREE.Group | null {
  const dv = new DataView(ab);
  if (ab.byteLength < 20 || dv.getUint32(0, true) !== 0x46546c67) return null;

  const jsonLen = dv.getUint32(12, true);
  const jsonBytes = new Uint8Array(ab, 20, jsonLen);
  let jsonStr = '';
  for (let i = 0; i < jsonBytes.length; i++) jsonStr += String.fromCharCode(jsonBytes[i]);
  const gltf = JSON.parse(jsonStr);

  const binHeaderOff = 20 + jsonLen;
  if (binHeaderOff + 8 > ab.byteLength) return null;
  const binLen = dv.getUint32(binHeaderOff, true);
  const binOff = binHeaderOff + 8;
  const binBuf = ab.slice(binOff, binOff + binLen);

  const accessors: any[] = gltf.accessors || [];
  const bufferViews: any[] = gltf.bufferViews || [];
  const materials: any[] = gltf.materials || [];
  const meshes: any[] = gltf.meshes || [];
  const nodes: any[] = gltf.nodes || [];

  const readAccessor = (accIdx: number): { arr: THREE.TypedArray; itemSize: number; normalized: boolean } | null => {
    const acc = accessors[accIdx];
    if (!acc) return null;
    const bv = bufferViews[acc.bufferView];
    if (!bv) return null;
    const itemSize = numComponents(acc.type);
    const count = acc.count * itemSize;
    const byteOffset = (bv.byteOffset || 0) + (acc.byteOffset || 0);
    const normalized = acc.normalized === true;
    if (acc.componentType === 5126) return { arr: new Float32Array(binBuf, byteOffset, count), itemSize, normalized };
    if (acc.componentType === 5123) return { arr: new Uint16Array(binBuf, byteOffset, count), itemSize, normalized };
    if (acc.componentType === 5125) return { arr: new Uint32Array(binBuf, byteOffset, count), itemSize, normalized };
    if (acc.componentType === 5121) return { arr: new Uint8Array(binBuf, byteOffset, count), itemSize, normalized };
    return null;
  };

  const buildNode = (nodeIdx: number): THREE.Object3D => {
    const nd = nodes[nodeIdx] || {};
    const group = new THREE.Group();
    group.name = nd.name || '';
    if (Array.isArray(nd.translation)) group.position.set(nd.translation[0], nd.translation[1], nd.translation[2]);
    if (Array.isArray(nd.rotation)) group.quaternion.set(nd.rotation[0], nd.rotation[1], nd.rotation[2], nd.rotation[3]);
    if (Array.isArray(nd.scale)) group.scale.set(nd.scale[0], nd.scale[1], nd.scale[2]);
    if (Array.isArray(nd.matrix) && nd.matrix.length === 16) {
      const m = new THREE.Matrix4().fromArray(nd.matrix);
      m.decompose(group.position, group.quaternion, group.scale);
    }

    if (typeof nd.mesh === 'number' && meshes[nd.mesh]) {
      for (const prim of meshes[nd.mesh].primitives || []) {
        const attrs = prim.attributes || {};
        const pos = attrs.POSITION !== undefined ? readAccessor(attrs.POSITION) : null;
        if (!pos) continue;
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(pos.arr, pos.itemSize, pos.normalized));
        if (attrs.NORMAL !== undefined) {
          const norm = readAccessor(attrs.NORMAL);
          if (norm) geo.setAttribute('normal', new THREE.BufferAttribute(norm.arr, norm.itemSize, norm.normalized));
        }
        if (attrs.TEXCOORD_0 !== undefined) {
          const uv = readAccessor(attrs.TEXCOORD_0);
          if (uv) geo.setAttribute('uv', new THREE.BufferAttribute(uv.arr, uv.itemSize, uv.normalized));
        }
        if (attrs.COLOR_0 !== undefined) {
          const col = readAccessor(attrs.COLOR_0);
          if (col) geo.setAttribute('color', new THREE.BufferAttribute(col.arr, col.itemSize, col.normalized));
        }
        if (attrs.TANGENT !== undefined) {
          const tan = readAccessor(attrs.TANGENT);
          if (tan) geo.setAttribute('tangent', new THREE.BufferAttribute(tan.arr, tan.itemSize, tan.normalized));
        }
        if (prim.indices !== undefined) {
          const idx = readAccessor(prim.indices);
          if (idx) geo.setIndex(new THREE.BufferAttribute(idx.arr, 1));
        }
        if (!geo.getAttribute('normal')) geo.computeVertexNormals();
        const matName = typeof prim.material === 'number' ? (materials[prim.material]?.name || '') : '';
        const placeholderMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
        placeholderMat.name = matName;
        group.add(new THREE.Mesh(geo, placeholderMat));
      }
    }
    for (const childIdx of nd.children || []) {
      group.add(buildNode(childIdx));
    }
    return group;
  };

  const root = new THREE.Group();
  const sceneNodes: number[] = gltf.scenes?.[gltf.scene ?? 0]?.nodes || [];
  for (const ni of sceneNodes) root.add(buildNode(ni));
  return root;
}

/** 从微信本地代码包/分包同步读取 .bin(GLB) 并缓存模板 */
export function loadWxGlbSync(relPath: string): THREE.Group | null {
  if (glbCache.has(relPath)) return glbCache.get(relPath) ?? null;

  let result: THREE.Group | null = null;
  try {
    if (typeof wx !== 'undefined' && typeof wx.getFileSystemManager === 'function') {
      const fs = wx.getFileSystemManager();
      const clean = relPath.replace(/^\.\//, '');
      let raw: any = null;
      for (const p of [clean, `./${clean}`]) {
        try {
          raw = fs.readFileSync(p);
          if (raw) break;
        } catch {
          /* next */
        }
      }
      if (raw) {
        const ab: ArrayBuffer | null =
          raw instanceof ArrayBuffer
            ? raw
            : ArrayBuffer.isView(raw)
              ? (raw.buffer as ArrayBuffer).slice(raw.byteOffset, raw.byteOffset + raw.byteLength)
              : null;
        if (ab) result = parseGlbSync(ab);
      }
    }
  } catch (err) {
    console.warn('[wxGLB] load failed:', relPath, err);
  }
  glbCache.set(relPath, result);
  return result;
}
