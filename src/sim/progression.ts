/**
 * 局外成长与 IAA 金币经济核心模块（纯 TypeScript，零 DOM / 零平台依赖）。
 * 覆盖：12 级车神段位闯关、3 车双轨解锁（金币 + 累计试驾送车）、
 * 4 项部件升级（引擎/氮气爆发/氮气容量/漂移抓地）、带轻量加成的涂装皮肤与单局金币结算。
 */
import { CAR_IDS, CAR_SPECS, CarSpec } from './car_specs';

export type UpgradeKey = 'engine' | 'nitroPower' | 'nitroDur' | 'grip';

export interface CarUpgrades {
  engine: number;
  nitroPower: number;
  nitroDur: number;
  grip: number;
}

export interface CarUnlockRule {
  id: string;
  price: number;
  trialsToUnlock: number;
  tier: 'B' | 'A' | 'S';
  tierLabel: string;
}

export interface PaintSkinRule {
  color: string;
  nameCn: string;
  price: number;
  /** 本局金币加成百分比（如 15 表示 +15%） */
  coinBonusPct: number;
  /** 氮气爆发额外加成（如 0.04 表示 +4%） */
  nitroBonus: number;
  bonusLabel: string;
}

export interface CareerStage {
  id: number;
  nameCn: string;
  rankCn: string;
  weather: 'sunset' | 'day' | 'storm' | 'night';
  laps: number;
  aiCount: number;
  difficulty: number;
  aiSkillOffset: number;
  firstClearBonus: number;
  /** 建议战力（用于卡点提示） */
  recommendedPower: number;
}

export interface ProgressionState {
  version: 1;
  coins: number;
  unlockedCars: string[];
  /** 每辆车累计试驾次数（达到 trialsToUnlock 自动永久解锁） */
  carTrials: Record<string, number>;
  /** 已解锁涂装，key 为 `${carId}|${color.toLowerCase()}` */
  unlockedPaints: string[];
  /** 每辆车的 4 项部件等级（0..MAX_UPGRADE_LEVEL） */
  upgrades: Record<string, CarUpgrades>;
  /** 当前已推进到的最高段位关（1..12） */
  currentStage: number;
  /** 已夺冠的关卡 ID 列表 */
  clearedStages: number[];
  /** 累计完赛局数（用于控制插屏节奏） */
  totalRaces: number;
  /** 今日通过视频免费升级已使用次数 */
  dailyFreeUpgradeDate: string;
  dailyFreeUpgradeCount: number;
}

export interface RaceRewardBreakdown {
  rankCoins: number;
  firstClearBonus: number;
  pbBonus: number;
  skinBonusCoins: number;
  skinBonusPct: number;
  total: number;
  stageClearedNow: boolean;
}

export const MAX_UPGRADE_LEVEL = 5;
export const UPGRADE_COSTS = [150, 300, 550, 900, 1400] as const;
export const DAILY_FREE_UPGRADE_LIMIT = 3;

export const UPGRADE_META: Record<UpgradeKey, { nameCn: string; en: string; desc: string }> = {
  engine: { nameCn: '引擎动力', en: 'ENGINE', desc: '扭矩 +4.5% / 级' },
  nitroPower: { nameCn: '氮气爆发', en: 'NITRO BOOST', desc: '加速推力 +5% / 级' },
  nitroDur: { nameCn: '氮气容量', en: 'NITRO TANK', desc: '喷射时长 +0.35s / 级' },
  grip: { nameCn: '漂移抓地', en: 'GRIP & DRIFT', desc: '过弯抓地 +3% / 级' },
};

export const CAR_CATALOG: Record<string, CarUnlockRule> = {
  aurion: { id: 'aurion', price: 0, trialsToUnlock: 0, tier: 'B', tierLabel: 'B级 · 街头跑车' },
  valken: { id: 'valken', price: 3000, trialsToUnlock: 3, tier: 'A', tierLabel: 'A级 · 赛道猛兽' },
  zephyr: { id: 'zephyr', price: 8000, trialsToUnlock: 5, tier: 'S', tierLabel: 'S级 · 巅峰超跑' },
};

