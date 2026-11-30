// 微信小游戏好友排行榜开放数据域（Phase 2 最小骨架）
const sharedCanvas = wx.getSharedCanvas();
const ctx = sharedCanvas.getContext('2d');

function drawRankList(list) {
  const w = sharedCanvas.width;
  const h = sharedCanvas.height;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = 'rgba(12, 16, 26, 0.85)';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#ffd166';
  ctx.font = 'bold 20px sans-serif';
  ctx.fillText('好友极速榜', 20, 34);

  if (!list.length) {
    ctx.fillStyle = '#cbd5e1';
    ctx.font = '15px sans-serif';
    ctx.fillText('暂无好友成绩，快去邀请好友飙车！', 20, 76);
    return;
  }

  list.slice(0, 6).forEach((item, idx) => {
    const y = 68 + idx * 38;
    ctx.fillStyle = idx < 3 ? '#ffd166' : '#e2e8f0';
    ctx.font = 'bold 16px sans-serif';
    ctx.fillText(`#${idx + 1}`, 20, y);
    ctx.fillStyle = '#ffffff';
    ctx.font = '15px sans-serif';
    ctx.fillText(String(item.nickname || '车手').slice(0, 10), 62, y);
    ctx.fillStyle = '#4ade80';
    ctx.fillText(`第 ${item.stage || 1} 关`, w - 95, y);
  });
}

wx.onMessage((msg) => {
  if (!msg || msg.type !== 'showRank') return;
  wx.getFriendCloudStorage({
    keyList: ['apex_stage'],
    success(res) {
      const rows = (res.data || []).map((u) => {
        const kv = (u.KVDataList || []).find((k) => k.key === 'apex_stage');
        return { nickname: u.nickname, stage: Number(kv?.value || 1) };
      });
      rows.sort((a, b) => b.stage - a.stage);
      drawRankList(rows);
    },
    fail() {
      drawRankList([]);
    },
  });
});
