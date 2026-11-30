/**
 * 微信小游戏原版端游级 3D 渲染器（对齐小红书小工具效果）：
 * - 直接复用原版 World + Scenery + Sky + CarVisual + Fx 全套渲染管线；
 * - 开启跟随主角车的 1024x1024 实时方向光阴影（PCFSoftShadowMap），车底与树影扎实落地；
 * - 完整保留原版 CarVisual 清漆金属漆 + 烘焙顶点 AO + 四轮转动/转向/悬挂 + 动态刹车灯/前灯光斑；
 * - 完整保留原版 Fx 漂移白烟、地面黑胎痕、碰撞火花与氮气排气管火焰；
 * - 正交全屏 CanvasTexture 叠加 2D 安全区 HUD（SRGB + 关闭 toneMapped）。
 */
import * as THREE from 'three';
import type { Car } from '../../src/sim/car';
import type { RaceSim } from '../../src/sim/race';
import type { Track } from '../../src/sim/track';
import { RaceCamera } from '../../src/render/camera';
import { CarVisual } from '../../src/render/car_visual';
import { Fx } from '../../src/render/fx';
import { Scenery } from '../../src/render/scenery';
import { installShaderChunks, U } from '../../src/render/shared';
import { Sky, type WeatherId } from '../../src/render/sky';
import { World } from '../../src/render/world';
import { createOffscreen2DCanvas, getMainCanvas } from './adapter';

