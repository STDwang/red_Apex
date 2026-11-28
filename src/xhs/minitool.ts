// 小红书小工具容器能力封装（依据在线文档契约实现，含版本检测、缓存限频与降级兜底）

export type RankPeriod = 'all' | 'month' | 'week' | 'day';

export interface RankEntry {
  rank: number;
  score: number;
  nickname: string | null;
}

export interface MyRankInfo {
  status: 'EXACT' | 'OVER_LIMIT' | 'NO_SCORE' | 'NOT_PARTICIPATING';
  rank: number | null;
  score: number | null;
}

export interface RankQueryResult {
  ok: boolean;
  reason?: 'unsupported' | 'unauthorized' | 'busy' | 'error';
  message?: string;
  list: RankEntry[];
  my: MyRankInfo | null;
  fromCache?: boolean;
}

export interface ActionFeedback {
  ok: boolean;
  message: string;
}

interface XhsMiniToolEnv {
  userDataPath?: string;
  buildVersion?: string | number;
}

interface XhsLaunchOptions {
  miniToolEnv?: XhsMiniToolEnv;
}

interface XhsError {
  errMsg?: string;
  errCode?: number;
}

interface XhsMiniToolApi {
  getLaunchOptions?: () => Promise<XhsLaunchOptions>;
  writeTempFile?: (opts: { data: string }) => Promise<{ filePath: string }>;
  saveImageToPhotosAlbum?: (opts: { filePath: string }) => Promise<unknown>;
  postNote?: (opts: {
    title?: string;
    content?: string;
    pageType: 'photo_publish' | 'video_publish' | 'slides_edit';
    mediaInfo: {
      image_resources?: { url: string }[];
    };
  }) => Promise<unknown>;
  share?: (opts: { type: 'card' | 'image'; image_resource?: string }) => Promise<unknown>;
  submitScore?: (opts: { board?: number; score: number }) => Promise<{ score: number }>;
  getRankList?: (opts: { board?: number; period?: RankPeriod }) => Promise<{ data: RankEntry[] }>;
  getMyRank?: (opts: { board?: number; period?: RankPeriod }) => Promise<MyRankInfo>;
}

interface XhsGlobal {
  launchOptions?: XhsLaunchOptions;
  miniTool?: XhsMiniToolApi;
}

declare global {
  interface Window {
    xhs?: XhsGlobal;
  }
}

const RANK_MIN_CLIENT_VERSION = 9510; // 客户端 9.51+
const SHARE_MIN_CLIENT_VERSION = 9530; // 客户端 9.53+
const RANK_BOARD_ID = 1;
const RANK_CACHE_TTL_MS = 45_000; // 45s 本地缓存，避免触发 150 QPS 限频
const SCORE_BASE_SEC = 1000; // 换算基准：1000 - 圈速(秒)，使最快圈速得分最高

let cachedBuildVersion: number | null = null;
let leaderboardUnauthorized = false;
let sharingInFlight = false;
let lastSubmittedLap = 0;

const rankCache = new Map<string, { ts: number; list: RankEntry[]; my: MyRankInfo | null }>();

function getMiniTool(): XhsMiniToolApi | null {
  if (typeof window === 'undefined') return null;
  return window.xhs?.miniTool ?? null;
}

export function isXhsContainer(): boolean {
  return getMiniTool() !== null;
}

function getClientVersion(buildVersion: number): number {
  return Math.floor((Number(buildVersion) || 0) / 1000);
}

function isClientVersionAtLeast(buildVersion: number, minVersion: number): boolean {
  if (!buildVersion) return false;
  return getClientVersion(buildVersion) >= minVersion;
}

async function getBuildVersion(): Promise<number> {
  if (cachedBuildVersion !== null && cachedBuildVersion > 0) return cachedBuildVersion;
  const xhs = typeof window !== 'undefined' ? window.xhs : undefined;
  const syncVal = Number(xhs?.launchOptions?.miniToolEnv?.buildVersion) || 0;
  if (syncVal > 0) {
    cachedBuildVersion = syncVal;
    return syncVal;
  }
  const miniTool = getMiniTool();
  if (!miniTool || typeof miniTool.getLaunchOptions !== 'function') return 0;
  try {
    const opts = await miniTool.getLaunchOptions();
    const asyncVal = Number(opts?.miniToolEnv?.buildVersion) || 0;
    if (asyncVal > 0) cachedBuildVersion = asyncVal;
    return asyncVal;
  } catch {
    return 0;
  }
}

