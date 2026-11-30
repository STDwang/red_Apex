// UI controller: loading splash, title, menus over the live showroom, race HUD, pause, results,
// touch controls. Owns input-action routing (the only consumer of game.input.takeActions()).
import { audio } from '../audio';
import type { Game, GameMode, RaceOptions } from '../core/game';
import { resolveQuality, saveSettings, settings } from '../core/settings';
import type { QualityName } from '../render/engine';
import { WEATHER, WEATHER_IDS, WeatherId } from '../render/sky';
import { CAR_IDS, CAR_SPECS } from '../sim/car_specs';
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
  type ProgressionState,
  recordCarTrial,
  settleRaceReward,
  unlockPaintByReward,
  UPGRADE_META,
  type UpgradeKey,
} from '../sim/progression';
import type { RaceEvent } from '../sim/race';
import { TRACKS } from '../sim/tracks';
import { clamp, fmtTime, h, isTouchDevice, setText, toggle } from './dom';
import { Hud } from './hud';
import { bigItem, ctaItem, ghostItem, Item, NavAction, optionRow, Page, sliderRow } from './menu';
import { TouchControls } from './touch';
import {
  canShowLeaderboard,
  queryLeaderboard,
  type RankPeriod,
  scoreToLapTime,
  shareRaceNote,
  shareToFriend,
  submitLapScore,
} from '../xhs/minitool';
import { renderRacePoster } from '../xhs/poster';

export interface UIOptions {
  /** false = render no UI at all (clean screenshots) */
  hud: boolean;
  /** go straight to the main menu instead of the title */
  skipTitle: boolean;
  fps: boolean;
  autopilot: boolean;
  /** force on-screen touch controls (xhs host does not report pointer:coarse) */
  forceTouch?: boolean;
  /** enable Xiaohongshu mini-tool social & leaderboard entries */
  xhsMode?: boolean;
}

type Ctx = 'menu' | 'sheet';
type State = 'boot' | 'title' | 'menu' | 'race';

const TIPS = [
  'Shift + 方向键 起漂；松开 Shift 后反打方向"拉车头"，车身回正漂移才结束',
  '漂移集气：集满一格得到一瓶氮气，最多存两瓶，按 Ctrl 喷射',
  '车头回正的瞬间松开再按 ↑，喷出一脚"小喷"',
  '小喷之后立刻再点一下漂移并补 ↑，就是"双喷"',
  '氮气喷射时接小喷可以叠加提速（CWW）',
  '绿灯亮起的瞬间点一下 Shift，触发"超级起步"',
  'R 复位到赛道 · C 切换视角 · B 回头看',
];

const EXTRA_PAINTS = ['#1f6feb', '#0f8a5f', '#6d28d9', '#c0c4cc', '#e84a8a', '#ff6a13', '#7fd4ff'];
const QUALITY_ORDER: (QualityName | 'auto')[] = ['auto', 'low', 'medium', 'high', 'ultra'];
const QUALITY_LABEL: Record<string, string> = { auto: '自动', low: '流畅', medium: '均衡', high: '高画质', ultra: '极致' };
const DIFF_LABEL: [string, string][] = [
  ['简单', 'EASY'],
  ['普通', 'NORMAL'],
  ['困难', 'HARD'],
];
const WX_STRIP: Record<WeatherId, string> = {
  sunset: 'linear-gradient(90deg,#ff7a2a,#ffb35c,#7a5ad8)',
  day: 'linear-gradient(90deg,#3fa9ff,#bfe6ff)',
  storm: 'linear-gradient(90deg,#5d6876,#aeb7c2)',
  night: 'linear-gradient(90deg,#0d1a3a,#4b6cd8)',
};

function logoHtml(): string {
  return (
    '<div class="cn">极速之巅</div>' +
    '<div class="en"><span>APEX</span><span class="accent-text">VELOCITY</span></div>' +
    '<div class="tag"><i></i><span class="micro">CRIMSON BAY CIRCUIT · 赤霞湾国际赛道</span></div>'
  );
}

function ordinal(n: number): string {
  return n === 1 ? 'ST' : n === 2 ? 'ND' : n === 3 ? 'RD' : 'TH';
}

export class UI {
  private readonly game: Game;
  private readonly root: HTMLElement;
  private readonly opts: UIOptions;
  private readonly isTouch: boolean;

  private loadingEl: HTMLElement;
  private loadFill: HTMLElement;
  private loadLabel: HTMLElement;
  private loadPct: HTMLElement;
  private loadTip: HTMLElement;
  private loadTarget = 0.02;
  private loadShown = 0;
  private loadingActive = true;

  private menuEl: HTMLElement;
  private pageHost: HTMLElement;
  private hintsEl: HTMLElement;
  private cardEl: HTMLElement;
  private titleEl: HTMLElement;
  private sheetEl: HTMLElement;

  private readonly hud: Hud;
  private readonly touch: TouchControls;
  private stack: { page: Page; ctx: Ctx }[] = [];
  private state: State = 'boot';
  private seenTitle = false;
  private extra: NavAction[] = [];
  private anyKey = false;

  private resultsTimer = -1;
  private resultsRefresh: (() => void) | null = null;
  private resultsT = 0;
  private pbBefore = 0;
  private qualityAtOpen: QualityName | 'auto' = settings.quality;
  private xhsRankEnabled = true;
  private prog: ProgressionState = loadProgression();
  private activeStageId: number | undefined = undefined;
  private lastLostRace = false;

  // showroom camera
  private drag: { x: number; y: number; id: number } | null = null;
  private idleT = 0;
  private distTarget = 6.6;
  private userZoom = false;
  private viewOx = 0;
  private viewTarget = 0;
  private viewKey = '';
  private stickT = 0;

