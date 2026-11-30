/**
 * 极速之巅 APEX VELOCITY — 微信小游戏主入口（Phase 2）。
 * 复用 src/sim/ 物理与 progression.ts 完整 IAA 经济循环，
 * 搭配轻量 Three.js 3D 渲染 + 原生 2D Canvas 安全区 HUD + 激励视频/插屏广告。
 */
import { installAll, getSafeAreaInsets, hasWx } from './adapter';

// 必须在 Three.js 任何模块执行前补齐微信 DOM / Storage / 振动环境
installAll();

import { makeInput } from '../../src/sim/car';
import { applyModelMeta, CAR_IDS, CAR_SPECS, type CarSpec } from '../../src/sim/car_specs';
import { loadCarMeta } from '../../src/render/car_visual';
import {
  applyFreeUpgrade,
  buildUpgradedSpec,
  buyCarWithCoins,
  buyPaintWithCoins,
  buyUpgradeWithCoins,
  calcCarPower,
  CAR_CATALOG,
  getCarPaints,
  getDailyFreeUpgradesLeft,
  getPaintRule,
  getRecommendedTrialCar,
  getStage,
  getUpgradeCost,
  getUpgrades,
  grantTripleRewardExtra,
  isCarUnlocked,
  isPaintUnlocked,
  loadProgression,
  MAX_UPGRADE_LEVEL,
  type RaceRewardBreakdown,
  recordCarTrial,
  settleRaceReward,
  unlockPaintByReward,
  UPGRADE_META,
  type UpgradeKey,
} from '../../src/sim/progression';
import { RaceSim } from '../../src/sim/race';
import { Track } from '../../src/sim/track';
import { TRACKS } from '../../src/sim/tracks';
import { interstitialAd, setInterstitialAdUnitId } from './interstitialAd';
import { initRewardedAd, requestRewardedVideo } from './rewardedAd';
import { wxAudio } from './wxAudio';
import { WxRenderer } from './wxRenderer';

declare const wx: any;

type Screen = 'menu' | 'garage' | 'race' | 'results';

interface HitRect {
  x: number;
  y: number;
  w: number;
  h: number;
  action: () => void;
}

const SIM_DT = 1 / 120;
const renderer = new WxRenderer();
const track = new Track(TRACKS.crimson_bay);
wxAudio.init();

/** 加载微信本地分包（world: 天空+PBR贴图 / env: 看台+真树+岩石） */
function loadSubpackage(name: string): Promise<void> {
  return new Promise((resolve) => {
    if (!hasWx() || typeof wx.loadSubpackage !== 'function') {
      resolve();
      return;
    }
    wx.loadSubpackage({
      name,
      success: () => resolve(),
      fail: (err: unknown) => {
        console.warn(`[wxSubpkg] loadSubpackage ${name} failed:`, err);
        resolve();
      },
    });
  });
}

const safe = getSafeAreaInsets();
const prog = loadProgression();

/** 预加载带真实模型几何的 CarSpec（保证车轮与车身 1:1 贴地） */
let metaSpecs: Record<string, CarSpec> = { ...CAR_SPECS };
async function initMetaSpecs(): Promise<void> {
  const next: Record<string, CarSpec> = {};
  for (const id of CAR_IDS) {
    const meta = await loadCarMeta(id);
    next[id] = meta ? applyModelMeta(CAR_SPECS[id], meta) : CAR_SPECS[id];
  }
  metaSpecs = next;
}

let screen: Screen = 'menu';
let racePaused = false;
let lastCountdownInt = 4;
let selectedCar = prog.unlockedCars[0] || 'aurion';
let selectedPaint = CAR_SPECS[selectedCar].paints[0];
let race: RaceSim | null = null;
let lastReward: RaceRewardBreakdown | null = null;
let lastPosition = 1;
let lastGapSec = 0;
let tripledThisRace = false;
let toastMsg = '';
let toastTimer = 0;
let hitRects: HitRect[] = [];
let hudDirty = true;
let hudTickAcc = 0;

function fmtRaceClock(sec: number): string {
  const s = Math.max(0, sec);
  const m = Math.floor(s / 60);
  const rem = s - m * 60;
  return `${String(m).padStart(2, '0')}:${rem < 10 ? '0' : ''}${rem.toFixed(1)}`;
}