const SKIN_PRESETS: { nameCn: string; price: number; coinBonusPct: number; nitroBonus: number; bonusLabel: string }[] = [
  { nameCn: '原厂涂装', price: 0, coinBonusPct: 0, nitroBonus: 0, bonusLabel: '基础涂装' },
  { nameCn: '竞速哑光', price: 500, coinBonusPct: 10, nitroBonus: 0, bonusLabel: '金币 +10%' },
  { nameCn: '熔岩金属', price: 800, coinBonusPct: 15, nitroBonus: 0, bonusLabel: '金币 +15%' },
  { nameCn: '电光疾风', price: 1100, coinBonusPct: 10, nitroBonus: 0.04, bonusLabel: '金币+10% · 氮气+4%' },
  { nameCn: '暗夜碳纤', price: 1400, coinBonusPct: 20, nitroBonus: 0.03, bonusLabel: '金币+20% · 氮气+3%' },
  { nameCn: '冠军幻彩', price: 1800, coinBonusPct: 25, nitroBonus: 0.05, bonusLabel: '金币+25% · 氮气+5%' },
];

export const CAREER_STAGES: CareerStage[] = [
  { id: 1, nameCn: '赤霞初试', rankCn: '青铜 III', weather: 'sunset', laps: 1, aiCount: 3, difficulty: 0, aiSkillOffset: -0.045, firstClearBonus: 150, recommendedPower: 100 },
  { id: 2, nameCn: '晴空极速', rankCn: '青铜 II', weather: 'day', laps: 1, aiCount: 3, difficulty: 0, aiSkillOffset: -0.015, firstClearBonus: 160, recommendedPower: 112 },
  { id: 3, nameCn: '暮色突围', rankCn: '青铜 I', weather: 'sunset', laps: 1, aiCount: 4, difficulty: 0, aiSkillOffset: 0.015, firstClearBonus: 180, recommendedPower: 126 },
  { id: 4, nameCn: '暴雨弯道', rankCn: '白银 III', weather: 'storm', laps: 1, aiCount: 4, difficulty: 1, aiSkillOffset: -0.02, firstClearBonus: 200, recommendedPower: 142 },
  { id: 5, nameCn: '午夜霓虹', rankCn: '白银 II', weather: 'night', laps: 1, aiCount: 4, difficulty: 1, aiSkillOffset: 0.0, firstClearBonus: 220, recommendedPower: 158 },
  { id: 6, nameCn: '双圈耐力', rankCn: '白银 I', weather: 'day', laps: 2, aiCount: 4, difficulty: 1, aiSkillOffset: 0.015, firstClearBonus: 260, recommendedPower: 175 },
  { id: 7, nameCn: '狂风赤湾', rankCn: '黄金 III', weather: 'storm', laps: 1, aiCount: 5, difficulty: 1, aiSkillOffset: 0.03, firstClearBonus: 300, recommendedPower: 192 },
  { id: 8, nameCn: '暗夜猎手', rankCn: '黄金 II', weather: 'night', laps: 2, aiCount: 5, difficulty: 2, aiSkillOffset: -0.025, firstClearBonus: 340, recommendedPower: 210 },
  { id: 9, nameCn: '黄昏决战', rankCn: '黄金 I', weather: 'sunset', laps: 2, aiCount: 5, difficulty: 2, aiSkillOffset: -0.005, firstClearBonus: 380, recommendedPower: 228 },
  { id: 10, nameCn: '雷雨巅峰', rankCn: '铂金 II', weather: 'storm', laps: 2, aiCount: 5, difficulty: 2, aiSkillOffset: 0.01, firstClearBonus: 440, recommendedPower: 248 },
  { id: 11, nameCn: '星夜传说', rankCn: '铂金 I', weather: 'night', laps: 2, aiCount: 5, difficulty: 2, aiSkillOffset: 0.025, firstClearBonus: 500, recommendedPower: 268 },
  { id: 12, nameCn: '极速之巅', rankCn: '车神', weather: 'sunset', laps: 2, aiCount: 5, difficulty: 2, aiSkillOffset: 0.04, firstClearBonus: 800, recommendedPower: 290 },
];

const STORAGE_KEY = 'apex-progression-v1';

function todayKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function defaultUpgrades(): CarUpgrades {
  return { engine: 0, nitroPower: 0, nitroDur: 0, grip: 0 };
}

export function paintKey(carId: string, color: string): string {
  return `${carId}|${color.toLowerCase()}`;
}

