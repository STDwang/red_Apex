/**
 * 微信小游戏 Three.js + 物理引擎运行环境适配层。
 * 必须在 Three.js 创建 WebGLRenderer 前调用 installAll()，补齐 window/document/localStorage/vibrate/音频桩。
 */

declare const wx: any;

let mainCanvas: any = null;

export function hasWx(): boolean {
  return typeof wx !== 'undefined';
}

export function getMainCanvas(): any {
  if (mainCanvas) return mainCanvas;
  if (hasWx() && typeof wx.createCanvas === 'function') {
    mainCanvas = wx.createCanvas();
    // Three.js WebGLRenderer 内部会读取 canvas.style 与 addEventListener
    if (!mainCanvas.style) mainCanvas.style = {};
    if (typeof mainCanvas.addEventListener !== 'function') mainCanvas.addEventListener = () => {};
    if (typeof mainCanvas.removeEventListener !== 'function') mainCanvas.removeEventListener = () => {};
    return mainCanvas;
  }
  return null;
}

export function createOffscreen2DCanvas(width: number, height: number): any {
  const c = hasWx() ? wx.createCanvas() : (globalThis as any).document.createElement('canvas');
  c.width = width;
  c.height = height;
  if (!c.style) c.style = {};
  return c;
}

export function installDomForThree(): void {
  if (!hasWx()) return;
  const g: any = globalThis;
  const sys = typeof wx.getWindowInfo === 'function' ? wx.getWindowInfo() : wx.getSystemInfoSync();
  const canvas = getMainCanvas();

  g.window = g;
  g.self = g;
  g.innerWidth = sys.windowWidth || 844;
  g.innerHeight = sys.windowHeight || 390;
  g.devicePixelRatio = Math.min(1.25, sys.pixelRatio || 1);
  if (typeof g.addEventListener !== 'function') g.addEventListener = () => {};
  if (typeof g.removeEventListener !== 'function') g.removeEventListener = () => {};
  if (!g.performance) g.performance = { now: () => Date.now() };
  if (typeof g.HTMLCanvasElement === 'undefined') g.HTMLCanvasElement = function HTMLCanvasElement() {};
  if (typeof g.HTMLImageElement === 'undefined') g.HTMLImageElement = function HTMLImageElement() {};
  // GLTFLoader.parse 解析 GLB 头部 JSON 需要 TextDecoder；为兼容微信老基础库提供轻量 UTF-8 polyfill
  if (typeof g.TextDecoder === 'undefined') {
    g.TextDecoder = class MiniTextDecoder {
      decode(input?: ArrayBuffer | ArrayBufferView): string {
        if (!input) return '';
        const bytes = input instanceof ArrayBuffer
          ? new Uint8Array(input)
          : new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
        let out = '';
        for (let i = 0; i < bytes.length; ) {
          const c = bytes[i++];
          if (c < 0x80) out += String.fromCharCode(c);
          else if (c < 0xe0) out += String.fromCharCode(((c & 0x1f) << 6) | (bytes[i++] & 0x3f));
          else if (c < 0xf0) out += String.fromCharCode(((c & 0x0f) << 12) | ((bytes[i++] & 0x3f) << 6) | (bytes[i++] & 0x3f));
          else {
            const cp = ((c & 0x07) << 18) | ((bytes[i++] & 0x3f) << 12) | ((bytes[i++] & 0x3f) << 6) | (bytes[i++] & 0x3f);
            const u = cp - 0x10000;
            out += String.fromCharCode(0xd800 + (u >> 10), 0xdc00 + (u & 0x3ff));
          }
        }
        return out;
      }
    };
  }

  g.document = {
    createElement(tag: string) {
      const t = String(tag || '').toLowerCase();
      if (t === 'canvas') {
        const c = wx.createCanvas();
        if (!c.style) c.style = {};
        if (typeof c.addEventListener !== 'function') c.addEventListener = () => {};
        if (typeof c.removeEventListener !== 'function') c.removeEventListener = () => {};
        return c;
      }
      if (t === 'img' || t === 'image') {
        return typeof wx.createImage === 'function' ? wx.createImage() : {};
      }
      return { style: {}, addEventListener() {}, removeEventListener() {} };
    },
    createElementNS(_ns: string, tag: string) {
      return g.document.createElement(tag);
    },
    body: { appendChild() {}, removeChild() {} },
    head: { appendChild() {} },
    documentElement: { style: {} },
    addEventListener() {},
    removeEventListener() {},
    canvas,
  };
}

export function installStorage(): void {
  if (!hasWx()) return;
  const storage = {
    getItem(key: string): string | null {
      try {
        const v = wx.getStorageSync(key);
        return v === '' || v === undefined || v === null ? null : String(v);
      } catch {
        return null;
      }
    },
    setItem(key: string, value: string): void {
      try {
        wx.setStorageSync(key, String(value));
      } catch {
        /* ignore */
      }
    },
    removeItem(key: string): void {
      try {
        wx.removeStorageSync(key);
      } catch {
        /* ignore */
      }
    },
    clear(): void {},
    key(): string | null {
      return null;
    },
    get length(): number {
      return 0;
    },
  };
  (globalThis as any).localStorage = storage;
}

export function installHaptics(): void {
  if (!hasWx()) return;
  const g: any = globalThis;
  g.navigator = g.navigator || {};
  g.navigator.vibrate = (pattern: number | number[]): boolean => {
    try {
      const ms = typeof pattern === 'number' ? pattern : pattern[0] || 20;
      if (ms >= 60) wx.vibrateLong({ type: 'heavy' });
      else wx.vibrateShort({ type: ms >= 22 ? 'medium' : 'light' });
    } catch {
      /* ignore */
    }
    return true;
  };
}

export function getSafeAreaInsets(): { top: number; bottom: number; left: number; right: number; capsuleLeft: number; capsuleBottom: number } {
  if (!hasWx()) return { top: 12, bottom: 16, left: 16, right: 16, capsuleLeft: 740, capsuleBottom: 48 };
  try {
    const win = typeof wx.getWindowInfo === 'function' ? wx.getWindowInfo() : wx.getSystemInfoSync();
    const menu = typeof wx.getMenuButtonBoundingClientRect === 'function' ? wx.getMenuButtonBoundingClientRect() : null;
    const sa = win.safeArea || { top: 0, bottom: win.windowHeight, left: 0, right: win.windowWidth };
    return {
      top: Math.max(8, sa.top || 0),
      bottom: Math.max(12, (win.windowHeight || 390) - (sa.bottom || win.windowHeight || 390)),
      left: Math.max(16, sa.left || 0),
      right: Math.max(16, (win.windowWidth || 844) - (sa.right || win.windowWidth || 844)),
      capsuleLeft: menu?.left ?? (win.windowWidth || 844) - 108,
      capsuleBottom: menu?.bottom ?? 48,
    };
  } catch {
    return { top: 12, bottom: 16, left: 16, right: 16, capsuleLeft: 740, capsuleBottom: 48 };
  }
}

export function installAll(): void {
  installDomForThree();
  installStorage();
  installHaptics();
}