// 多指触控状态（左手圆盘摇杆锁定唯一 identifier + 右半屏漂移/氮气独立互不冲突）
const touches = new Map<number, { x: number; y: number }>();
const controls = { steer: 0, knobX: 0, knobY: 0, joyActive: false, drift: false, nitro: false };
let joyTouchId: number | null = null;
let prevNitroBtn = false;

function getJoyGeom(): { cx: number; cy: number; outerR: number; maxDrag: number; knobR: number } {
  return {
    cx: safe.left + 76,
    cy: renderer.height - safe.bottom - 70,
    outerR: 56,
    maxDrag: 38,
    knobR: 24,
  };
}

function showToast(msg: string): void {
  toastMsg = msg;
  toastTimer = 2.2;
  hudDirty = true;
}

function startStageRace(opts?: { carId?: string; startFullNitro?: boolean; isTrial?: boolean }): void {
  const stage = getStage(prog.currentStage);
  const carId = opts?.carId ?? selectedCar;
  const paint = opts?.carId ? CAR_SPECS[carId].paints[0] : selectedPaint;
  const baseSpec = metaSpecs[carId] ?? CAR_SPECS[carId] ?? CAR_SPECS.aurion;
  const playerSpec = buildUpgradedSpec(baseSpec, getUpgrades(prog, carId), paint);

  void renderer.applyWeather(stage.weather);
  race = new RaceSim(track, {
    mode: 'race',
    laps: stage.laps,
    playerCar: carId,
    aiCount: stage.aiCount,
    difficulty: stage.difficulty,
    wet: stage.weather === 'storm' ? 0.65 : 0,
    seed: (Date.now() & 0xffff) | 1,
    arcade: true,
    abs: true,
    tcs: 1,
    steerAssist: 1,
    autoGear: true,
    specs: metaSpecs,
    playerSpec,
    startFullNitro: opts?.startFullNitro,
    aiSkillOffset: stage.aiSkillOffset,
  });

  const aiPalette = ['#38bdf8', '#facc15', '#f8fafc', '#a855f7', '#22c55e'];
  void renderer.setCars(
    race.cars.map((c, idx) => ({
      car: c,
      paint: idx === race!.playerIdx ? paint : aiPalette[idx % aiPalette.length],
    })),
  );
  renderer.syncRace(race, 0.016, true);
  race.startCountdown();
  racePaused = false;
  lastCountdownInt = 4;
  screen = 'race';
  tripledThisRace = false;
  lastReward = null;
  hudDirty = true;
}

function enterMenuPreview(): void {
  wxAudio.pauseAll();
  racePaused = false;
  const stage = getStage(prog.currentStage);
  void renderer.applyWeather(stage.weather);
  // 用一场静止展示比赛做 3D 背景
  race = new RaceSim(track, {
    mode: 'timetrial',
    laps: 1,
    playerCar: selectedCar,
    aiCount: 0,
    difficulty: 0,
    wet: 0,
    seed: 1,
    arcade: true,
    abs: true,
    tcs: 1,
    steerAssist: 1,
    autoGear: true,
    specs: metaSpecs,
  });
  void renderer.setCars([{ car: race.player, paint: selectedPaint }]);
  renderer.syncRace(race, 0.016, true);
  screen = 'menu';
  hudDirty = true;
}

function updateTouchControls(): void {
  controls.drift = false;
  controls.nitro = false;
  const W = renderer.width;
  const H = renderer.height;
  const joy = getJoyGeom();

  // 更新左手锁定摇杆手指
  if (joyTouchId !== null && touches.has(joyTouchId)) {
    const pt = touches.get(joyTouchId)!;
    let dx = pt.x - joy.cx;
    let dy = pt.y - joy.cy;
    const dist = Math.hypot(dx, dy);
    if (dist > joy.maxDrag) {
      dx = (dx / dist) * joy.maxDrag;
      dy = (dy / dist) * joy.maxDrag;
    }
    controls.joyActive = true;
    controls.knobX = dx;
    controls.knobY = dy;
    const normX = dx / joy.maxDrag;
    // sim 约定 steer 正值为左、负值为右，带 8% 死区
    controls.steer = Math.abs(normX) < 0.08 ? 0 : -Math.max(-1, Math.min(1, normX));
  } else {
    joyTouchId = null;
    controls.joyActive = false;
    controls.knobX = 0;
    controls.knobY = 0;
    controls.steer = 0;
  }

  // 右半屏漂移与氮气按钮（排除左手摇杆手指）
  for (const [id, pt] of touches.entries()) {
    if (id === joyTouchId) continue;
    if (pt.y < H * 0.48) continue;
    if (pt.x > W * 0.78) controls.nitro = true;
    else if (pt.x > W * 0.56) controls.drift = true;
  }
  hudDirty = true;
}

