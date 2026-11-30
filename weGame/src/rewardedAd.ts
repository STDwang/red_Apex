/**
 * 微信小游戏激励视频广告封装（复用 tri-platform-adapt 标准契约）。
 * 规则：全局单例 + 单次 onClose + 严格 res.isEnded === true 才发奖 + show 失败 load 重试。
 */

declare const wx: any;

export interface AdResult {
  granted: boolean;
  reason: 'watched' | 'skipped' | 'unsupported' | 'error';
}

const DEFAULT_AD_UNIT = 'adunit-0000000000000000'; // 上线前替换为流量主后台真实激励视频广告位 ID

class RewardedAdController {
  private ad: any = null;
  private adUnitId: string;
  private pendingResolve: ((result: AdResult) => void) | null = null;

  constructor(adUnitId?: string) {
    this.adUnitId = adUnitId || DEFAULT_AD_UNIT;
  }

  private supported(): boolean {
    if (typeof wx === 'undefined' || typeof wx.createRewardedVideoAd !== 'function') return false;
    if (typeof wx.getSystemInfoSync === 'function') {
      const [major = 0] = String(wx.getSystemInfoSync().SDKVersion || '0').split('.').map(Number);
      if (major < 2) return false;
    }
    return true;
  }

  private ensureAd(): boolean {
    if (!this.supported()) return false;
    if (this.ad) return true;
    try {
      this.ad = wx.createRewardedVideoAd({ adUnitId: this.adUnitId });
    } catch {
      return false;
    }
    if (!this.ad) return false;
    this.ad.onClose((res: { isEnded?: boolean }) => {
      const resolve = this.pendingResolve;
      this.pendingResolve = null;
      if (!resolve) return;
      const ended = Boolean(res && res.isEnded === true);
      resolve({ granted: ended, reason: ended ? 'watched' : 'skipped' });
    });
    return true;
  }

  show(): Promise<AdResult> {
    if (!this.ensureAd()) return Promise.resolve({ granted: false, reason: 'unsupported' });
    if (this.pendingResolve) return Promise.resolve({ granted: false, reason: 'error' });

    return new Promise<AdResult>((resolve) => {
      this.pendingResolve = resolve;
      Promise.resolve(this.ad.show()).catch(() => {
        Promise.resolve(this.ad.load())
          .then(() => Promise.resolve(this.ad.show()))
          .catch(() => {
            const r = this.pendingResolve;
            this.pendingResolve = null;
            if (r) r({ granted: false, reason: 'error' });
          });
      });
    });
  }

  destroy(): void {
    if (this.ad && typeof this.ad.destroy === 'function') {
      try { this.ad.destroy(); } catch {}
    }
    this.ad = null;
    this.pendingResolve = null;
  }
}

let controller: RewardedAdController | null = null;

export function initRewardedAd(adUnitId?: string): void {
  if (controller) controller.destroy();
  controller = new RewardedAdController(adUnitId);
}

export function requestRewardedVideo(): Promise<AdResult> {
  if (!controller) initRewardedAd();
  return controller!.show();
}