  constructor(game: Game, root: HTMLElement, opts: UIOptions) {
    this.game = game;
    this.root = root;
    this.opts = opts;
    this.isTouch = opts.forceTouch === true || isTouchDevice();
    if (!opts.hud) root.classList.add('ui-off');
    if (this.isTouch) root.classList.add('is-touch');
    if (opts.xhsMode) {
      void canShowLeaderboard().then((ok) => {
        this.xhsRankEnabled = ok;
      });
    }

    // ---- layers (back to front)
    this.hud = new Hud(game, root, opts.fps);

    this.menuEl = h('div', 'menu');
    this.pageHost = h('div', 'host');
    this.hintsEl = h('div', 'hints');
    this.cardEl = h('div', 'card hidden');
    const brand = h('div', 'brand', '<div class="cn">极速之巅</div><div class="en">APEX <span class="accent-text">VELOCITY</span></div><div class="rule"></div>');
    this.menuEl.append(h('div', 'menu-scrim'), brand, this.pageHost, this.cardEl, this.hintsEl);

    this.titleEl = h('div', 'title hidden');
    this.titleEl.append(
      h('div', 'scrim'),
      h('div', 'logo', logoHtml()),
      h('div', 'press', `<i></i>${this.isTouch ? '点击屏幕开始 · TAP TO START' : '按任意键开始 · PRESS ANY KEY'}`),
      h('div', 'venue', `<span class="micro">NOW AT · ${TRACKS[settings.track].name}</span><b>${TRACKS[settings.track].nameCn}</b><span class="micro">${TRACKS[settings.track].blurb}</span>`),
    );
    this.titleEl.addEventListener('click', () => {
      if (this.state === 'title') this.anyKey = true;
    });

    this.sheetEl = h('div', 'sheet hidden');
    this.touch = new TouchControls(
      game,
      root,
      () => this.openPause(),
      () => this.game.resetPlayer(),
      () => this.game.nextCamera(),
    );

    this.loadingEl = h('div', 'loading');
    this.loadFill = h('i');
    const bar = h('div', 'bar');
    bar.append(this.loadFill);
    this.loadLabel = h('b', '', '正在启动引擎');
    const status = h('div', 'status');
    status.append(this.loadLabel, h('span', 'micro', 'LOADING'));
    this.loadPct = h('div', 'pct num', '0%');
    this.loadTip = h('div', 'tip', `提示 · ${TIPS[Math.floor(Math.random() * TIPS.length)]}`);
    this.loadingEl.append(h('div', 'logo', logoHtml()), status, this.loadPct, bar, this.loadTip);

    const rotate = h(
      'div',
      'rotate',
      '<div><svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="7" y="2.5" width="10" height="19" rx="2"/><path d="M11 18.5h2"/></svg><b>请横屏游玩</b><span class="micro">ROTATE YOUR DEVICE</span></div>',
    );
    root.append(this.menuEl, this.titleEl, this.sheetEl, this.loadingEl, rotate);
    document.getElementById('boot')?.remove();

    // ---- wiring
    game.onLoading((s) => {
      if (s.active) {
        if (!this.loadingActive) {
          this.loadShown = 0;
          this.loadTip.textContent = `提示 · ${TIPS[Math.floor(Math.random() * TIPS.length)]}`;
          this.loadingEl.classList.add('mini');
        }
        this.loadingActive = true;
        this.loadTarget = Math.max(0.03, s.progress);
        setText(this.loadLabel, s.label || '加载中');
        this.loadingEl.classList.remove('out');
      } else {
        this.loadTarget = 1;
        this.loadingActive = false;
        this.loadingEl.classList.add('out');
      }
    });
    game.onMode((m) => this.onMode(m));
    game.onRaceEvent((e) => this.onRaceEvent(e));
    game.onFrame((dt) => this.frame(dt));

    window.addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLInputElement) return;
      if (this.state === 'title') {
        if (!e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey) this.anyKey = true;
        return;
      }
      if (!this.top()) return;
      // extra menu keys: WASD + Space, plus key-repeat for adjust rows
      const map: Record<string, NavAction> = { KeyW: 'up', KeyS: 'down', KeyA: 'left', KeyD: 'right', Space: 'confirm' };
      const rep: Record<string, NavAction> = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };
      const a = map[e.code];
      if (a && (!e.repeat || a === 'left' || a === 'right')) this.extra.push(a);
      else if (e.repeat && rep[e.code]) this.extra.push(rep[e.code]);
    });
    document.addEventListener('visibilitychange', () => {
      const r = this.game.race;
      if (document.hidden && this.game.mode === 'race' && r && r.state === 'racing' && !this.top()) this.openPause();
    });
    this.bindOrbit();
  }

  // ------------------------------------------------------------------ page stack
  private top(): Page | null {
    return this.stack.length ? this.stack[this.stack.length - 1].page : null;
  }

  private show(): void {
    const t = this.stack[this.stack.length - 1];
    const menuOpen = !!t && t.ctx === 'menu';
    const sheetOpen = !!t && t.ctx === 'sheet';
    toggle(this.menuEl, 'open', menuOpen);
    toggle(this.sheetEl, 'hidden', !sheetOpen);
    if (menuOpen) this.pageHost.replaceChildren(t.page.el);
    else this.pageHost.replaceChildren();
    if (sheetOpen) this.sheetEl.replaceChildren(t.page.el);
    else this.sheetEl.replaceChildren();
    const pad = this.game.input.lastDevice === 'gamepad';
    const padKey: Record<string, string> = { Enter: 'A', Esc: 'B', '↑': '▲', '↓': '▼', '←': '◀', '→': '▶' };
    this.hintsEl.innerHTML =
      t && menuOpen
        ? t.page.hints.map(([keys, label]) => `<span>${keys.map((k) => `<kbd>${pad ? (padKey[k] ?? k) : k}</kbd>`).join('')}${label}</span>`).join('')
        : '';
    if (!t || t.page !== this.mainPage) this.cardEl.classList.add('hidden');
  }

  private push(page: Page, ctx: Ctx): void {
    this.stack.push({ page, ctx });
    // restart entry animations
    page.el.style.animation = 'none';
    void page.el.offsetWidth;
    page.el.style.animation = '';
    this.show();
    page.onOpen?.();
    page.refresh();
  }

  private pop(): void {
    const t = this.stack.pop();
    t?.page.onClose?.();
    this.show();
    const n = this.top();
    if (n) {
      n.onOpen?.();
      n.refresh();
    }
  }

  private closeAll(): void {
    while (this.stack.length) this.stack.pop()?.page.onClose?.();
    this.show();
  }

  // ------------------------------------------------------------------ flow
  private onMode(m: GameMode): void {
    if (m === 'menu') {
      this.hud.setVisible(false);
      this.touch.setActive(false);
      this.closeAll();
      this.resultsTimer = -1;
      this.resultsRefresh = null;
      if (!this.seenTitle && !this.opts.skipTitle) this.showTitle();
      else this.openMain();
    } else if (m === 'race') {
      this.state = 'race';
      this.closeAll();
      this.titleEl.classList.add('hidden');
      this.resultsTimer = -1;
      this.resultsRefresh = null;
      const key = `${settings.track}|${this.game.options?.car ?? settings.car}`;
      this.pbBefore = settings.bestLaps[key] ?? 0;
      this.hud.reset();
      this.hud.setVisible(true);
      this.touch.setActive(this.isTouch);
      this.clearViewOffset();
    }
  }

  private showTitle(): void {
    this.state = 'title';
    this.seenTitle = true;
    this.anyKey = false;
    this.titleEl.classList.remove('hidden');
    this.viewTarget = 0.07;
    this.distTarget = 7.0;
    this.userZoom = false;
  }

  private openMain(): void {
    this.state = 'menu';
    this.seenTitle = true;
    this.titleEl.classList.add('hidden');
    this.closeAll();
    this.push(this.mainPage, 'menu');
  }

  /** Start a race from the current settings (optionally overridden). */
  async startRace(over: Partial<RaceOptions> = {}, allowTrialCar = false): Promise<void> {
    // 校验车型与涂装是否已解锁（非试驾模式时回退到已解锁座驾/原厂漆）
    let carId = over.car ?? settings.car;
    if (!allowTrialCar && !isCarUnlocked(this.prog, carId)) {
      carId = this.prog.unlockedCars[0] ?? 'aurion';
      settings.car = carId;
    }
    let paint = over.paint ?? settings.paint;
    if (!allowTrialCar && !isPaintUnlocked(this.prog, carId, paint)) {
      paint = CAR_SPECS[carId]?.paints[0] ?? '#e62429';
      settings.paint = paint;
    }
    const baseSpec = this.game.specFor(carId);
    const upgrades = getUpgrades(this.prog, carId);
    const playerSpec = buildUpgradedSpec(baseSpec, upgrades, paint);

    const opts: RaceOptions = {
      trackId: settings.track,
      weather: settings.weather,
      car: carId,
      paint,
      laps: settings.laps,
      aiCount: settings.aiCount,
      difficulty: settings.difficulty,
      mode: 'race',
      autopilot: this.opts.autopilot,
      playerSpec,
      ...over,
    };
    this.activeStageId = opts.stageId;
    saveSettings();
    this.closeAll();
    this.titleEl.classList.add('hidden');
    this.state = 'race';
    await this.game.startRace(opts);
  }

  /** 启动当前段位闯关（第 2 关起或上局落败时提供赛前助推入口） */
  private launchCareer(skipBoost = false): void {
    const stage = getStage(this.prog.currentStage);
    const stageOver: Partial<RaceOptions> = {
      weather: stage.weather,
      laps: stage.laps,
      aiCount: stage.aiCount,
      difficulty: stage.difficulty,
      stageId: stage.id,
      aiSkillOffset: stage.aiSkillOffset,
    };
    if (!skipBoost && (stage.id >= 2 || this.lastLostRace)) {
      this.push(this.preRaceBoostPage(stageOver), 'menu');
      return;
    }
    void this.startRace(stageOver);
  }

  private preRaceBoostPage(stageOver: Partial<RaceOptions>): Page {
    const stage = getStage(stageOver.stageId ?? this.prog.currentStage);
    const curPower = calcCarPower(settings.car, getUpgrades(this.prog, settings.car), settings.paint);
    const gapPower = stage.recommendedPower - curPower;
    const p = new Page('page', `第 ${stage.id} 关 · ${stage.nameCn}`, `${stage.rankCn} · 赛前助推`);
    const tip = h(
      'div',
      'prog-bar',
      `<span class="prog-coins">💰 ${this.prog.coins} 金币</span>` +
        `<span class="prog-power ${gapPower > 0 ? 'warn' : ''}">战力 ${curPower} / 建议 ${stage.recommendedPower}</span>`,
    );
    p.list.append(tip);

    const trialRule = getRecommendedTrialCar(this.prog);
    const actTag = this.opts.xhsMode ? '免费助力' : '看视频';
    if (trialRule) {
      const spec = CAR_SPECS[trialRule.id];
      const curTrials = this.prog.carTrials[trialRule.id] ?? 0;
      p.add(
        ctaItem(
          `${actTag}试驾 ${spec.name}（${curTrials}/${trialRule.trialsToUnlock} 次永久送）`,
          `TRIAL ${trialRule.tier} TIER · 极速飙升`,
          () => {
            void this.requestReward(`试驾 ${spec.nameCn}`, `本局免费驾驶 ${trialRule.tierLabel}，累计 ${trialRule.trialsToUnlock} 次永久解锁`).then((ok) => {
              if (!ok) return;
              const res = recordCarTrial(this.prog, trialRule.id);
              if (res.unlockedNow) this.showToast(`恭喜！${spec.nameCn} 已永久解锁`);
              void this.startRace(
                { ...stageOver, car: trialRule.id, paint: spec.paints[0], startFullNitro: true },
                true,
              );
            });
          },
        ),
      );
    }

    p.add(
      bigItem(1, `${actTag} · 满氮气起步`, 'START WITH 2x NITRO', () => {
        void this.requestReward('满氮气起步', '开局直接获得 2 瓶满格氮气，起跑即领先').then((ok) => {
          if (!ok) return;
          void this.startRace({ ...stageOver, startFullNitro: true });
        });
      }),
    );
    p.add(bigItem(2, '直接开赛', 'START NOW', () => void this.startRace(stageOver)));
    p.add(ghostItem('去车库升级战力', () => {
      this.pop();
      this.push(this.garagePage(), 'menu');
    }));
    p.onBack = () => this.pop();
    return p;
  }

  private onRaceEvent(e: RaceEvent): void {
    this.hud.onEvent(e);
    const race = this.game.race;
    if (e.type === 'finish' && race && e.car === race.playerIdx) this.resultsTimer = 2.6;
  }

  // ------------------------------------------------------------------ pages
  private _main: Page | null = null;
  private get mainPage(): Page {
    if (this._main) return this._main;
    const p = new Page('page');
    p.add(bigItem(1, '段位闯关', 'CAREER STAGE', () => this.launchCareer(false)));
    p.add(bigItem(2, '车库与升级', 'GARAGE & UPGRADE', () => this.push(this.garagePage(), 'menu')));
    p.add(bigItem(3, '赛事设置', 'EVENT SETUP', () => this.push(this.eventPage(), 'menu')));
    p.add(bigItem(4, '设置', 'SETTINGS', () => this.push(this.settingsPage('menu'), 'menu')));
    p.add(bigItem(5, '操作说明', 'CONTROLS', () => this.push(this.controlsPage(), 'menu')));
    if (this.opts.xhsMode) {
      let idx = 6;
      if (this.xhsRankEnabled) {
        p.add(bigItem(idx++, '排行榜', 'LEADERBOARD', () => this.openLeaderboard('menu')));
      }
      p.add(bigItem(idx++, '转发朋友', 'SHARE GAME', () => void this.triggerShareFriend('menu')));
      p.add(bigItem(idx++, '关注作者', 'FOLLOW AUTHOR', () => this.openFollowGuide('menu')));
    }
    p.onBack = () => {
      this.closeAll();
      this.showTitle();
    };
    p.onOpen = () => {
      this.viewTarget = 0.14;
      this.distTarget = 7.3;
      this.userZoom = false;
      this.refreshCard();
      this.cardEl.classList.remove('hidden');
    };
    this._main = p;
    return p;
  }

  private refreshCard(): void {
    const baseSpec = CAR_SPECS[settings.car] ?? CAR_SPECS.aurion;
    const upg = getUpgrades(this.prog, settings.car);
    const spec = buildUpgradedSpec(baseSpec, upg, settings.paint);
    const stage = getStage(this.prog.currentStage);
    const power = calcCarPower(settings.car, upg, settings.paint);
    const best = settings.bestLaps[`${settings.track}|${settings.car}`];
    const powerWarn = power < stage.recommendedPower ? ' style="color:#ff7a59"' : '';
    this.cardEl.innerHTML =
      `<span class="micro">CAREER & GARAGE · 金币 ${this.prog.coins}</span>` +
      `<div class="name">${spec.name}</div><div class="cn">${spec.nameCn} · 战力 <b${powerWarn}>${power}</b>（本关建议 ${stage.recommendedPower}）</div>` +
      `<div class="grid">` +
      `<div><span class="micro">STAGE 段位关</span><b>第${stage.id}关 · ${stage.rankCn}</b></div>` +
      `<div><span class="micro">COINS 金币</span><b class="num" style="color:#ffd166">${this.prog.coins}</b></div>` +
      `<div><span class="micro">WEATHER 天气</span><b>${WEATHER[stage.weather].nameCn}</b></div>` +
      `<div><span class="micro">LAPS 圈数</span><b class="num">${stage.laps}</b></div>` +
      `<div><span class="micro">BEST LAP 最快圈</span><b class="num">${best ? fmtTime(best) : '-:--.---'}</b></div>` +
      `<div><span class="micro">WINS 胜场</span><b class="num">${settings.wins}/${settings.races}</b></div>` +
      `</div>`;
  }

  private garagePage(): Page {
    const p = new Page('page', '车库与升级', 'GARAGE · 车型、涂装皮肤与部件强化');
    p.list.classList.add('scroll');
    p.hints = [
      [['←', '→'], '切换'],
      [['↑', '↓'], '选择'],
      [['Esc'], '返回'],
    ];
    let previewCar = settings.car;
    let previewPaint = settings.paint;
    const actTag = this.opts.xhsMode ? '免费助力' : '看视频';

    const progBar = h('div', 'prog-bar');
    const carsEl = h('div', 'cars');
    const tabs: HTMLElement[] = [];
    const unlockBar = h('div', 'car-unlock-bar hidden');
    const spec = h('div', 'spec');
    const upgWrap = h('div', 'upg-list');
    const paintItemEl = h('div', 'item paintRow');
    const swWrap = h('div', 'paints');
    const skinMeta = h('div', 'skin-meta');
    const paintCol = h('div', '');
    paintCol.style.flex = '1';
    paintCol.append(swWrap, skinMeta);
    paintItemEl.append(h('div', 'lab', '<span class="c">皮肤</span><span class="micro">SKIN</span>'), paintCol);
    let paints: string[] = [];

    const renderHeader = () => {
      const stage = getStage(this.prog.currentStage);
      const power = calcCarPower(previewCar, getUpgrades(this.prog, previewCar), previewPaint);
      const warn = power < stage.recommendedPower ? ' warn' : '';
      progBar.innerHTML =
        `<span class="prog-coins">💰 ${this.prog.coins} 金币</span>` +
        `<span class="prog-power${warn}">战力 ${power} / 第${stage.id}关建议 ${stage.recommendedPower}</span>`;
    };

    const renderTabs = () => {
      CAR_IDS.forEach((id, i) => {
        const t = tabs[i];
        const unlocked = isCarUnlocked(this.prog, id);
        const rule = CAR_CATALOG[id];
        const trials = this.prog.carTrials[id] ?? 0;
        const s = CAR_SPECS[id];
        toggle(t, 'sel', id === previewCar);
        toggle(t, 'locked', !unlocked);
        t.innerHTML =
          `<div class="n">${s.name}</div>` +
          `<div class="c">${s.nameCn}</div>` +
          (unlocked ? '' : `<div class="lockTag">🔒 ${rule.price}币 · 试驾${trials}/${rule.trialsToUnlock}</div>`);
      });
    };

    const renderUnlockBar = () => {
      const unlocked = isCarUnlocked(this.prog, previewCar);
      toggle(unlockBar, 'hidden', unlocked);
      if (unlocked) return;
      const rule = CAR_CATALOG[previewCar];
      const s = CAR_SPECS[previewCar];
      const trials = this.prog.carTrials[previewCar] ?? 0;
      unlockBar.replaceChildren();
      const txt = h('div', '', `<b>${rule.tierLabel}</b><div class="prog-sub">金币解锁 ${rule.price} · 或试驾 ${trials}/${rule.trialsToUnlock} 次永久送</div>`);
      const btns = h('div', '');
      btns.style.display = 'flex';
      btns.style.gap = '0.45em';

      const buyBtn = h('button', 'mini-btn', `💰 ${rule.price} 解锁`);
      buyBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const res = buyCarWithCoins(this.prog, previewCar);
        if (!res.ok) {
          this.showToast(res.reason || '金币不足');
          return;
        }
        settings.car = previewCar;
        settings.paint = s.paints[0];
        previewPaint = settings.paint;
        saveSettings();
        audio.play('ui_select');
        this.showToast(`已解锁 ${s.nameCn}！`);
        renderAll();
      });

      const trialBtn = h('button', 'mini-btn ad', `${actTag}试驾 1 局`);
      trialBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        void this.requestReward(`试驾 ${s.nameCn}`, `本局免费驾驶，累计 ${rule.trialsToUnlock} 次永久解锁`).then((ok) => {
          if (!ok) return;
          const tr = recordCarTrial(this.prog, previewCar);
          if (tr.unlockedNow) {
            settings.car = previewCar;
            settings.paint = s.paints[0];
            saveSettings();
            this.showToast(`试驾满 ${tr.target} 次，${s.nameCn} 已永久解锁！`);
          }
          const stage = getStage(this.prog.currentStage);
          void this.startRace(
            {
              weather: stage.weather,
              laps: stage.laps,
              aiCount: stage.aiCount,
              difficulty: stage.difficulty,
              stageId: stage.id,
              aiSkillOffset: stage.aiSkillOffset,
              car: previewCar,
              paint: s.paints[0],
              startFullNitro: true,
            },
            true,
          );
        });
      });

      btns.append(buyBtn, trialBtn);
      unlockBar.append(txt, btns);
    };

    const renderSpec = () => {
      const base = CAR_SPECS[previewCar];
      const s = buildUpgradedSpec(base, getUpgrades(this.prog, previewCar), previewPaint);
      const st = s.stats;
      const row = (k: string, v: number) => `<div class="stat"><span class="k">${k}</span><span class="track"><i style="transform:scaleX(${(v / 10).toFixed(3)})"></i></span><span class="v">${v.toFixed(1)}</span></div>`;
      spec.innerHTML =
        `<div class="tag">${s.tagline}</div>` +
        `<div class="eng"><span>${s.engineLabel}</span><span><span class="num">${s.powerHp}</span> HP</span><span>${s.drive}</span><span><span class="num">${s.mass}</span> KG</span></div>` +
        `<div class="stats">${row('极速', st.speed)}${row('加速', st.accel)}${row('操控', st.handling)}${row('制动', st.braking)}</div>`;
    };

    const renderUpgrades = () => {
      upgWrap.replaceChildren();
      const unlocked = isCarUnlocked(this.prog, previewCar);
      const upg = getUpgrades(this.prog, previewCar);
      const freeLeft = getDailyFreeUpgradesLeft(this.prog);
      (Object.keys(UPGRADE_META) as UpgradeKey[]).forEach((key) => {
        const meta = UPGRADE_META[key];
        const lv = upg[key];
        const cost = getUpgradeCost(lv);
        const pips = Array.from({ length: MAX_UPGRADE_LEVEL }, (_, idx) => `<i class="${idx < lv ? 'on' : ''}"></i>`).join('');
        const row = h('div', 'upg-row');
        const info = h('div', 'upg-info', `<b>${meta.nameCn} Lv.${lv}/${MAX_UPGRADE_LEVEL}<span class="upg-pips">${pips}</span></b><small>${meta.desc}</small>`);
        const right = h('div', '');
        right.style.display = 'flex';
        right.style.gap = '0.35em';

        if (!unlocked) {
          const lockBtn = h('button', 'mini-btn', '需先解锁车辆');
          lockBtn.disabled = true;
          right.append(lockBtn);
        } else if (cost === null) {
          const maxBtn = h('button', 'mini-btn', '已满级');
          maxBtn.disabled = true;
          right.append(maxBtn);
        } else {
          const canBuy = this.prog.coins >= cost;
          const btn = h('button', 'mini-btn', `💰 ${cost}`);
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const res = buyUpgradeWithCoins(this.prog, previewCar, key);
            if (!res.ok) {
              this.showToast(res.reason || '金币不足');
              return;
            }
            audio.play('ui_select');
            this.showToast(`${meta.nameCn} 升至 Lv.${lv + 1}！`);
            renderAll();
          });
          right.append(btn);
          if (!canBuy && freeLeft > 0) {
            const adBtn = h('button', 'mini-btn ad', `${actTag}直升(${freeLeft})`);
            adBtn.addEventListener('click', (e) => {
              e.stopPropagation();
              void this.requestReward(`免费升级 ${meta.nameCn}`, `立省 ${cost} 金币，直接升至 Lv.${lv + 1}`).then((ok) => {
                if (!ok) return;
                const res = applyFreeUpgrade(this.prog, previewCar, key);
                if (res.ok) {
                  audio.play('ui_select');
                  this.showToast(`${meta.nameCn} 免费升至 Lv.${lv + 1}！`);
                  renderAll();
                } else {
                  this.showToast(res.reason || '升级失败');
                }
              });
            });
            right.append(adBtn);
          }
        }
        row.append(info, right);
        upgWrap.append(row);
      });
    };

    const renderSkinMeta = () => {
      const rule = getPaintRule(previewCar, previewPaint);
      const unlocked = isPaintUnlocked(this.prog, previewCar, previewPaint);
      skinMeta.replaceChildren();
      const desc = h('span', '', `${rule.nameCn} · ${rule.bonusLabel}`);
      skinMeta.append(desc);
      if (!unlocked) {
        const btns = h('div', '');
        btns.style.display = 'flex';
        btns.style.gap = '0.35em';
        const buyBtn = h('button', 'mini-btn', `💰 ${rule.price} 购买`);
        buyBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          const res = buyPaintWithCoins(this.prog, previewCar, previewPaint);
          if (!res.ok) {
            this.showToast(res.reason || '金币不足');
            return;
          }
          if (isCarUnlocked(this.prog, previewCar)) {
            settings.car = previewCar;
            settings.paint = previewPaint;
            saveSettings();
          }
          audio.play('ui_select');
          this.showToast(`已解锁涂装「${rule.nameCn}」`);
          renderAll();
        });
        const adBtn = h('button', 'mini-btn ad', `${actTag}解锁`);
        adBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          void this.requestReward(`解锁涂装 · ${rule.nameCn}`, `获得永久加成：${rule.bonusLabel}`).then((ok) => {
            if (!ok) return;
            unlockPaintByReward(this.prog, previewCar, previewPaint);
            if (isCarUnlocked(this.prog, previewCar)) {
              settings.car = previewCar;
              settings.paint = previewPaint;
              saveSettings();
            }
            audio.play('ui_select');
            this.showToast(`已免费解锁「${rule.nameCn}」`);
            renderAll();
          });
        });
        btns.append(buyBtn, adBtn);
        skinMeta.append(btns);
      }
    };

    const renderPaints = () => {
      const skinList = getCarPaints(previewCar);
      paints = skinList.map((x) => x.color);
      if (!paints.includes(previewPaint)) previewPaint = paints[0];
      swWrap.replaceChildren();
      skinList.forEach((skin) => {
        const unlocked = isPaintUnlocked(this.prog, previewCar, skin.color);
        const sw = h('div', 'sw');
        sw.style.background = skin.color;
        toggle(sw, 'sel', skin.color === previewPaint);
        toggle(sw, 'locked', !unlocked);
        sw.title = `${skin.nameCn} (${skin.bonusLabel})`;
        sw.addEventListener('click', (e) => {
          e.stopPropagation();
          audio.play('ui_move');
          setPaint(skin.color);
        });
        swWrap.append(sw);
      });
      renderSkinMeta();
    };

    const setPaint = (c: string) => {
      previewPaint = c;
      this.game.setShowroomPaint(c);
      if (isCarUnlocked(this.prog, previewCar) && isPaintUnlocked(this.prog, previewCar, c)) {
        settings.paint = c;
      }
      renderPaints();
      renderHeader();
      renderSpec();
    };

    const setCar = (id: string) => {
      if (id === previewCar) return;
      previewCar = id;
      const defaultPaint = CAR_SPECS[id].paints[0];
      previewPaint = isCarUnlocked(this.prog, id) && settings.car === id ? settings.paint : defaultPaint;
      if (isCarUnlocked(this.prog, id)) {
        settings.car = id;
        if (!isPaintUnlocked(this.prog, id, settings.paint)) settings.paint = defaultPaint;
        previewPaint = settings.paint;
      }
      renderAll();
      void this.game.setShowroomCar(previewCar, previewPaint);
    };

    const renderAll = () => {
      renderHeader();
      renderTabs();
      renderUnlockBar();
      renderSpec();
      renderUpgrades();
      renderPaints();
    };

    CAR_IDS.forEach((id) => {
      const t = h('div', 'item carTab');
      t.addEventListener('click', (e) => {
        e.stopPropagation();
        audio.play('ui_select');
        setCar(id);
      });
      tabs.push(t);
      carsEl.append(t);
    });

    p.list.append(progBar);
    const carsItem: Item = {
      el: carsEl,
      adjust: (d) => {
        const i = CAR_IDS.indexOf(previewCar);
        setCar(CAR_IDS[(i + d + CAR_IDS.length) % CAR_IDS.length]);
      },
    };
    p.add(carsItem);
    p.list.append(unlockBar, spec, upgWrap);
    p.add({
      el: paintItemEl,
      adjust: (d) => {
        const i = Math.max(0, paints.indexOf(previewPaint));
        setPaint(paints[(i + d + paints.length) % paints.length]);
      },
    });
    p.add(ghostItem('确认并返回', () => p.onBack?.()));
    p.onBack = () => {
      // 若停留在了未解锁车辆或皮肤上，返回时恢复已解锁的装备并刷新展厅
      if (!isCarUnlocked(this.prog, previewCar)) {
        void this.game.setShowroomCar(settings.car, settings.paint);
      } else if (!isPaintUnlocked(this.prog, previewCar, previewPaint)) {
        this.game.setShowroomPaint(settings.paint);
      }
      saveSettings();
      this.pop();
    };
    p.onOpen = () => {
      this.viewTarget = 0.16;
      this.distTarget = 6.5;
      this.userZoom = false;
      renderAll();
    };
    renderAll();
    return p;
  }

  private eventPage(): Page {
    const p = new Page('page', '赛事设置', 'EVENT SETUP · 赤霞湾国际赛道');
    p.hints = [
      [['←', '→'], '调整'],
      [['↑', '↓'], '选择'],
      [['Enter'], '确认'],
      [['Esc'], '返回'],
    ];
    const wxEl = h('div', 'item wxRow');
    const wxGrid = h('div', 'wx');
    wxEl.append(h('div', 'lab', '<span class="c">天气与时段</span><span class="micro">CONDITIONS</span>'), wxGrid);
    const tiles: HTMLElement[] = [];
    const setWx = (id: WeatherId) => {
      if (settings.weather === id) return;
      settings.weather = id;
      tiles.forEach((t, i) => toggle(t, 'sel', WEATHER_IDS[i] === id));
      void this.game.setMenuWeather(id);
    };
    WEATHER_IDS.forEach((id) => {
      const w = WEATHER[id];
      const t = h('div', 'wxTile', `<span class="dot" style="background:${WX_STRIP[id]}"></span><b>${w.nameCn}</b><small>${w.desc}</small>`);
      toggle(t, 'sel', id === settings.weather);
      t.addEventListener('click', (e) => {
        e.stopPropagation();
        audio.play('ui_move');
        setWx(id);
      });
      tiles.push(t);
      wxGrid.append(t);
    });
    p.add({
      el: wxEl,
      adjust: (d) => {
        const i = WEATHER_IDS.indexOf(settings.weather);
        setWx(WEATHER_IDS[(i + d + WEATHER_IDS.length) % WEATHER_IDS.length]);
      },
    });
    p.add(
      optionRow('圈数', 'LAPS', () => [`${settings.laps} 圈`, `约 ${Math.round((settings.laps * 80) / 60)} 分钟`], (d) => {
        settings.laps = clamp(settings.laps + d, 1, 10);
      }),
    );
    p.add(
      optionRow('对手', 'OPPONENTS', () => [settings.aiCount === 0 ? '单人练习' : `${settings.aiCount} 台`, settings.aiCount === 0 ? 'SOLO RUN' : `GRID OF ${settings.aiCount + 1}`], (d) => {
        settings.aiCount = clamp(settings.aiCount + d, 0, 7);
      }),
    );
    p.add(
      optionRow('难度', 'DIFFICULTY', () => [DIFF_LABEL[settings.difficulty][0], DIFF_LABEL[settings.difficulty][1]], (d) => {
        settings.difficulty = clamp(settings.difficulty + d, 0, 2);
      }),
    );
    p.add(ctaItem('开始比赛', 'START RACE', () => void this.startRace()));
    p.add(ghostItem('返回', () => p.onBack?.()));
    p.onBack = () => {
      saveSettings();
      this.pop();
    };
    p.onOpen = () => {
      this.viewTarget = 0.17;
      this.distTarget = 7.2;
      this.userZoom = false;
    };
    return p;
  }

  private settingsPage(ctx: Ctx): Page {
    const inRace = ctx === 'sheet';
    const p = new Page(inRace ? 'pausePanel wide' : 'page', '设置', 'SETTINGS');
    p.list.classList.add('scroll');
    p.hints = [
      [['←', '→'], '调整'],
      [['↑', '↓'], '选择'],
      [['Esc'], '返回'],
    ];
    this.qualityAtOpen = settings.quality;
    const apply = () => this.game.applySettings();
    p.add(
      optionRow(
        '画质',
        'QUALITY',
        () => {
          const q = settings.quality;
          const sub = q === 'auto' ? `AUTO → ${resolveQuality('auto').toUpperCase()}` : q.toUpperCase();
          return [QUALITY_LABEL[q], q !== this.qualityAtOpen ? (inRace ? '返回主菜单后重新加载生效' : '返回时重新加载') : sub];
        },
        (d) => {
          const i = QUALITY_ORDER.indexOf(settings.quality);
          settings.quality = QUALITY_ORDER[(i + d + QUALITY_ORDER.length) % QUALITY_ORDER.length];
          saveSettings();
        },
      ),
    );
    p.add(
      optionRow('操控手感', 'HANDLING', () => (settings.handling === 'arcade' ? ['街机漂移', inRace ? '下一场比赛生效' : 'ARCADE DRIFT'] : ['拟真', inRace ? '下一场比赛生效' : 'SIMULATION']), () => {
        settings.handling = settings.handling === 'arcade' ? 'sim' : 'arcade';
        apply();
      }),
    );
    p.add(
      optionRow('变速箱', 'GEARBOX', () => (settings.autoGear ? ['自动', inRace ? '下一场比赛生效' : 'AUTOMATIC'] : ['手动', 'E 升档 · Q 降档']), () => {
        settings.autoGear = !settings.autoGear;
        apply();
      }),
    );
    p.add(
      optionRow('动态模糊', 'MOTION BLUR', () => (settings.motionBlur ? ['开启', 'ON'] : ['关闭', 'OFF']), () => {
        settings.motionBlur = !settings.motionBlur;
        apply();
      }),
    );
    p.add(
      optionRow('速度单位', 'UNITS', () => (settings.units === 'kmh' ? ['KM/H', '公制'] : ['MPH', '英制']), () => {
        settings.units = settings.units === 'kmh' ? 'mph' : 'kmh';
        apply();
        this.hud.reset();
      }),
    );
    const vol = (cn: string, en: string, key: 'master' | 'music' | 'sfx' | 'engine') =>
      sliderRow(cn, en, () => settings[key], (v) => {
        settings[key] = v;
        apply();
      });
    p.add(vol('主音量', 'MASTER', 'master'));
    p.add(vol('音乐', 'MUSIC', 'music'));
    p.add(vol('音效', 'EFFECTS', 'sfx'));
    p.add(vol('引擎声', 'ENGINE', 'engine'));
    p.add(ghostItem('返回', () => p.onBack?.()));
    p.onBack = () => {
      saveSettings();
      if (!inRace && settings.quality !== this.qualityAtOpen) {
        location.reload();
        return;
      }
      this.pop();
    };
    return p;
  }

  private controlsPage(): Page {
    const p = new Page('page', '操作说明', 'CONTROLS');
    p.hints = [[['Esc'], '返回']];
    const k = (...keys: string[]) => keys.map((x) => `<kbd>${x}</kbd>`).join('');
    const r = (keys: string, d: string) => `<div class="r"><div class="k">${keys}</div><div class="d">${d}</div></div>`;
    const help = h(
      'div',
      'help',
      `<h4 class="micro">KEYBOARD 键盘</h4>` +
        r(k('↑', '↓', '←', '→'), '加速 · 刹车 / 倒车 · 转向（也可用 W A S D）') +
        r(k('Shift'), '漂移（配合方向键）') +
        r(k('Ctrl'), '使用氮气（Mac 上 Ctrl + 方向键是系统快捷键，可改用 空格）') +
        r(k('R'), '复位') +
        r(k('C') + k('B'), '切换视角 · 回头看') +
        r(k('Esc') + ' / ' + k('P'), '暂停') +
        `<h4 class="micro">GAMEPAD 手柄</h4>` +
        r(k('RT') + k('LT') + k('L 摇杆'), '油门 · 刹车 · 转向') +
        r(k('A') + k('X') + k('Y') + k('START'), '漂移 · 氮气 · 视角 · 暂停') +
        `<h4 class="micro">HOW TO DRIFT 漂移要领</h4>` +
        `<p><b>漂移</b>：按住方向键再按 Shift 起漂，按住 Shift 角度越甩越大；松开 Shift 后车仍在滑行，反打方向键"拉车头"让车身回正，漂移才算结束。<br><b>小喷 / 双喷</b>：车身回正的瞬间松开再按一下 ↑ 出"小喷"；小喷后立刻再点一下 Shift + 方向并补 ↑，就是"双喷"。<br><b>氮气</b>：漂移时集气，集满得到一瓶（最多两瓶），按 Ctrl 喷射约 3 秒；喷射中接小喷可以叠加提速。<br><b>起步 / 落地</b>：绿灯亮起瞬间点一下 Shift 是"超级起步"；腾空落地的瞬间按 ↑ 是"落地喷"。</p>`,
    );
    p.list.append(help);
    p.add(ghostItem('返回', () => p.onBack?.()));
    p.onBack = () => this.pop();
    return p;
  }

  // ------------------------------------------------------------------ pause / results
  private openPause(): void {
    const race = this.game.race;
    if (this.game.mode !== 'race' || !race || this.top() || race.state === 'finished') return;
    this.game.setPaused(true);
    this.touch.setActive(false);
    const p = new Page('pausePanel', '暂停', 'PAUSED');
    const resume = () => {
      this.closeAll();
      this.game.setPaused(false);
      this.touch.setActive(this.isTouch);
    };
    p.add(bigItem(1, '继续比赛', 'RESUME', resume));
    p.add(
      bigItem(2, '重新开始', 'RESTART', () => {
        this.closeAll();
        void this.game.restartRace();
      }),
    );
    p.add(bigItem(3, '设置', 'SETTINGS', () => this.push(this.settingsPage('sheet'), 'sheet')));
    let pauseIdx = 4;
    if (this.opts.xhsMode) {
      if (this.xhsRankEnabled) {
        p.add(bigItem(pauseIdx++, '排行榜', 'LEADERBOARD', () => this.openLeaderboard('sheet')));
      }
      p.add(bigItem(pauseIdx++, '转发朋友', 'SHARE GAME', () => void this.triggerShareFriend('sheet')));
      p.add(bigItem(pauseIdx++, '关注作者', 'FOLLOW AUTHOR', () => this.openFollowGuide('sheet')));
    }
    p.add(
      bigItem(pauseIdx, '返回主菜单', 'QUIT TO MENU', () => {
        this.closeAll();
        void this.game.quitToMenu();
      }),
    );
    p.onBack = resume;
    this.push(p, 'sheet');
  }

  private openResults(): void {
    const race = this.game.race;
    if (!race || this.game.mode !== 'race') return;
    this.closeAll();
    this.hud.setVisible(false);
    this.touch.setActive(false);
    const p = new Page('results');
    p.horizontal = true;
    p.list.className = 'acts';
    const inf = race.playerInfo;
    const pos = inf.position;
    const solo = race.cars.length < 2;
    const title = solo ? '练习结束' : pos === 1 ? '冠军' : pos === 2 ? '亚军' : pos === 3 ? '季军' : '比赛结束';
    const newPb = inf.bestLap > 0 && (this.pbBefore === 0 || inf.bestLap < this.pbBefore - 1e-4);
    this.lastLostRace = !solo && pos > 1;
    const reward = settleRaceReward(this.prog, {
      position: pos,
      solo,
      stageId: this.activeStageId,
      isNewPb: newPb,
      carId: race.player.spec.id,
      paintColor: this.game.options?.paint ?? settings.paint,
    });
    const leaderInfo = race.info[race.order[0]];
    const gapBehindSec = !solo && pos > 1 && leaderInfo?.finished && inf.finished ? Math.max(0, inf.finishTime - leaderInfo.finishTime) : 0;

    if (this.opts.xhsMode && inf.bestLap > 0) {
      void submitLapScore(inf.bestLap);
    }
    const top = h('div', 'top');
    top.innerHTML =
      (solo ? '' : `<div class="place"><span class="${pos <= 3 ? 'accent-text' : ''}">${pos}</span><sup>${ordinal(pos)}</sup></div>`) +
      `<div class="hd"><div class="t">${title}${reward.stageClearedNow ? ' · 段位晋级！' : ''}</div><div class="micro">RACE COMPLETE · ${TRACKS[settings.track].name}</div></div>` +
      `<div class="pb ${newPb ? 'new' : ''}"><span class="micro">BEST LAP 最快圈</span><span class="num">${fmtTime(inf.bestLap)}</span>` +
      (newPb ? `<span class="badge">个人最佳 NEW PB</span>` : this.pbBefore ? `<span class="micro">PB ${fmtTime(this.pbBefore)}</span>` : '') +
      `</div>`;

    const parts: string[] = [`排名 +${reward.rankCoins}`];
    if (reward.firstClearBonus > 0) parts.push(`首通 +${reward.firstClearBonus}`);
    if (reward.pbBonus > 0) parts.push(`新纪录 +${reward.pbBonus}`);
    if (reward.skinBonusCoins > 0) parts.push(`皮肤+${reward.skinBonusPct}% (+${reward.skinBonusCoins})`);
    const rewardBanner = h('div', 'reward-banner');
    const rewardText = h(
      'div',
      '',
      `<b class="prog-coins">💰 本局获得 +${reward.total} 金币</b>（当前余额：${this.prog.coins}）` +
        `<div class="prog-sub">${parts.join(' · ')}</div>`,
    );
    const actTag = this.opts.xhsMode ? '免费助力' : '看广告';
    let tripled = false;
    const tripleBtn = h('button', 'triple-cta', `🎬 ${actTag} 3倍领取 (+${reward.total * 2} 金币)`);
    tripleBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (tripled) return;
      void this.requestReward('3 倍金币奖励', `额外再领 +${reward.total * 2} 金币，加速解锁新车与升级`).then((ok) => {
        if (!ok) return;
        tripled = true;
        const extra = grantTripleRewardExtra(this.prog, reward.total);
        tripleBtn.disabled = true;
        tripleBtn.textContent = `已 3 倍领取 (+${extra})`;
        rewardText.innerHTML =
          `<b class="prog-coins">💰 本局共获 +${reward.total + extra} 金币</b>（当前余额：${this.prog.coins}）` +
          `<div class="prog-sub">${parts.join(' · ')} · 已翻倍</div>`;
        audio.play('ui_select');
      });
    });
    rewardBanner.append(rewardText, tripleBtn);
    if (!solo && pos > 1) {
      const gapText =
        gapBehindSec > 0 && gapBehindSec < 10
          ? `仅落后冠军 ${gapBehindSec.toFixed(2)} 秒！升级引擎或带「满氮气起步」下把直接反超`
          : `战力不足时，去车库升级部件或试驾高阶超跑可轻松夺冠`;
      rewardBanner.append(h('div', 'gap-tip', `⚡ ${gapText}`));
    }
    const table = h('div', 'rtable');
    const render = () => {
      let html = `<div class="rrow head"><span>名次</span><span>车手</span><span>车型</span><span style="text-align:right">用时</span><span style="text-align:right">最快圈</span></div>`;
      const leaderT = race.info[race.order[0]].finishTime;
      race.order.forEach((ci, k) => {
        const x = race.info[ci];
        const spec = race.cars[ci].spec;
        let t: string;
        if (!x.finished) t = '<span class="t dnf">比赛中…</span>';
        else if (k === 0 || !leaderT) t = `<span class="t">${fmtTime(x.finishTime)}</span>`;
        else t = `<span class="t">+${(x.finishTime - leaderT).toFixed(3)}</span>`;
        html +=
          `<div class="rrow ${x.isPlayer ? 'me' : ''}" style="--i:${k}"><span class="p">${k + 1}</span>` +
          `<span class="n">${x.isPlayer ? '你 YOU' : x.name}</span><span class="c">${spec.name}</span>${t}<span class="b">${fmtTime(x.bestLap)}</span></div>`;
      });
      table.innerHTML = html;
    };
    render();
    this.resultsRefresh = () => {
      // rows keep their entry animation only on first paint
      render();
      table.querySelectorAll<HTMLElement>('.rrow').forEach((r) => (r.style.animation = 'none'));
    };
    p.el.insertBefore(top, p.list);
    p.el.insertBefore(rewardBanner, p.list);
    p.el.insertBefore(table, p.list);
    p.add(
      ctaItem(reward.stageClearedNow ? '挑战下一关' : '再来一局', reward.stageClearedNow ? 'NEXT STAGE' : 'RACE AGAIN', () => {
        this.closeAll();
        if (this.activeStageId) {
          void this.game.quitToMenu().then(() => this.launchCareer(false));
        } else {
          void this.game.restartRace();
        }
      }),
    );
    const upgradeBtn = ghostItem('车库升级', () => {
      this.closeAll();
      void this.game.quitToMenu().then(() => this.push(this.garagePage(), 'menu'));
    });
    upgradeBtn.el.classList.replace('ghost', 'ghostBtn');
    p.add(upgradeBtn);
    if (this.opts.xhsMode) {
      p.add(
        ctaItem('分享战绩', 'POST NOTE', () => {
          void this.triggerShareRaceNote({
            trackNameCn: TRACKS[settings.track].nameCn,
            trackNameEn: TRACKS[settings.track].name,
            carName: race.player.spec.name,
            carNameCn: race.player.spec.nameCn,
            paint: settings.paint,
            position: pos,
            totalCars: race.cars.length,
            bestLapText: inf.bestLap > 0 ? fmtTime(inf.bestLap) : '--:--.---',
            finishTimeText: inf.finished ? fmtTime(inf.finishTime) : '--:--.---',
            isNewPb: newPb,
          });
        }),
      );
      const addResultGhost = (label: string, fn: () => void) => {
        const it = ghostItem(label, fn);
        it.el.classList.replace('ghost', 'ghostBtn');
        p.add(it);
      };
      addResultGhost('转发朋友', () => void this.triggerShareFriend('sheet'));
      if (this.xhsRankEnabled) {
        addResultGhost('排行榜', () => this.openLeaderboard('sheet'));
      }
      addResultGhost('关注作者', () => this.openFollowGuide('sheet'));
    }
    const menuBtn = ghostItem('返回菜单', () => {
      this.closeAll();
      void this.game.quitToMenu();
    });
    menuBtn.el.classList.replace('ghost', 'ghostBtn');
    p.add(menuBtn);
    this.push(p, 'sheet');
  }

  // ------------------------------------------------------------------ showroom camera
  private bindOrbit(): void {
    const canvas = this.game.engine.canvas;
    const mc = this.game.menuCam;
    canvas.addEventListener('pointerdown', (e) => {
      if (this.game.mode !== 'menu' || this.state !== 'menu') return;
      this.drag = { x: e.clientX, y: e.clientY, id: e.pointerId };
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
      mc.auto = false;
    });
    canvas.addEventListener('pointermove', (e) => {
      const d = this.drag;
      if (!d || d.id !== e.pointerId) return;
      mc.yaw -= (e.clientX - d.x) * 0.006;
      mc.pitch = clamp(mc.pitch + (e.clientY - d.y) * 0.004, 0.03, 0.62);
      d.x = e.clientX;
      d.y = e.clientY;
    });
    const end = (e: PointerEvent) => {
      if (this.drag && this.drag.id === e.pointerId) {
        this.drag = null;
        this.idleT = 0;
      }
    };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    canvas.addEventListener(
      'wheel',
      (e) => {
        if (this.game.mode !== 'menu' || this.state !== 'menu') return;
        e.preventDefault();
        this.userZoom = true;
        mc.dist = clamp(mc.dist * Math.exp(e.deltaY * 0.0012), 4.2, 10.5);
        mc.auto = false;
        this.idleT = 0;
      },
      { passive: false },
    );
  }

  /** Shift the showroom framing sideways so the car sits beside the menu column. */
  private updateViewOffset(dt: number): void {
    const eng = this.game.engine;
    const cam = eng.camera;
    this.viewOx += (this.viewTarget - this.viewOx) * (1 - Math.exp(-dt * 4));
    const w = eng.width;
    const hgt = eng.height;
    const key = `${w}|${hgt}|${this.viewOx.toFixed(3)}`;
    if (key === this.viewKey) return;
    this.viewKey = key;
    // narrow / portrait-ish screens: keep the car centred
    const ox = w / hgt < 1.45 ? this.viewOx * 0.35 : this.viewOx;
    cam.setViewOffset(w, hgt, -w * ox, hgt * 0.045, w, hgt);
    eng.cameraChanged();
  }

  private clearViewOffset(): void {
    const eng = this.game.engine;
    if (eng.camera.view && eng.camera.view.enabled) {
      eng.camera.clearViewOffset();
      eng.cameraChanged();
    }
    this.viewKey = '';
    this.viewOx = 0;
  }

  // ------------------------------------------------------------------ per frame
  private frame(dt: number): void {
    const game = this.game;
    // ---- loading bar easing
    if (this.loadShown < this.loadTarget) {
      this.loadShown = Math.min(this.loadTarget, this.loadShown + dt * (this.loadingActive ? 0.9 : 3));
      this.loadFill.style.transform = `scaleX(${this.loadShown.toFixed(3)})`;
      setText(this.loadPct, `${Math.round(this.loadShown * 100)}%`);
    }

    // ---- input actions (single consumer)
    const acts = game.input.takeActions();
    this.pollStick(dt);
    const nav = this.extra;
    this.extra = [];
    if (!this.loadingActive) {
      if (this.state === 'title') {
        if (this.anyKey || acts.length) {
          this.anyKey = false;
          audio.play('ui_select');
          this.openMain();
        }
      } else {
        const page = this.top();
        if (page) {
          for (const a of acts) {
            if (a === 'pause') page.act('back');
            else if (a === 'up' || a === 'down' || a === 'left' || a === 'right' || a === 'confirm' || a === 'back') page.act(a);
            if (this.top() !== page) break;
          }
          if (this.top() === page) for (const a of nav) page.act(a);
        } else if (game.mode === 'race') {
          for (const a of acts) {
            if (a === 'camera') game.nextCamera();
            else if (a === 'reset') game.resetPlayer();
            else if (a === 'pause') this.openPause();
          }
        }
      }
    }

    // ---- showroom camera
    if (game.mode === 'menu') {
      const mc = game.menuCam;
      if (!this.drag && !mc.auto) {
        this.idleT += dt;
        if (this.idleT > 4) mc.auto = true;
      }
      if (!this.userZoom) mc.dist += (this.distTarget - mc.dist) * (1 - Math.exp(-dt * 2.5));
      this.updateViewOffset(dt);
    }

    // ---- results
    if (this.resultsTimer > 0) {
      this.resultsTimer -= dt;
      if (this.resultsTimer <= 0) this.openResults();
    }
    if (this.resultsRefresh && this.top()?.el.classList.contains('results')) {
      this.resultsT -= dt;
      if (this.resultsT <= 0) {
        this.resultsT = 0.6;
        this.resultsRefresh();
      }
    }

    this.hud.update(dt);
    this.touch.update();
  }

  /** Left-stick menu navigation with auto-repeat. */
  private pollStick(dt: number): void {
    if (!this.top()) return;
    this.stickT -= dt;
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const p of pads) {
      if (!p || !p.connected) continue;
      const x = p.axes[0] ?? 0;
      const y = p.axes[1] ?? 0;
      const ax = Math.abs(x) > 0.6 ? (x > 0 ? 'right' : 'left') : null;
      const ay = Math.abs(y) > 0.6 ? (y > 0 ? 'down' : 'up') : null;
      const a = (ay ?? ax) as NavAction | null;
      if (!a) {
        this.stickT = 0;
      } else if (this.stickT <= 0) {
        this.extra.push(a);
        this.stickT = 0.22;
      }
      break;
    }
  }

  // ------------------------------------------------------------------ 小红书小工具扩展入口
  private showXhsModal(ctx: Ctx, titleCn: string, titleEn: string, bodyHtml: string): void {
    const p = new Page('pausePanel xhsModal', titleCn, titleEn);
    const body = h('div', 'xhs-modal-body');
    body.innerHTML = bodyHtml;
    p.el.insertBefore(body, p.list);
    const close = () => this.pop();
    p.add(ctaItem('知道了', 'CLOSE', close));
    p.onBack = close;
    this.push(p, ctx);
  }

  private openFollowGuide(ctx: Ctx): void {
    this.showXhsModal(
      ctx,
      '关注作者',
      'FOLLOW AUTHOR',
      `<p class="xhs-lead">新版小红书小工具已在容器右上角提供常驻关注入口：</p>` +
        `<div class="xhs-steps">` +
        `<div><span class="num">01</span>点击页面右上角 <b>「···」</b> 更多按钮</div>` +
        `<div><span class="num">02</span>点击作者名旁的 <b>「关注」</b> 即可订阅更新</div>` +
        `</div>` +
        `<p class="xhs-note">新赛道、新座驾与活动更新将第一时间推送给已关注车手。</p>`,
    );
  }

  private async triggerShareFriend(ctx: Ctx): Promise<void> {
    const res = await shareToFriend();
    if (!res.ok) {
      this.showXhsModal(ctx, '转发朋友', 'SHARE TO FRIENDS', `<p class="xhs-lead">${res.message}</p>`);
    }
  }

  private async triggerShareRaceNote(posterInput: Parameters<typeof renderRacePoster>[0]): Promise<void> {
    const dataUrl = renderRacePoster(posterInput);
    if (!dataUrl) {
      this.showXhsModal('sheet', '分享战绩', 'SHARE RESULT', '<p class="xhs-lead">生成战绩海报失败，请稍后重试。</p>');
      return;
    }
    const title = posterInput.position === 1 ? '赤霞湾夺冠！来挑战我的圈速' : `极速之巅最快圈 ${posterInput.bestLapText}`;
    const content = `刚在《极速之巅 APEX VELOCITY》驾驶 ${posterInput.carNameCn} 跑出 ${posterInput.bestLapText}！点击下方小工具一起来飙车～ #极速之巅 #小红书小游戏 #赛车游戏`;
    const res = await shareRaceNote({ imageDataUrl: dataUrl, title, content });
    if (!res.ok) {
      this.showXhsModal('sheet', '分享战绩', 'SHARE RESULT', `<p class="xhs-lead">${res.message}</p>`);
    }
  }

  private openLeaderboard(ctx: Ctx): void {
    const p = new Page('pausePanel wide xhsRank', '最快圈排行榜', 'CIRCUIT LEADERBOARD');
    const periods: { id: RankPeriod; label: string }[] = [
      { id: 'all', label: '总榜' },
      { id: 'month', label: '月榜' },
      { id: 'week', label: '周榜' },
      { id: 'day', label: '日榜' },
    ];
    let currentPeriod: RankPeriod = 'all';

    const tabs = h('div', 'xhs-rank-tabs');
    const myBar = h('div', 'xhs-rank-my');
    const listWrap = h('div', 'xhs-rank-list');
    p.el.insertBefore(tabs, p.list);
    p.el.insertBefore(myBar, p.list);
    p.el.insertBefore(listWrap, p.list);

    const renderTabs = () => {
      tabs.replaceChildren();
      for (const tab of periods) {
        const btn = h('button', `xhs-tab${tab.id === currentPeriod ? ' active' : ''}`, tab.label);
        btn.type = 'button';
        btn.addEventListener('click', () => {
          if (currentPeriod === tab.id) return;
          currentPeriod = tab.id;
          renderTabs();
          void loadRank(false);
        });
        tabs.append(btn);
      }
    };

    const loadRank = async (forceRefresh: boolean) => {
      myBar.innerHTML = '<span class="micro">MY RANK 我的排名</span><b>查询中…</b>';
      listWrap.innerHTML = '<div class="xhs-rank-empty">正在加载全服榜单…</div>';
      const res = await queryLeaderboard(currentPeriod, forceRefresh);
      if (!res.ok) {
        if (res.reason === 'unauthorized') this.xhsRankEnabled = false;
        myBar.innerHTML = '<span class="micro">MY RANK 我的排名</span><b>暂不可用</b>';
        listWrap.innerHTML = `<div class="xhs-rank-empty">${res.message ?? '排行榜暂不可用'}</div>`;
        return;
      }

      const my = res.my;
      if (!my || my.status === 'NOT_PARTICIPATING' || my.status === 'NO_SCORE') {
        myBar.innerHTML = '<span class="micro">MY RANK 我的排名</span><b>暂无上榜成绩（完赛即自动冲榜）</b>';
      } else if (my.status === 'OVER_LIMIT') {
        myBar.innerHTML = '<span class="micro">MY RANK 我的排名</span><b>500+</b>';
      } else {
        const myLap = my.score !== null ? fmtTime(scoreToLapTime(my.score)) : '-:--.---';
        myBar.innerHTML = `<span class="micro">MY RANK 我的排名</span><b>第 ${my.rank ?? '-'} 名 · <span class="num">${myLap}</span></b>`;
      }

      if (!res.list.length) {
        listWrap.innerHTML = '<div class="xhs-rank-empty">本期暂无车手上榜，快去跑出第一圈吧！</div>';
        return;
      }

      listWrap.innerHTML = res.list
        .map((row) => {
          const rawName = row.nickname || '匿名车手';
          const name = rawName.replace(/[&<>"']/g, (ch) =>
            ch === '&' ? '&amp;' : ch === '<' ? '&lt;' : ch === '>' ? '&gt;' : ch === '"' ? '&quot;' : '&#39;',
          );
          const lap = fmtTime(scoreToLapTime(row.score));
          const topCls = row.rank <= 3 ? ` top${row.rank}` : '';
          return `<div class="xhs-rank-row${topCls}"><span class="rk">${row.rank}</span><span class="nm">${name}</span><span class="sc num">${lap}</span></div>`;
        })
        .join('');
    };

    renderTabs();
    void loadRank(false);

    const refreshBtn = ghostItem('刷新榜单', () => void loadRank(true));
    refreshBtn.el.classList.replace('ghost', 'ghostBtn');
    const backBtn = ctaItem('返回', 'BACK', () => this.pop());
    p.list.className = 'acts xhs-rank-acts';
    p.horizontal = true;
    p.add(refreshBtn);
    p.add(backBtn);
    p.onBack = () => this.pop();
    this.push(p, ctx);
  }

  /** 轻量悬浮提示条 */
  private showToast(msg: string): void {
    const el = h('div', 'reward-toast', msg);
    this.root.append(el);
    setTimeout(() => el.remove(), 2200);
  }

  /**
   * 统一奖励请求弹窗（Phase 1）：
   * - 普通 Web 模式：模拟 2 秒激励视频倒计时，支持中途取消（取消不发奖），方便验证 IAA 节奏；
   * - 小红书模式：显示「免费助力」倒计时，严禁出现任何广告/视频诱导话术；
   * - 后续微信版直接替换为 weGame/src/rewardedAd.ts 的 requestRewardedVideo()。
   */
  private requestReward(title: string, desc: string): Promise<boolean> {
    return new Promise((resolve) => {
      const isXhs = this.opts.xhsMode === true;
      const modal = h('div', 'reward-modal');
      const box = h('div', 'reward-modal-box');
      const h3 = h('h3', '', `${isXhs ? '✨ 免费助力' : '🎬 激励视频预览'} · ${title}`);
      const pEl = h('p', '', desc);
      const cnt = h('div', 'cnt', '2s');
      const cancelBtn = h('button', 'mini-btn', isXhs ? '取消' : '中途关闭（不发奖）');
      box.append(h3, pEl, cnt, cancelBtn);
      modal.append(box);
      this.root.append(modal);

      let left = isXhs ? 1 : 2;
      let done = false;
      cnt.textContent = `${left}s`;
      const finish = (granted: boolean) => {
        if (done) return;
        done = true;
        clearInterval(timer);
        modal.remove();
        resolve(granted);
      };
      cancelBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.showToast('未完成，未发放奖励');
        finish(false);
      });
      const timer = setInterval(() => {
        left -= 1;
        if (left <= 0) finish(true);
        else cnt.textContent = `${left}s`;
      }, 1000);
    });
  }
}
