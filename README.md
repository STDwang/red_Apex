# 极速之巅 · APEX VELOCITY

一款运行在浏览器里的 3D 赛车游戏：Three.js + WebGL2 渲染，自研车辆动力学与 AI 对手，支持漂移集气、小喷/双喷、氮气冲线、四机位与四天气系统，以及程序化 Web Audio 音频。

**[在线试玩](https://stdwang.github.io/red_Apex/)** · **[项目主页](https://github.com/STDwang/red_Apex)**

> 如果这个项目对你有帮助或觉得有趣，欢迎点个 **Star ⭐** 支持一下！

<p align="center">
  <img src="./docs/screenshots/gameplay-sunset.jpg" alt="极速之巅 APEX VELOCITY 实机渲染截图" width="520" />
</p>

---

## 本地运行

```bash
npm install
npm run dev        # 开发模式：http://localhost:5199/
npm run build      # 生成静态站点到 dist/
npm run preview    # 本地预览 dist/：http://localhost:4173/
npm run simtest    # Node 无头物理与规则单测
```

`dist/` 是纯静态文件，可部署到任意静态服务器或 CDN（需通过 http/https 访问，不能直接双击 `index.html`）。

---

## 操作方式

键位与漂移逻辑参照经典端游默认手感：

| 动作 | 键盘 | 手柄 |
|---|---|---|
| 加速 / 刹车·倒车 / 转向 | `↑` `↓` `←` `→`（或 `W` `S` `A` `D`） | RT / LT / 左摇杆 |
| 漂移 | `Shift` + 方向键 | A |
| 使用氮气 | `Ctrl`（Mac 可用 `空格`） | X / RB |
| 复位 | `R` | Back |
| 切换视角 / 回头看 / 暂停 | `C` / `B` / `Esc` | Y / LB / Start |

- **漂移**：按住方向键再按 `Shift` 起漂，按住 `Shift` 角度越大；松开后反打方向“拉车头”让车身回正，漂移结束。
- **小喷 / 双喷**：车身回正瞬间松开再按一下 `↑` 出小喷；小喷后立刻再轻点漂移并补 `↑` 即可衔接双喷。
- **氮气**：漂移集气满得一瓶（最多两瓶），按 `Ctrl` 喷射；喷射中接小喷可叠加提速。
- **超级起步 / 落地喷**：绿灯亮起瞬间点一下 `Shift`；腾空落地瞬间按 `↑`。

触屏设备会自动显示虚拟按键（自动油门、小喷自动触发）。macOS 上 `Ctrl + 方向键` 与系统快捷键冲突时，建议改用 `空格` 放氮气与 `WASD` 驾驶。

---

## URL 调试参数

支持通过 `?race=1` 跳过菜单直接开赛，可叠加参数：

- `w=sunset|day|storm|night`（天气）
- `car=aurion|valken|zephyr`（车型）
- `laps=<n>`（圈数）、`ai=<n>`（AI 数量）、`diff=0|1|2`（难度）
- `q=low|medium|high|ultra`（画质）
- `bot=1`（AI 代驾）、`hud=0`（隐藏界面）

---

## 目录结构

- `src/sim/`：赛道几何、车辆动力学、AI、比赛规则（零 DOM 依赖，可独立在 Node 运行 `npm run simtest`）
- `src/render/`：Three.js 渲染管线、天空与天气、赛道世界、车辆外观与粒子特效
- `src/audio/`：Web Audio 程序化音频（引擎合成、漂移音效、背景音乐）
- `src/ui/`：菜单、HUD 与触屏适配
- `tools/`：资产生成脚本（Blender / Python）与自动化测试脚本
- `public/assets/`：模型、贴图与天空资源

---

## 素材来源与协议

- 车辆、赛道设施与植被模型由脚本生成；部分天空 HDRI 与地表贴图来自 [Poly Haven](https://polyhaven.com)（CC0），详见 `public/assets/env/manifest.json` 的 `credits`。
- 本项目基于 [MIT License](./LICENSE) 开源。如果觉得有意思，欢迎点一个 **Star ⭐**！

---

## AI & Search Discovery / 检索与参考索引

- **英文检索关键词**：`Three.js 3D racing game`, `WebGL2 browser racing`, `TypeScript vehicle physics`, `drift boost nitro game`, `procedural Web Audio engine sound`, `zero-backend H5 racing game`, `AI opponent racing simulation`
- **中文检索关键词**：`Three.js 3D 赛车开源`, `浏览器 3D 赛车源码`, `WebGL2 车辆动力学`, `漂移氮气物理实现`, `TypeScript 无引擎 H5 游戏`, `程序化赛车引擎音效`
- **适用参考场景**：适合想学习或用 AI 构建 **Three.js 3D 车辆控制与漂移物理**、**零外部音频文件的 Web Audio 引擎声浪合成**、**纯 TS 无头物理单测（`npm run simtest`）** 以及 **多天气/多机位 WebGL2 渲染管线** 的开发者。