export function createInitialProgression(): ProgressionState {
  const upgrades: Record<string, CarUpgrades> = {};
  const unlockedPaints: string[] = [];
  for (const id of CAR_IDS) {
    upgrades[id] = defaultUpgrades();
    const firstPaint = CAR_SPECS[id]?.paints[0];
    if (firstPaint) unlockedPaints.push(paintKey(id, firstPaint));
  }
  return {
    version: 1,
    coins: 120, // 给少量启动资金，首局完赛即够升第 1 级建立爽感
    unlockedCars: ['aurion'],
    carTrials: {},
    unlockedPaints,
    upgrades,
    currentStage: 1,
    clearedStages: [],
    totalRaces: 0,
    dailyFreeUpgradeDate: todayKey(),
    dailyFreeUpgradeCount: 0,
  };
}

export function loadProgression(): ProgressionState {
  const base = createInitialProgression();
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null;
    if (!raw) return base;
    const parsed = JSON.parse(raw) as Partial<ProgressionState>;
    const state: ProgressionState = {
      ...base,
      ...parsed,
      version: 1,
      coins: typeof parsed.coins === 'number' && Number.isFinite(parsed.coins) ? Math.max(0, Math.floor(parsed.coins)) : base.coins,
      unlockedCars: Array.isArray(parsed.unlockedCars) && parsed.unlockedCars.length ? Array.from(new Set(['aurion', ...parsed.unlockedCars])) : base.unlockedCars,
      carTrials: { ...(parsed.carTrials ?? {}) },
      unlockedPaints: Array.isArray(parsed.unlockedPaints) ? Array.from(new Set([...base.unlockedPaints, ...parsed.unlockedPaints])) : base.unlockedPaints,
      upgrades: { ...base.upgrades },
      currentStage: typeof parsed.currentStage === 'number' ? Math.max(1, Math.min(CAREER_STAGES.length, Math.floor(parsed.currentStage))) : 1,
      clearedStages: Array.isArray(parsed.clearedStages) ? parsed.clearedStages : [],
      totalRaces: typeof parsed.totalRaces === 'number' ? Math.max(0, Math.floor(parsed.totalRaces)) : 0,
    };
    if (parsed.upgrades) {
      for (const id of CAR_IDS) {
        const u = parsed.upgrades[id];
        if (u) {
          state.upgrades[id] = {
            engine: clampLv(u.engine),
            nitroPower: clampLv(u.nitroPower),
            nitroDur: clampLv(u.nitroDur),
            grip: clampLv(u.grip),
          };
        }
      }
    }
    return state;
  } catch {
    return base;
  }
}

function clampLv(v: unknown): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? Math.floor(v) : 0;
  return Math.max(0, Math.min(MAX_UPGRADE_LEVEL, n));
}

export function saveProgression(state: ProgressionState): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    }
  } catch {
    /* 忽略无痕模式或存储已满异常 */
  }
}

export function getCarPaints(carId: string): PaintSkinRule[] {
  const spec = CAR_SPECS[carId] ?? CAR_SPECS.aurion;
  return spec.paints.map((color, idx) => {
    const preset = SKIN_PRESETS[idx] ?? SKIN_PRESETS[SKIN_PRESETS.length - 1];
    return {
      color,
      nameCn: preset.nameCn,
      price: preset.price,
      coinBonusPct: preset.coinBonusPct,
      nitroBonus: preset.nitroBonus,
      bonusLabel: preset.bonusLabel,
    };
  });
}

export function getPaintRule(carId: string, color: string): PaintSkinRule {
  const list = getCarPaints(carId);
  const found = list.find((p) => p.color.toLowerCase() === color.toLowerCase());
  return found ?? list[0];
}

export function isCarUnlocked(state: ProgressionState, carId: string): boolean {
  return state.unlockedCars.includes(carId) || (CAR_CATALOG[carId]?.price ?? 0) === 0;
}

export function isPaintUnlocked(state: ProgressionState, carId: string, color: string): boolean {
  const rule = getPaintRule(carId, color);
  if (rule.price === 0) return true;
  return state.unlockedPaints.includes(paintKey(carId, color));
}

export function getUpgrades(state: ProgressionState, carId: string): CarUpgrades {
  return state.upgrades[carId] ?? defaultUpgrades();
}

export function getUpgradeCost(level: number): number | null {
  if (level < 0 || level >= MAX_UPGRADE_LEVEL) return null;
  return UPGRADE_COSTS[level];
}