function handleTap(x: number, y: number): void {
  for (let i = hitRects.length - 1; i >= 0; i--) {
    const r = hitRects[i];
    if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) {
      r.action();
      hudDirty = true;
      return;
    }
  }
}

function bindTouchEvents(): void {
  if (!hasWx()) return;
  wx.onTouchStart((e: any) => {
    for (const t of e.changedTouches || []) {
      touches.set(t.identifier, { x: t.clientX, y: t.clientY });
      if (screen === 'race' && !racePaused && joyTouchId === null && t.clientX < renderer.width * 0.46 && t.clientY > renderer.height * 0.35) {
        joyTouchId = t.identifier;
      }
      if (screen !== 'race' || racePaused || t.clientY < renderer.height * 0.45) {
        handleTap(t.clientX, t.clientY);
      }
    }
    if (screen === 'race' && !racePaused) updateTouchControls();
  });
  wx.onTouchMove((e: any) => {
    for (const t of e.changedTouches || []) {
      touches.set(t.identifier, { x: t.clientX, y: t.clientY });
    }
    if (screen === 'race' && !racePaused) updateTouchControls();
  });
  const onEnd = (e: any) => {
    for (const t of e.changedTouches || []) {
      touches.delete(t.identifier);
      if (t.identifier === joyTouchId) joyTouchId = null;
    }
    if (screen === 'race' && !racePaused) updateTouchControls();
  };
  wx.onTouchEnd(onEnd);
  wx.onTouchCancel(onEnd);
}

// ------------------------------------------------------------------ 2D Canvas UI 绘制
function drawRoundRect(ctx: any, x: number, y: number, w: number, h: number, r: number, fill: string, stroke?: string): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
}