/** 将圈速（秒，越小越好）换算为排行榜降序分数（越大越好，范围 0.001 ~ 999.999）。 */
export function lapTimeToScore(lapSec: number): number {
  if (!Number.isFinite(lapSec) || lapSec <= 0) return 0;
  const raw = SCORE_BASE_SEC - lapSec;
  return Math.max(0.001, Math.min(999.999, Math.round(raw * 1000) / 1000));
}

/** 将排行榜分数还原为圈速秒数。 */
export function scoreToLapTime(score: number): number {
  if (!Number.isFinite(score)) return 0;
  return Math.max(0.001, SCORE_BASE_SEC - score);
}

/** 判断当前环境是否支持展示排行榜入口（未授权 1005 后自动隐藏）。 */
export async function canShowLeaderboard(): Promise<boolean> {
  if (leaderboardUnauthorized) return false;
  const miniTool = getMiniTool();
  if (!miniTool || typeof miniTool.getRankList !== 'function') {
    // 非小红书容器（例如本地浏览器 ?xhs=1 预览）保留入口以便调试占位提示
    return typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('xhs') === '1';
  }
  const bv = await getBuildVersion();
  // 若 buildVersion 可读且低于 9.51，则隐藏；若模拟器未返回 buildVersion（0）但方法存在，允许尝试
  if (bv > 0 && !isClientVersionAtLeast(bv, RANK_MIN_CLIENT_VERSION)) return false;
  return true;
}

