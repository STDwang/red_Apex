// 离线 Canvas 2D 战绩海报生成器（无外部网络资源依赖，符合小红书离线容器规范）

export interface RacePosterInput {
  trackNameCn: string;
  trackNameEn: string;
  carName: string;
  carNameCn: string;
  paint: string;
  position: number;
  totalCars: number;
  bestLapText: string;
  finishTimeText: string;
  isNewPb: boolean;
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

export function renderRacePoster(input: RacePosterInput): string {
  const W = 900;
  const H = 1200;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  // 背景渐变
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#0b1019');
  bg.addColorStop(0.55, '#07090f');
  bg.addColorStop(1, '#140c10');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // 装饰斜纹与光晕
  const glow = ctx.createRadialGradient(W * 0.78, H * 0.22, 20, W * 0.78, H * 0.22, 420);
  glow.addColorStop(0, 'rgba(255, 83, 38, 0.28)');
  glow.addColorStop(1, 'rgba(255, 83, 38, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.05)';
  ctx.lineWidth = 2;
  for (let i = -H; i < W + H; i += 64) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i - 260, H);
    ctx.stroke();
  }

  // 顶部品牌标
  ctx.fillStyle = '#ff5326';
  ctx.fillRect(68, 72, 10, 56);
  ctx.fillStyle = '#f4f6f9';
  ctx.font = 'bold 34px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText('极速之巅 · APEX VELOCITY', 96, 106);
  ctx.fillStyle = 'rgba(244, 246, 249, 0.56)';
  ctx.font = '600 22px "PingFang SC", sans-serif';
  ctx.fillText(`${input.trackNameEn} · ${input.trackNameCn}`, 96, 138);

  // 主卡片容器
  roundRect(ctx, 64, 190, W - 128, 760, 24);
  ctx.fillStyle = 'rgba(18, 22, 32, 0.88)';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
  ctx.stroke();

  // 顶部橙色装饰条
  ctx.fillStyle = '#ff5326';
  ctx.fillRect(64, 190, W - 128, 8);

  // 名次大字
  const solo = input.totalCars < 2;
  const placeLabel = solo
    ? 'TIME TRIAL'
    : input.position === 1
      ? '1ST · 冠军'
      : input.position === 2
        ? '2ND · 亚军'
        : input.position === 3
          ? '3RD · 季军'
          : `P${input.position} · 完赛`;

  ctx.fillStyle = input.position <= 3 ? '#ff5326' : '#f4f6f9';
  ctx.font = 'italic 900 96px "Arial Narrow", "PingFang SC", sans-serif';
  ctx.fillText(placeLabel, 110, 325);

  // PB 徽章
  if (input.isNewPb) {
    roundRect(ctx, 110, 355, 210, 44, 8);
    ctx.fillStyle = '#22c55e';
    ctx.fill();
    ctx.fillStyle = '#04130a';
    ctx.font = 'bold 22px "PingFang SC", sans-serif';
    ctx.fillText('★ 个人最佳 NEW PB', 124, 385);
  }

  // 分隔线
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(110, 435);
  ctx.lineTo(W - 110, 435);
  ctx.stroke();

  // 最快圈速
  ctx.fillStyle = 'rgba(244, 246, 249, 0.55)';
  ctx.font = '600 22px "PingFang SC", sans-serif';
  ctx.fillText('BEST LAP 最快圈速', 110, 495);
  ctx.fillStyle = input.isNewPb ? '#4ade80' : '#f4f6f9';
  ctx.font = 'italic bold 82px "Arial Narrow", "PingFang SC", monospace';
  ctx.fillText(input.bestLapText, 110, 582);

  // 完赛时间
  ctx.fillStyle = 'rgba(244, 246, 249, 0.55)';
  ctx.font = '600 22px "PingFang SC", sans-serif';
  ctx.fillText('RACE TIME 完赛用时', 110, 665);
  ctx.fillStyle = '#f4f6f9';
  ctx.font = 'italic bold 54px "Arial Narrow", "PingFang SC", monospace';
  ctx.fillText(input.finishTimeText, 110, 730);

  // 座驾信息 + 涂装色块
  roundRect(ctx, 110, 785, W - 220, 115, 16);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.05)';
  ctx.fill();
  ctx.fillStyle = input.paint || '#ff5326';
  roundRect(ctx, 136, 816, 52, 52, 10);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = 'rgba(244, 246, 249, 0.55)';
  ctx.font = '600 20px "PingFang SC", sans-serif';
  ctx.fillText('DRIVEN CAR 驾驶座驾', 210, 834);
  ctx.fillStyle = '#f4f6f9';
  ctx.font = 'bold 30px "PingFang SC", sans-serif';
  ctx.fillText(`${input.carName} · ${input.carNameCn}`, 210, 875);

  // 底部行动号召
  ctx.fillStyle = 'rgba(244, 246, 249, 0.85)';
  ctx.font = 'bold 28px "PingFang SC", sans-serif';
  ctx.fillText('来小红书挑战我的赤霞湾最快圈速！', 68, 1038);
  ctx.fillStyle = 'rgba(244, 246, 249, 0.5)';
  ctx.font = '500 22px "PingFang SC", sans-serif';
  ctx.fillText('点击笔记左下角小工具卡片，立即开跑 · 漂移集气氮气冲线', 68, 1082);

  return canvas.toDataURL('image/png');
}