function addButton(ctx: any, x: number, y: number, w: number, h: number, label: string, fill: string, stroke: string, fontSize: number, action: () => void): void {
  drawRoundRect(ctx, x, y, w, h, 10, fill, stroke);
  ctx.fillStyle = '#ffffff';
  ctx.font = `bold ${fontSize}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, x + w / 2, y + h / 2);
  hitRects.push({ x, y, w, h, action });
}

function renderHudCanvas(): void {
  const ctx = renderer.hudCtx;
  const W = renderer.width;
  const H = renderer.height;
  ctx.clearRect(0, 0, W, H);
  hitRects = [];

  if (screen === 'menu') {
    const stage = getStage(prog.currentStage);
    const power = calcCarPower(selectedCar, getUpgrades(prog, selectedCar), selectedPaint);
    drawRoundRect(ctx, safe.left, safe.top + 8, 290, 86, 12, 'rgba(12,16,26,0.78)', 'rgba(255,209,102,0.5)');
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 22px sans-serif';
    ctx.fillText('极速之巅 APEX', safe.left + 14, safe.top + 18);
    ctx.fillStyle = '#ffd166';
    ctx.font = 'bold 14px sans-serif';
    ctx.fillText(`💰 ${prog.coins} 金币   第${stage.id}关 · ${stage.rankCn}`, safe.left + 14, safe.top + 48);
    ctx.fillStyle = power < stage.recommendedPower ? '#ff7a59' : '#93c5fd';
    ctx.font = '13px sans-serif';
    ctx.fillText(`当前战力 ${power} / 建议 ${stage.recommendedPower}`, safe.left + 14, safe.top + 70);

    const btnY = H - safe.bottom - 62;
    addButton(ctx, safe.left, btnY, 170, 54, `开始第 ${stage.id} 关`, '#ef4444', '#fca5a5', 17, () => startStageRace());
    addButton(ctx, safe.left + 184, btnY, 130, 54, '车库升级', 'rgba(15,23,42,0.85)', '#ffd166', 16, () => {
      screen = 'garage';
    });

    const trial = getRecommendedTrialCar(prog);
    if (trial) {
      const spec = CAR_SPECS[trial.id];
      const cnt = prog.carTrials[trial.id] ?? 0;
      addButton(
        ctx,
        W - safe.right - 255,
        btnY,
        255,
        54,
        `🎬 试驾${spec.name}(${cnt}/${trial.trialsToUnlock})`,
        '#16a34a',
        '#86efac',
        15,
        () => {
          void requestRewardedVideo().then((res) => {
            if (!res.granted) {
              showToast('需完整观看广告才可试驾');
              return;
            }
            const tr = recordCarTrial(prog, trial.id);
            if (tr.unlockedNow) showToast(`已永久解锁 ${spec.nameCn}！`);
            startStageRace({ carId: trial.id, startFullNitro: true, isTrial: true });
          });
        },
      );
    }
  } else if (screen === 'garage') {
    drawRoundRect(ctx, safe.left, safe.top + 8, W - safe.left - safe.right, H - safe.top - safe.bottom - 16, 14, 'rgba(12,16,26,0.9)', 'rgba(255,255,255,0.2)');
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#ffd166';
    ctx.font = 'bold 18px sans-serif';
    ctx.fillText(`车库升级 · 💰 ${prog.coins} 金币`, safe.left + 18, safe.top + 22);
    addButton(ctx, W - safe.right - 104, safe.top + 16, 88, 36, '返回', 'rgba(255,255,255,0.14)', '#94a3b8', 14, () => {
      screen = 'menu';
    });

    // 3 辆车切换
    CAR_IDS.forEach((id, idx) => {
      const unlocked = isCarUnlocked(prog, id);
      const spec = CAR_SPECS[id];
      const bx = safe.left + 18 + idx * 145;
      const by = safe.top + 60;
      const label = unlocked ? spec.name : `🔒 ${spec.name}`;
      addButton(ctx, bx, by, 136, 40, label, id === selectedCar ? '#2563eb' : 'rgba(255,255,255,0.1)', '#93c5fd', 13, () => {
        if (unlocked) {
          selectedCar = id;
          selectedPaint = spec.paints[0];
          enterMenuPreview();
          screen = 'garage';
        } else {
          const buy = buyCarWithCoins(prog, id);
          if (buy.ok) {
            selectedCar = id;
            selectedPaint = spec.paints[0];
            showToast(`已解锁 ${spec.nameCn}`);
          } else {
            showToast(buy.reason || '金币不足，可回主页看广告试驾解锁');
          }
        }
      });
    });

    // 涂装皮肤行（带金币/氮气轻量加成，紧贴车型行下方）
    const skins = getCarPaints(selectedCar);
    const skinY = safe.top + 106;
    const activeSkin = getPaintRule(selectedCar, selectedPaint);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#cbd5e1';
    ctx.font = 'bold 12px sans-serif';
    ctx.fillText(`涂装皮肤: ${activeSkin.nameCn} (${activeSkin.bonusLabel})`, safe.left + 18, skinY + 13);
    skins.slice(0, 6).forEach((sk, idx) => {
      const sx = safe.left + 250 + idx * 34;
      const unlocked = isPaintUnlocked(prog, selectedCar, sk.color);
      const isSel = sk.color.toLowerCase() === selectedPaint.toLowerCase();
      drawRoundRect(ctx, sx, skinY, 26, 26, 6, sk.color, isSel ? '#ffd166' : 'rgba(255,255,255,0.4)');
      if (!unlocked) {
        ctx.fillStyle = 'rgba(0,0,0,0.45)';
        ctx.fillRect(sx, skinY, 26, 26);
        ctx.fillStyle = '#ffffff';
        ctx.font = '11px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('🔒', sx + 13, skinY + 14);
      }
      hitRects.push({
        x: sx,
        y: skinY,
        w: 26,
        h: 26,
        action: () => {
          if (unlocked) {
            selectedPaint = sk.color;
            enterMenuPreview();
            screen = 'garage';
            showToast(`已装备「${sk.nameCn}」`);
          } else if (prog.coins >= sk.price) {
            const res = buyPaintWithCoins(prog, selectedCar, sk.color);
            if (res.ok) {
              selectedPaint = sk.color;
              enterMenuPreview();
              screen = 'garage';
              showToast(`已购买并装备「${sk.nameCn}」`);
            }
          } else {
            void requestRewardedVideo().then((r) => {
              if (!r.granted) {
                showToast(`需 ${sk.price} 金币或完整看广告解锁`);
                return;
              }
              unlockPaintByReward(prog, selectedCar, sk.color);
              selectedPaint = sk.color;
              enterMenuPreview();
              screen = 'garage';
              showToast(`已免费解锁「${sk.nameCn}」`);
            });
          }
        },
      });
    });

    // 4 项部件升级
    const upg = getUpgrades(prog, selectedCar);
    const freeLeft = getDailyFreeUpgradesLeft(prog);
    (Object.keys(UPGRADE_META) as UpgradeKey[]).forEach((k, idx) => {
      const lv = upg[k];
      const cost = getUpgradeCost(lv);
      const ry = safe.top + 142 + idx * 45;
      drawRoundRect(ctx, safe.left + 18, ry, W - safe.left - safe.right - 36, 39, 8, 'rgba(255,255,255,0.06)');
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 13px sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(`${UPGRADE_META[k].nameCn} Lv.${lv}/${MAX_UPGRADE_LEVEL}  (${UPGRADE_META[k].desc})`, safe.left + 30, ry + 20);

      const rightX = W - safe.right - 130;
      if (cost === null) {
        addButton(ctx, rightX, ry + 4, 102, 30, '已满级', 'rgba(255,255,255,0.12)', '#64748b', 12, () => {});
      } else if (prog.coins >= cost) {
        addButton(ctx, rightX, ry + 4, 102, 30, `💰 ${cost} 升级`, '#d97706', '#fde68a', 12, () => {
          const res = buyUpgradeWithCoins(prog, selectedCar, k);
          if (res.ok) showToast(`${UPGRADE_META[k].nameCn} 升至 Lv.${lv + 1}`);
        });
      } else if (freeLeft > 0) {
        addButton(ctx, rightX - 40, ry + 4, 142, 30, `🎬 免费升1级(${freeLeft})`, '#16a34a', '#86efac', 12, () => {
          void requestRewardedVideo().then((r) => {
            if (!r.granted) {
              showToast('未看完广告，未升级');
              return;
            }
            const res = applyFreeUpgrade(prog, selectedCar, k);
            if (res.ok) showToast(`${UPGRADE_META[k].nameCn} 免费升至 Lv.${lv + 1}`);
          });
        });
      } else {
        addButton(ctx, rightX, ry + 4, 102, 30, `差 ${cost - prog.coins} 币`, 'rgba(255,255,255,0.1)', '#94a3b8', 12, () => {
          showToast('跑一局赢金币后再升级');
        });
      }
    });
  } else if (screen === 'race' && race) {
    const p = race.player;
    const inf = race.playerInfo;
    const kmh = Math.round(Math.abs(p.speed) * 3.6);

    // 1. 左上角：对齐小红书极简透明速度表（大数字 + KM/H + 氮气槽 + 瓶数徽章）
    const spX = safe.left + 4;
    const spY = safe.top + 6;
    drawRoundRect(ctx, spX, spY, 168, 72, 10, 'rgba(10,14,22,0.48)', 'rgba(255,255,255,0.16)');
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = p.nitroOn ? '#38bdf8' : '#ffffff';
    ctx.font = 'italic bold 34px sans-serif';
    ctx.fillText(String(kmh), spX + 12, spY + 6);
    ctx.fillStyle = 'rgba(255,255,255,0.68)';
    ctx.font = 'bold 11px sans-serif';
    ctx.fillText('KM/H', spX + 86, spY + 26);

    // 氮气进度条 + 2 颗氮气瓶指示灯
    drawRoundRect(ctx, spX + 12, spY + 50, 102, 7, 3.5, 'rgba(255,255,255,0.18)');
    const nitroFillW = Math.max(0, Math.min(1, p.nitro)) * 102;
    if (nitroFillW > 2) drawRoundRect(ctx, spX + 12, spY + 50, nitroFillW, 7, 3.5, p.nitroOn ? '#facc15' : '#38bdf8');
    for (let b = 0; b < 2; b++) {
      drawRoundRect(ctx, spX + 120 + b * 20, spY + 46, 15, 14, 4, b < p.nitroBottles ? '#38bdf8' : 'rgba(255,255,255,0.14)', 'rgba(255,255,255,0.35)');
    }

    // 2. 顶部居中：极简半透明赛事信息胶囊（名次 / 圈数 / 计时）
    const midW = 248;
    const midX = (W - midW) / 2;
    const midY = safe.top + 8;
    drawRoundRect(ctx, midX, midY, midW, 34, 17, 'rgba(10,14,22,0.48)', 'rgba(255,255,255,0.16)');
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffd166';
    ctx.font = 'bold 14px sans-serif';
    ctx.fillText(
      `P${inf.position}/${race.cars.length}   ·   圈 ${Math.min(inf.lapsDone + 1, race.cfg.laps)}/${race.cfg.laps}   ·   ${fmtRaceClock(race.time)}`,
      W / 2,
      midY + 17,
    );

    // 起跑倒计时大字（3 / 2 / 1 / GO!）
    if (race.state === 'grid' || race.state === 'countdown') {
      const sec = Math.ceil(race.countdown);
      const label = sec > 3 ? 'READY' : sec >= 1 ? String(sec) : 'GO!';
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = 'italic bold 64px sans-serif';
      ctx.fillStyle = 'rgba(0,0,0,0.45)';
      ctx.fillText(label, W / 2 + 3, H * 0.36 + 3);
      ctx.fillStyle = sec <= 1 ? '#4ade80' : '#ffd166';
      ctx.fillText(label, W / 2, H * 0.36);
      ctx.restore();
    }

    // 3. 右上角（胶囊下方）：精致半透明功能小键（视角 / 复位 / 静音 / 暂停）
    const toolY = Math.max(safe.capsuleBottom + 8, safe.top + 50);
    addButton(ctx, W - safe.right - 224, toolY, 50, 30, '视角', 'rgba(10,14,22,0.48)', 'rgba(255,255,255,0.2)', 11, () => {
      renderer.raceCam.nextMode();
    });
    addButton(ctx, W - safe.right - 168, toolY, 50, 30, '复位', 'rgba(10,14,22,0.48)', 'rgba(255,255,255,0.2)', 11, () => {
      race?.resetCar(race.playerIdx);
      showToast('已复位到赛道');
    });
    addButton(ctx, W - safe.right - 112, toolY, 50, 30, wxAudio.isMuted() ? '静音' : '音效', 'rgba(10,14,22,0.48)', 'rgba(255,255,255,0.2)', 11, () => {
      wxAudio.toggleMute();
    });
    addButton(ctx, W - safe.right - 56, toolY, 50, 30, racePaused ? '继续' : '暂停', 'rgba(10,14,22,0.52)', 'rgba(255,209,102,0.65)', 11, () => {
      racePaused = !racePaused;
      if (racePaused) wxAudio.pauseAll();
    });

    if (racePaused) {
      drawRoundRect(ctx, W / 2 - 150, H / 2 - 80, 300, 160, 14, 'rgba(12,16,26,0.92)', '#ffd166');
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 22px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText('比赛已暂停', W / 2, H / 2 - 62);
      addButton(ctx, W / 2 - 120, H / 2 - 10, 110, 44, '继续比赛', '#16a34a', '#86efac', 15, () => {
        racePaused = false;
      });
      addButton(ctx, W / 2 + 10, H / 2 - 10, 110, 44, '回主页', 'rgba(255,255,255,0.14)', '#94a3b8', 15, () => {
        enterMenuPreview();
      });
    }

    // 4. 左侧圆盘拖拽摇杆 + 右侧漂移/氮气轻透触控键
    const joy = getJoyGeom();
    ctx.save();
    // 外圆盘底座
    ctx.beginPath();
    ctx.arc(joy.cx, joy.cy, joy.outerR, 0, Math.PI * 2);
    ctx.fillStyle = controls.joyActive ? 'rgba(10,14,22,0.52)' : 'rgba(10,14,22,0.38)';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = controls.joyActive ? 'rgba(255,255,255,0.65)' : 'rgba(255,255,255,0.3)';
    ctx.stroke();

    // 内虚线引导圈 + 左右方向小箭头
    ctx.beginPath();
    ctx.setLineDash([4, 4]);
    ctx.arc(joy.cx, joy.cy, joy.outerR * 0.58, 0, Math.PI * 2);
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.font = 'bold 12px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('◀', joy.cx - joy.outerR + 13, joy.cy);
    ctx.fillText('▶', joy.cx + joy.outerR - 13, joy.cy);

    // 可拖拽发光摇杆球
    const kx = joy.cx + controls.knobX;
    const ky = joy.cy + controls.knobY;
    ctx.beginPath();
    ctx.arc(kx, ky, joy.knobR, 0, Math.PI * 2);
    ctx.fillStyle = controls.joyActive ? 'rgba(255,140,66,0.9)' : 'rgba(255,255,255,0.36)';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = controls.joyActive ? '#ffffff' : 'rgba(255,255,255,0.75)';
    ctx.stroke();
    ctx.restore();

    // 右侧漂移与氮气触控键
    const by = H - safe.bottom - 70;
    drawRoundRect(ctx, W - safe.right - 190, by, 86, 62, 16, controls.drift ? 'rgba(250,204,21,0.65)' : 'rgba(10,14,22,0.42)', 'rgba(250,204,21,0.65)');
    drawRoundRect(
      ctx,
      W - safe.right - 92,
      by,
      92,
      62,
      16,
      controls.nitro ? 'rgba(56,189,248,0.75)' : p.nitroBottles > 0 ? 'rgba(34,197,94,0.58)' : 'rgba(10,14,22,0.38)',
      p.nitroBottles > 0 ? '#4ade80' : 'rgba(255,255,255,0.25)',
    );

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 15px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('漂移', W - safe.right - 147, by + 31);
    ctx.fillText(p.nitroBottles > 0 ? `N₂O ×${p.nitroBottles}` : 'N₂O', W - safe.right - 46, by + 31);
  } else if (screen === 'results' && lastReward) {
    const boxW = Math.min(540, W - 40);
    const boxH = Math.min(290, H - 36);
    const bx = (W - boxW) / 2;
    const by = (H - boxH) / 2;
    drawRoundRect(ctx, bx, by, boxW, boxH, 16, 'rgba(12,16,26,0.92)', 'rgba(255,209,102,0.6)');

    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillStyle = lastPosition === 1 ? '#ffd166' : '#ffffff';
    ctx.font = 'bold 26px sans-serif';
    ctx.fillText(lastPosition === 1 ? '🏆 冠军！段位晋级' : `完赛 · 第 ${lastPosition} 名`, W / 2, by + 18);

    ctx.fillStyle = '#fde047';
    ctx.font = 'bold 17px sans-serif';
    ctx.fillText(`本局获得 +${lastReward.total} 金币（余额 ${prog.coins}）`, W / 2, by + 56);

    if (lastPosition > 1 && lastGapSec > 0) {
      ctx.fillStyle = '#fb923c';
      ctx.font = '14px sans-serif';
      ctx.fillText(`⚡ 仅落后冠军 ${lastGapSec.toFixed(2)} 秒！升级引擎下把反超`, W / 2, by + 84);
    }

    // 超大号主视觉「看广告 3 倍领取奖励」按钮
    const tripleW = Math.min(360, boxW - 44);
    addButton(
      ctx,
      (W - tripleW) / 2,
      by + 116,
      tripleW,
      62,
      tripledThisRace ? '✅ 已 3 倍领取奖励' : `🎬 看广告 3倍领取 (+${lastReward.total * 2} 金币)`,
      tripledThisRace ? 'rgba(255,255,255,0.16)' : '#16a34a',
      '#86efac',
      19,
      () => {
        if (tripledThisRace || !lastReward) return;
        void requestRewardedVideo().then((res) => {
          if (!res.granted) {
            showToast('需完整观看视频才可 3 倍领取');
            return;
          }
          tripledThisRace = true;
          const extra = grantTripleRewardExtra(prog, lastReward!.total);
          showToast(`已额外到账 +${extra} 金币！`);
        });
      },
    );

    const subY = by + boxH - 64;
    addButton(ctx, bx + 24, subY, 150, 44, '下一局', '#ef4444', '#fca5a5', 15, () => startStageRace());
    addButton(ctx, bx + 190, subY, 150, 44, '车库升级', 'rgba(255,255,255,0.14)', '#ffd166', 15, () => {
      enterMenuPreview();
      screen = 'garage';
    });
    addButton(ctx, bx + boxW - 140, subY, 116, 44, '回主页', 'rgba(255,255,255,0.1)', '#94a3b8', 14, () => enterMenuPreview());
  }

  if (toastTimer > 0 && toastMsg) {
    drawRoundRect(ctx, W / 2 - 150, safe.top + 10, 300, 34, 17, 'rgba(15,23,42,0.92)', '#ffd166');
    ctx.fillStyle = '#ffd166';
    ctx.font = 'bold 13px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(toastMsg, W / 2, safe.top + 27);
  }

  renderer.hudTex.needsUpdate = true;
  hudDirty = false;
}

// ------------------------------------------------------------------ 主循环
bindTouchEvents();
void Promise.all([loadSubpackage('world'), loadSubpackage('env'), initMetaSpecs()]).then(async () => {
  await renderer.applyWeather(getStage(prog.currentStage).weather);
  await renderer.buildTrack(track);
  enterMenuPreview();
});

// 暴露全局钩子，方便在 game.js 中直接注入真实流量主广告位 ID
(globalThis as any).setAdUnitId = (id: string) => initRewardedAd(id);
(globalThis as any).setInterstitialAdUnitId = (id: string) => setInterstitialAdUnitId(id);

let lastTime = Date.now();
let acc = 0;

function tick(): void {
  const now = Date.now();
  const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
  lastTime = now;

  if (toastTimer > 0) {
    toastTimer = Math.max(0, toastTimer - dt);
    if (toastTimer === 0) hudDirty = true;
  }

  if (screen === 'race' && race && !racePaused) {
    const inp = makeInput();
    inp.throttle = 1; // 手机横屏自动油门
    inp.steer = controls.steer;
    inp.handbrake = controls.drift ? 1 : 0;
    inp.nitro = controls.nitro && !prevNitroBtn;
    if (inp.nitro && race.player.nitroBottles > 0 && !race.player.nitroOn) {
      wxAudio.playSfx('nitro', 0.8);
    }
    prevNitroBtn = controls.nitro;

    acc += dt;
    while (acc >= SIM_DT) {
      race.step(SIM_DT, inp);
      acc -= SIM_DT;
    }

    // 倒计时音效 + 引擎/漂移循环音效驱动
    if (race.state === 'countdown') {
      const c = Math.ceil(race.countdown);
      if (c < lastCountdownInt && c >= 1 && c <= 3) {
        wxAudio.playSfx('beep', 0.65);
        lastCountdownInt = c;
      }
      wxAudio.setRaceDriving(false);
    } else if (race.state === 'racing') {
      if (lastCountdownInt > 0) {
        wxAudio.playSfx('go', 0.8);
        lastCountdownInt = 0;
      }
      const kmh = Math.abs(race.player.speed) * 3.6;
      wxAudio.setRaceDriving(true, kmh, controls.drift);
    }

    renderer.syncRace(race, dt, false);
    // 节流 2D HUD 纹理上传到 ~12Hz（避免 60Hz 每帧全屏拷贝纹理导致卡顿）
    hudTickAcc += dt;
    if (hudTickAcc >= 0.08) {
      hudTickAcc = 0;
      hudDirty = true;
    }

    if (race.playerInfo.finished) {
      wxAudio.pauseAll();
      wxAudio.playSfx('go', 0.85);
      lastPosition = race.playerInfo.position;
      const leader = race.info[race.order[0]];
      lastGapSec = lastPosition > 1 && leader?.finished ? Math.max(0, race.playerInfo.finishTime - leader.finishTime) : 0;
      lastReward = settleRaceReward(prog, {
        position: lastPosition,
        solo: false,
        stageId: prog.currentStage,
        isNewPb: false,
        carId: race.player.spec.id,
        paintColor: selectedPaint,
      });
      // 每 2 局结算静默触发一次插屏广告
      if (prog.totalRaces >= 2 && prog.totalRaces % 2 === 0) {
        void interstitialAd.show();
      }
      screen = 'results';
      hudDirty = true;
    }
  } else if (race) {
    renderer.syncRace(race, dt, false);
  }

  if (hudDirty) renderHudCanvas();
  renderer.render();
  requestAnimationFrame(tick);
}

requestAnimationFrame(tick);