export function getDailyFreeUpgradesLeft(state: ProgressionState): number {
  const t = todayKey();
  if (state.dailyFreeUpgradeDate !== t) return DAILY_FREE_UPGRADE_LIMIT;
  return Math.max(0, DAILY_FREE_UPGRADE_LIMIT - state.dailyFreeUpgradeCount);
}

/** 计算当前座驾综合战力值（供车库与卡点对比） */
export function calcCarPower(carId: string, upgrades: CarUpgrades, paintColor?: string): number {
  const tierBase = carId === 'zephyr' ? 190 : carId === 'valken' ? 145 : 100;
  const lvSum = upgrades.engine + upgrades.nitroPower + upgrades.nitroDur + upgrades.grip;
  const skin = paintColor ? getPaintRule(carId, paintColor) : null;
  const skinPower = skin ? Math.round(skin.nitroBonus * 250) : 0;
  return tierBase + lvSum * 8 + skinPower;
}

/** 把局外部件等级与涂装增益注入玩家 CarSpec（不污染原始 CAR_SPECS，也不影响 AI） */
export function buildUpgradedSpec(base: CarSpec, upgrades: CarUpgrades, paintColor?: string): CarSpec {
  const skin = paintColor ? getPaintRule(base.id, paintColor) : null;
  const torqueMul = 1 + upgrades.engine * 0.045;
  const gripMul = 1 + upgrades.grip * 0.03;
  const nitroBoostAdd = upgrades.nitroPower * 0.05 + (skin?.nitroBonus ?? 0);
  const nitroDurAdd = upgrades.nitroDur * 0.35;

  const torqueCurve: [number, number][] = base.torqueCurve.map(([rpm, nm]) => [rpm, Math.round(nm * torqueMul)]);
  return {
    ...base,
    powerHp: Math.round(base.powerHp * torqueMul),
    torqueCurve,
    muLong: Number((base.muLong * gripMul).toFixed(3)),
    muLat: Number((base.muLat * gripMul).toFixed(3)),
    nitroBoost: Number((base.nitroBoost + nitroBoostAdd).toFixed(3)),
    nitroDuration: Number((base.nitroDuration + nitroDurAdd).toFixed(2)),
    stats: {
      speed: Math.min(10, Number((base.stats.speed + upgrades.engine * 0.28).toFixed(1))),
      accel: Math.min(10, Number((base.stats.accel + upgrades.engine * 0.22 + upgrades.nitroPower * 0.18).toFixed(1))),
      handling: Math.min(10, Number((base.stats.handling + upgrades.grip * 0.22).toFixed(1))),
      braking: Math.min(10, Number((base.stats.braking + upgrades.grip * 0.14).toFixed(1))),
    },
  };
}

export function buyUpgradeWithCoins(state: ProgressionState, carId: string, key: UpgradeKey): { ok: boolean; cost?: number; reason?: string } {
  if (!isCarUnlocked(state, carId)) return { ok: false, reason: '请先解锁该车型' };
  const u = (state.upgrades[carId] = { ...getUpgrades(state, carId) });
  const cost = getUpgradeCost(u[key]);
  if (cost === null) return { ok: false, reason: '已升至满级' };
  if (state.coins < cost) return { ok: false, cost, reason: `金币不足（还差 ${cost - state.coins}）` };
  state.coins -= cost;
  u[key] += 1;
  saveProgression(state);
  return { ok: true, cost };
}

/** 激励视频/助力免费升级 1 级（受每日次数限制） */
export function applyFreeUpgrade(state: ProgressionState, carId: string, key: UpgradeKey): { ok: boolean; reason?: string } {
  if (!isCarUnlocked(state, carId)) return { ok: false, reason: '请先解锁该车型' };
  const t = todayKey();
  if (state.dailyFreeUpgradeDate !== t) {
    state.dailyFreeUpgradeDate = t;
    state.dailyFreeUpgradeCount = 0;
  }
  if (state.dailyFreeUpgradeCount >= DAILY_FREE_UPGRADE_LIMIT) {
    return { ok: false, reason: '今日免费升级次数已用完' };
  }
  const u = (state.upgrades[carId] = { ...getUpgrades(state, carId) });
  if (u[key] >= MAX_UPGRADE_LEVEL) return { ok: false, reason: '已升至满级' };
  u[key] += 1;
  state.dailyFreeUpgradeCount += 1;
  saveProgression(state);
  return { ok: true };
}