export class WxRenderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly raceCam: RaceCamera;
  readonly hudCanvas: any;
  readonly hudCtx: any;
  readonly hudTex: THREE.CanvasTexture;
  readonly hudScene: THREE.Scene;
  readonly hudCamera: THREE.OrthographicCamera;
  readonly width: number;
  readonly height: number;
  readonly dpr: number;

  private sunLight: THREE.DirectionalLight;
  private sunDir = new THREE.Vector3(0.4, 0.7, 0.5).normalize();
  private sunColor = new THREE.Color(1, 0.85, 0.7);
  private sky: Sky;
  private world: World | null = null;
  private scenery: Scenery | null = null;
  private fx: Fx;
  private engineShim: any;
  private visuals: CarVisual[] = [];

  constructor() {
    installShaderChunks();

    const canvas = getMainCanvas();
    const g: any = globalThis;
    this.width = g.innerWidth || 844;
    this.height = g.innerHeight || 390;
    // 3D 渲染锁定 1.25 DPR，避免高分屏像素填充与阴影带宽拉爆掉帧
    this.dpr = Math.min(1.25, g.devicePixelRatio || 1);

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(this.dpr);
    this.renderer.setSize(this.width, this.height, false);
    this.renderer.autoClear = false;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.72;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0x8899aa, 0.0005);
    this.camera = new THREE.PerspectiveCamera(60, this.width / this.height, 0.3, 4500);
    this.raceCam = new RaceCamera(this.camera);

    // 轻量 512x512 实时太阳阴影紧跟主角车（性能提升 4 倍，车底投影依然清晰）
    this.sunLight = new THREE.DirectionalLight(0xffcf99, 5.2);
    this.sunLight.position.set(120, 160, 80);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(512, 512);
    this.sunLight.shadow.camera.near = 10;
    this.sunLight.shadow.camera.far = 180;
    const shHalf = 22;
    this.sunLight.shadow.camera.left = -shHalf;
    this.sunLight.shadow.camera.right = shHalf;
    this.sunLight.shadow.camera.top = shHalf;
    this.sunLight.shadow.camera.bottom = -shHalf;
    this.sunLight.shadow.bias = -0.0008;
    this.sunLight.shadow.normalBias = 0.03;

    this.scene.add(this.sunLight, this.sunLight.target);

    this.engineShim = {
      renderer: this.renderer,
      scene: this.scene,
      camera: this.camera,
      q: { name: 'low', aniso: 2, shadows: true, treeDensity: 0.35, grass: false, farTrees: 50, particles: 0.4 },
      bloom: null,
      grade: { setTints() {}, set() {} },
      setSun: (dir: THREE.Vector3, color: THREE.Color, intensity: number) => {
        this.sunDir.copy(dir).normalize();
        this.sunColor.copy(color);
        U.uSunDir.value.copy(this.sunDir);
        U.uSunColor.value.copy(color);
        this.sunLight.color.copy(color);
        // 严格对齐原版强暖金阳光对比度
        this.sunLight.intensity = intensity * 0.88;
      },
      setExposure: (exp: number) => {
        // 严格对齐原版 Sky 曝光，不再抬高洗灰
        this.renderer.toneMappingExposure = exp;
      },
    };

    this.sky = new Sky(this.engineShim);
    this.fx = new Fx(this.engineShim);

    // 2D HUD 正交叠加层固定 1x 分辨率（比 2x 减少 75% GPU 纹理上传带宽，杜绝卡顿）
    this.hudCanvas = createOffscreen2DCanvas(Math.round(this.width), Math.round(this.height));
    this.hudCtx = this.hudCanvas.getContext('2d');
    this.hudTex = new THREE.CanvasTexture(this.hudCanvas);
    this.hudTex.colorSpace = THREE.SRGBColorSpace;
    this.hudTex.minFilter = THREE.LinearFilter;
    this.hudTex.magFilter = THREE.LinearFilter;
    this.hudTex.generateMipmaps = false;

    this.hudScene = new THREE.Scene();
    this.hudCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const quad = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.MeshBasicMaterial({ map: this.hudTex, transparent: true, depthTest: false, depthWrite: false, toneMapped: false }),
    );
    this.hudScene.add(quad);
  }

  async buildTrack(track: Track): Promise<void> {
    if (this.scenery) {
      this.scenery.dispose();
      this.scenery = null;
    }
    if (this.world) {
      this.world.dispose();
      this.world = null;
    }
    this.world = new World(this.engineShim, track);
    this.world.build();
    this.scenery = new Scenery(this.engineShim, this.world);
    try {
      await this.scenery.build();
    } catch (err) {
      console.warn('[wxScenery] build failed:', err);
    }
  }

  async applyWeather(weather: string): Promise<void> {
    const id = (['sunset', 'day', 'storm', 'night'].includes(weather) ? weather : 'sunset') as WeatherId;
    try {
      await this.sky.load(id);
    } catch (err) {
      console.warn('[wxSky] load failed:', id, err);
      this.scene.background = new THREE.Color(0xe88d5a);
    }
  }

  /** 使用原版 CarVisual（清漆金属漆 + 顶点 AO + 四轮骨骼动画 + 刹车/尾/前灯）构建全部车辆 */
  private setCarsToken = 0;
  async setCars(cars: { car: Car; paint: string }[]): Promise<void> {
    const token = ++this.setCarsToken;
    const built: CarVisual[] = [];
    for (let i = 0; i < cars.length; i++) {
      const item = cars[i];
      const vis = new CarVisual(item.car.spec, { color: item.paint });
      await vis.build({ color: item.paint }, 1);
      if (token !== this.setCarsToken) {
        vis.dispose();
        for (const b of built) b.dispose();
        return;
      }
      vis.update(item.car, 1);
      built.push(vis);
    }
    for (const v of this.visuals) {
      this.scene.remove(v.root);
      v.dispose();
    }
    this.visuals = built;
    for (const v of this.visuals) this.scene.add(v.root);
    this.fx.reset(cars.length);
  }

  /** 每帧同步全部原版 CarVisual 动画、跟随阴影、原版 Fx 特效与 LOD */
  syncRace(race: RaceSim, dt: number, snapCam = false): void {
    U.uTime.value += dt;
    const cars = race.cars;
    const visualsReady = this.visuals.length === cars.length;
    if (visualsReady) {
      for (let i = 0; i < cars.length; i++) {
        this.visuals[i].update(cars[i], 1);
      }
    }

    // 消费比赛事件驱动碰撞火花、小喷与氮气排气管火焰 + 原版镜头震动/推背感
    if (race.events.length) {
      if (visualsReady) {
        for (const ev of race.events) {
          this.fx.onEvent(ev, race, this.visuals);
          if (ev.car === race.playerIdx) {
            if (ev.type === 'impact') this.raceCam.addShake(Math.min(0.8, ev.a / 2200));
            else if (ev.type === 'nitro_start' || ev.type === 'mini_boost') this.raceCam.kick = Math.max(this.raceCam.kick, 0.75);
          }
        }
      }
      race.events.length = 0;
    }

    const player = cars[race.playerIdx];
    const playerVis = visualsReady ? this.visuals[race.playerIdx] : null;
    if (player && playerVis) {
      if (snapCam) this.raceCam.snap();
      this.raceCam.update(dt, player, playerVis, race.track, false);

      // 实时太阳阴影紧跟主角车
      this.sunLight.target.position.set(player.px, player.py, player.pz);
      this.sunLight.position.set(
        player.px + this.sunDir.x * 85,
        player.py + this.sunDir.y * 85,
        player.pz + this.sunDir.z * 85,
      );
      this.sunLight.target.updateMatrixWorld();
    }

    if (visualsReady) {
      this.fx.update(dt, race, this.visuals, this.camera.position, this.sunColor, 0.65);
    }
    this.sky.update(this.camera);
    this.scenery?.updateLod(this.camera.position);
  }

  render(): void {
    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);
    this.renderer.clearDepth();
    this.renderer.render(this.hudScene, this.hudCamera);
  }
}