/** 自动提交最快圈速成绩到小红书排行榜（静默执行，不阻塞主流程）。 */
export async function submitLapScore(bestLapSec: number): Promise<void> {
  if (leaderboardUnauthorized || !Number.isFinite(bestLapSec) || bestLapSec <= 0) return;
  if (lastSubmittedLap > 0 && Math.abs(bestLapSec - lastSubmittedLap) < 1e-4) return;
  const miniTool = getMiniTool();
  if (!miniTool || typeof miniTool.submitScore !== 'function') return;

  const bv = await getBuildVersion();
  if (bv > 0 && !isClientVersionAtLeast(bv, RANK_MIN_CLIENT_VERSION)) return;

  const score = lapTimeToScore(bestLapSec);
  if (score <= 0) return;

  try {
    await miniTool.submitScore({ board: RANK_BOARD_ID, score });
    lastSubmittedLap = bestLapSec;
    rankCache.clear();
  } catch (err) {
    const code = (err as XhsError | undefined)?.errCode;
    if (code === 1005 || code === 10003) {
      leaderboardUnauthorized = true;
    }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** 查询排行榜与本人排名，内置 45s 缓存与 2002 退避重试。 */
export async function queryLeaderboard(period: RankPeriod, forceRefresh = false): Promise<RankQueryResult> {
  if (leaderboardUnauthorized) {
    return { ok: false, reason: 'unauthorized', message: '暂未开通排行榜授权', list: [], my: null };
  }

  const miniTool = getMiniTool();
  if (!miniTool || typeof miniTool.getRankList !== 'function' || typeof miniTool.getMyRank !== 'function') {
    return {
      ok: false,
      reason: 'unsupported',
      message: '请在小红书 App（9.51+）中打开以查看全服排行榜',
      list: [],
      my: null,
    };
  }

  const bv = await getBuildVersion();
  if (bv > 0 && !isClientVersionAtLeast(bv, RANK_MIN_CLIENT_VERSION)) {
    return {
      ok: false,
      reason: 'unsupported',
      message: '当前小红书版本过低，升级至 9.51+ 后即可查看排行榜',
      list: [],
      my: null,
    };
  }

  const cacheKey = `${RANK_BOARD_ID}:${period}`;
  const cached = rankCache.get(cacheKey);
  if (!forceRefresh && cached && Date.now() - cached.ts < RANK_CACHE_TTL_MS) {
    return { ok: true, list: cached.list, my: cached.my, fromCache: true };
  }

  const backoffs = [500, 1000, 2000, 4000];
  for (let attempt = 0; attempt <= backoffs.length; attempt++) {
    try {
      const [listRes, myRes] = await Promise.all([
        miniTool.getRankList({ board: RANK_BOARD_ID, period }),
        miniTool.getMyRank({ board: RANK_BOARD_ID, period }),
      ]);
      const list = Array.isArray(listRes?.data) ? listRes.data : [];
      const my = myRes ?? null;
      rankCache.set(cacheKey, { ts: Date.now(), list, my });
      return { ok: true, list, my };
    } catch (err) {
      const xErr = err as XhsError | undefined;
      const code = xErr?.errCode;
      if (code === 1005 || code === 10003) {
        leaderboardUnauthorized = true;
        return { ok: false, reason: 'unauthorized', message: '未开启用户头像昵称授权，排行榜已隐藏', list: [], my: null };
      }
      if (code === 2002 && attempt < backoffs.length) {
        await sleep(backoffs[attempt]);
        continue;
      }
      if (code === 2009) {
        return { ok: false, reason: 'busy', message: '请求过于频繁，请稍后再试', list: [], my: null };
      }
      return {
        ok: false,
        reason: 'error',
        message: xErr?.errMsg ? `排行榜加载失败 (${code ?? 'ERR'})` : '排行榜暂不可用，请稍后重试',
        list: [],
        my: null,
      };
    }
  }

  return { ok: false, reason: 'error', message: '榜单正在准备中，请稍后再试', list: [], my: null };
}

/** 转发给朋友：调用在线文档 3.17 miniTool.share({ type: 'card' })。 */
export async function shareToFriend(): Promise<ActionFeedback> {
  if (sharingInFlight) {
    return { ok: false, message: '分享面板正在打开，请勿重复点击' };
  }
  const miniTool = getMiniTool();
  if (!miniTool || typeof miniTool.share !== 'function') {
    return { ok: false, message: '请点击右上角「···」即可转发给朋友' };
  }

  const bv = await getBuildVersion();
  if (bv > 0 && !isClientVersionAtLeast(bv, SHARE_MIN_CLIENT_VERSION)) {
    return { ok: false, message: '当前版本暂不支持直接转发，请点击右上角「···」分享给朋友' };
  }

  sharingInFlight = true;
  try {
    await miniTool.share({ type: 'card' });
    return { ok: true, message: '已调起转发面板' };
  } catch (err) {
    const code = (err as XhsError | undefined)?.errCode;
    if (code === 15503) {
      return { ok: false, message: '今日转发次数已达上限（每日最多 10 次）' };
    }
    if (code === 15502) {
      return { ok: false, message: '当前容器暂不支持直接调起转发，请点击右上角「···」转发给朋友' };
    }
    return { ok: false, message: '转发已取消或暂不可用，也可点击右上角「···」转发' };
  } finally {
    sharingInFlight = false;
  }
}

/** 分享战绩：生成海报后优先调用 postNote 发布笔记，不支持时降级保存相册。 */
export async function shareRaceNote(params: {
  imageDataUrl: string;
  title: string;
  content: string;
}): Promise<ActionFeedback> {
  const miniTool = getMiniTool();
  if (!miniTool) {
    return { ok: false, message: '请在小红书 App 内打开，即可一键发布战绩笔记' };
  }

  let mediaUrl = params.imageDataUrl;
  if (typeof miniTool.writeTempFile === 'function') {
    try {
      const tmp = await miniTool.writeTempFile({ data: params.imageDataUrl });
      if (tmp?.filePath) mediaUrl = tmp.filePath;
    } catch {
      // 写入临时文件失败时回退使用 Data URI
    }
  }

  if (typeof miniTool.postNote === 'function') {
    try {
      await miniTool.postNote({
        title: params.title.slice(0, 20),
        content: params.content.slice(0, 1000),
        pageType: 'photo_publish',
        mediaInfo: { image_resources: [{ url: mediaUrl }] },
      });
      return { ok: true, message: '已打开小红书笔记发布页' };
    } catch (err) {
      const msg = (err as XhsError | undefined)?.errMsg ?? '';
      if (msg.includes('cancel')) {
        return { ok: false, message: '已取消发布笔记' };
      }
    }
  }

  if (typeof miniTool.saveImageToPhotosAlbum === 'function') {
    try {
      await miniTool.saveImageToPhotosAlbum({ filePath: mediaUrl });
      return { ok: true, message: '战绩海报已保存至系统相册，快去发笔记晒图吧' };
    } catch {
      return { ok: false, message: '保存相册失败，请检查相册权限后重试' };
    }
  }

  return { ok: false, message: '当前环境暂不支持发布战绩笔记' };
}