export function buyCarWithCoins(state: ProgressionState, carId: string): { ok: boolean; reason?: string } {
  const rule = CAR_CATALOG[carId];
  if (!rule) return { ok: false, reason: '未知车型' };
  if (isCarUnlocked(state, carId)) return { ok: true };
  if (state.coins < rule.price) return { ok: false, reason: `金币不足（还差 ${rule.price - state.coins}）` };
  state.coins -= rule.price;
  state.unlockedCars.push(carId);
  saveProgression(state);
  return { ok: true };
}

/** 记录一次试驾，达到目标次数时自动永久解锁该车型 */
export function recordCarTrial(state: ProgressionState, carId: string): { trials: number; target: number; unlockedNow: boolean } {
  const rule = CAR_CATALOG[carId];
  if (!rule || rule.trialsToUnlock <= 0) return { trials: 0, target: 0, unlockedNow: false };
  const next = (state.carTrials[carId] ?? 0) + 1;
  state.carTrials[carId] = next;
  let unlockedNow = false;
  if (!isCarUnlocked(state, carId) && next >= rule.trialsToUnlock) {
    state.unlockedCars.push(carId);
    unlockedNow = true;
  }
  saveProgression(state);
  return { trials: next, target: rule.trialsToUnlock, unlockedNow };
}

export function buyPaintWithCoins(state: ProgressionState, carId: string, color: string): { ok: boolean; reason?: string } {
  const rule = getPaintRule(carId, color);
  if (isPaintUnlocked(state, carId, color)) return { ok: true };
  if (state.coins < rule.price) return { ok: false, reason: `金币不足（还差 ${rule.price - state.coins}）` };
  state.coins -= rule.price;
  state.unlockedPaints.push(paintKey(carId, color));
  saveProgression(state);
  return { ok: true };
}

export function unlockPaintByReward(state: ProgressionState, carId: string, color: string): void {
  const key = paintKey(carId, color);
  if (!state.unlockedPaints.includes(key)) {
    state.unlockedPaints.push(key);
    saveProgression(state);
  }
}

export function getStage(stageId: number): CareerStage {
  return CAREER_STAGES.find((s) => s.id === stageId) ?? CAREER_STAGES[0];
}

/** 计算并入账单局金币奖励（含段位首通、新纪录与皮肤金币加成） */
export function settleRaceReward(
  state: ProgressionState,
  params: {
    position: number;
    solo: boolean;
    stageId?: number;
    isNewPb: boolean;
    carId: string;
    paintColor: string;
  },
): RaceRewardBreakdown {
  const rankCoins = params.solo
    ? 40
    : params.position === 1
      ? 200
      : params.position === 2
        ? 120
        : params.position === 3
          ? 80
          : 50;

  let firstClearBonus = 0;
  let stageClearedNow = false;
  if (params.stageId && !params.solo && params.position === 1) {
    const stage = getStage(params.stageId);
    if (!state.clearedStages.includes(stage.id)) {
      state.clearedStages.push(stage.id);
      firstClearBonus = stage.firstClearBonus;
      stageClearedNow = true;
    }
    if (stage.id >= state.currentStage && state.currentStage < CAREER_STAGES.length) {
      state.currentStage = stage.id + 1;
    }
  }

  const pbBonus = params.isNewPb ? 50 : 0;
  const skin = getPaintRule(params.carId, params.paintColor);
  const subTotal = rankCoins + firstClearBonus + pbBonus;
  const skinBonusCoins = Math.round((subTotal * skin.coinBonusPct) / 100);
  const total = subTotal + skinBonusCoins;

  state.coins += total;
  state.totalRaces += 1;
  saveProgression(state);

  return {
    rankCoins,
    firstClearBonus,
    pbBonus,
    skinBonusCoins,
    skinBonusPct: skin.coinBonusPct,
    total,
    stageClearedNow,
  };
}

/** 结算页 3 倍领取补发差额（额外 +2x 基础总金币） */
export function grantTripleRewardExtra(state: ProgressionState, baseTotal: number): number {
  const extra = Math.max(0, Math.floor(baseTotal * 2));
  state.coins += extra;
  saveProgression(state);
  return extra;
}

/** 获取推荐试驾的未解锁高阶车（优先 S 级 ZEPHYR，其次 A 级 VALKEN） */
export function getRecommendedTrialCar(state: ProgressionState): CarUnlockRule | null {
  for (const id of ['zephyr', 'valken']) {
    if (!isCarUnlocked(state, id)) return CAR_CATALOG[id];
  }
  return null;
}
