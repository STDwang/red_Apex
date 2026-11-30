/**
 * 微信小游戏赛车音效引擎（基于 wx.createInnerAudioContext）。
 * - 引擎声浪循环随车速实时调 playbackRate (0.65..1.85) 模拟升档；
 * - 漂移胎噪循环在漂移态平滑开启/暂停；
 * - 瞬态音效（nitro / beep / go）复用 4 路音频池，切后台自动静音、回前台恢复。
 */
import { hasWx } from './adapter';

declare const wx: any;

class WxRaceAudio {
  private engineCtx: any = null;
  private driftCtx: any = null;
  private sfxPool: any[] = [];
  private sfxCursor = 0;
  private engineActive = false;
  private driftActive = false;
  private muted = false;

  init(): void {
    if (!hasWx() || typeof wx.createInnerAudioContext !== 'function') return;
    if (this.engineCtx) return;
    try {
      this.engineCtx = wx.createInnerAudioContext({ useWebAudioImplement: false });
      this.engineCtx.src = 'audio/engine_loop.mp3';
      this.engineCtx.loop = true;
      this.engineCtx.volume = 0.25;
      this.engineCtx.obeyMuteSwitch = true;

      this.driftCtx = wx.createInnerAudioContext({ useWebAudioImplement: false });
      this.driftCtx.src = 'audio/drift_loop.mp3';
      this.driftCtx.loop = true;
      this.driftCtx.volume = 0.35;
      this.driftCtx.obeyMuteSwitch = true;

      if (typeof wx.onHide === 'function') {
        wx.onHide(() => this.pauseAll());
      }
      if (typeof wx.onShow === 'function') {
        wx.onShow(() => {
          if (!this.muted && this.engineActive) {
            try { this.engineCtx?.play(); } catch {}
          }
        });
      }
    } catch {
      /* 静默降级 */
    }
  }

  setRaceDriving(active: boolean, speedKmh = 0, drifting = false): void {
    if (!this.engineCtx || this.muted) {
      if (!active) this.pauseAll();
      return;
    }
    try {
      if (active) {
        if (!this.engineActive) {
          this.engineActive = true;
          this.engineCtx.play();
        }
        const ratio = Math.max(0, Math.min(1, speedKmh / 240));
        this.engineCtx.volume = 0.22 + ratio * 0.32;
        if (typeof this.engineCtx.playbackRate === 'number') {
          this.engineCtx.playbackRate = Number((0.68 + ratio * 1.15).toFixed(2));
        }
        if (drifting && speedKmh > 45) {
          if (!this.driftActive) {
            this.driftActive = true;
            this.driftCtx?.play();
          }
        } else if (this.driftActive) {
          this.driftActive = false;
          this.driftCtx?.pause();
        }
      } else {
        this.pauseAll();
      }
    } catch {
      /* 忽略个别老客户端 playbackRate 限制 */
    }
  }

  playSfx(name: 'nitro' | 'beep' | 'go', volume = 0.7): void {
    if (this.muted || !hasWx() || typeof wx.createInnerAudioContext !== 'function') return;
    try {
      if (this.sfxPool.length < 4) {
        const c = wx.createInnerAudioContext();
        c.obeyMuteSwitch = true;
        this.sfxPool.push(c);
      }
      const ctx = this.sfxPool[this.sfxCursor % this.sfxPool.length];
      this.sfxCursor = (this.sfxCursor + 1) % 4;
      ctx.stop();
      ctx.src = `audio/${name}.mp3`;
      ctx.volume = volume;
      ctx.play();
    } catch {
      /* ignore */
    }
  }

  pauseAll(): void {
    this.engineActive = false;
    this.driftActive = false;
    try { this.engineCtx?.pause(); } catch {}
    try { this.driftCtx?.pause(); } catch {}
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    if (this.muted) this.pauseAll();
    return this.muted;
  }

  isMuted(): boolean {
    return this.muted;
  }
}

export const wxAudio = new WxRaceAudio();
