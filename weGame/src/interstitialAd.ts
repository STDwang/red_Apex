/**
 * 微信小游戏插屏广告封装（仅用于结算页等非核心操作位，失败静默降级）。
 */

declare const wx: any;

const DEFAULT_INTERSTITIAL_UNIT = 'adunit-0000000000000001'; // 上线前替换为真实插屏广告位 ID

export type InterstitialResult = 'shown' | 'unsupported' | 'error';

class InterstitialAdController {
  private ad: any = null;
  private adUnitId: string;

  constructor(adUnitId?: string) {
    this.adUnitId = adUnitId || DEFAULT_INTERSTITIAL_UNIT;
  }

  setAdUnitId(id: string): void {
    this.adUnitId = id;
    this.ad = null;
  }

  private ensureAd(): boolean {
    if (typeof wx === 'undefined' || typeof wx.createInterstitialAd !== 'function') return false;
    if (this.ad) return true;
    try {
      this.ad = wx.createInterstitialAd({ adUnitId: this.adUnitId });
    } catch {
      return false;
    }
    return Boolean(this.ad);
  }

  async show(): Promise<InterstitialResult> {
    if (!this.ensureAd()) return 'unsupported';
    try {
      await this.ad.show();
      return 'shown';
    } catch {
      try {
        if (typeof this.ad.load === 'function') {
          await this.ad.load();
          await this.ad.show();
          return 'shown';
        }
      } catch {
        /* ignore */
      }
      return 'error';
    }
  }
}

export const interstitialAd = new InterstitialAdController();

export function setInterstitialAdUnitId(id: string): void {
  interstitialAd.setAdUnitId(id);
}
