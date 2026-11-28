# 极速之巅 · APEX VELOCITY

一款运行在浏览器里的 3D 赛车游戏（H5）。Three.js + WebGL2 渲染，自研车辆物理与 AI，程序化音频。

## 运行

```bash
npm install
npm run dev        # 开发模式：http://localhost:5199/
npm run build      # 生成静态站点到 dist/
npm run build:minitool # 生成独立小红书版到 minitool/dist/
npm run build:xhs      # build:minitool 的兼容别名
npm run preview    # 本地预览 dist/：http://localhost:4173/
```

`dist/` 是纯静态文件，可部署到任意静态服务器或 CDN（需通过 http/https 访问，不能直接双击 index.html）。

## 操作

键位与漂移逻辑参照 QQ飞车端游的默认设置。

| 动作 | 键盘 | 手柄 |
|---|---|---|
| 加速 / 刹车·倒车 / 转向 | `↑` `↓` `←` `→`（也可用 `W` `S` `A` `D`） | RT / LT / 左摇杆 |
| 漂移 | `Shift` + 方向键 | A |
| 使用氮气 | `Ctrl`（Mac 可用 `空格`） | X / RB |
| 复位 | `R` | Back |
| 切换视角 / 回头看 / 暂停 | `C` / `B` / `Esc` | Y / LB / Start |

- **漂移**：按住方向键再按 `Shift` 起漂，按住 `Shift` 角度越甩越大；松开后车仍在滑行，反打方向"拉车头"让车身回正，漂移才结束。
- **小喷 / 双喷**：车身回正的瞬间松开再按一下 `↑` 出小喷；小喷后立刻再点一下漂移并补 `↑` 就是双喷。
- **氮气**：漂移集气，集满得到一瓶（最多两瓶），按 `Ctrl` 喷射；喷射中接小喷可叠加提速。
- **超级起步 / 落地喷**：绿灯亮起瞬间点一下 `Shift`；腾空落地瞬间按 `↑`。

触屏设备会自动显示屏幕按键（自动油门，小喷自动触发）。macOS 上 `Ctrl` + 方向键是系统快捷键（调度中心 / 切换桌面），建议用 `空格` 放氮气，或改用 `WASD` 驾驶。

## 网址参数

`?race=1` 跳过菜单直接开赛，可叠加 `w=sunset|day|storm|night`、`car=aurion|valken|zephyr`、`laps`、`ai`、`diff=0|1|2`、`q=low|medium|high|ultra`、`bot=1`（AI 代驾）、`hud=0`（隐藏界面）。

小红书版本由 `minitool/` 独立构建入口管理，共用赛车模拟、渲染和音频核心；打开即进入快速开赛（1 圈、3 台简单 AI、落日天气、低画质）。按**横屏游戏**设计：宿主给竖屏视口时自动把整个游戏画布旋转 90° 并按横屏尺寸渲染（横过手机即可正向游玩），宿主本身给横屏视口则不旋转；不再弹「请横屏游玩」遮罩。HUD 按顶部 76px / 底部 34px 控件区排布：速度表在左、系统按钮在计时器与地图之间、计时器/起跑灯/漂移提示在中央纵向分层；强制启用触控按钮，底部提示改为手机端（转向/刹车/漂移/N₂O/复位/视角/暂停），不再出现键盘键位。为符合小红书上传格式限制，发布构建将所需 GLB 模型以 base64 包进 JSON，运行时在前端解码后直接交给 GLTFLoader（不使用 data URI 请求，避免小红书沙箱拒绝超长 data URL 导致启动失败）；启动必需的天空元数据在构建时内联进 JS（宿主会把相对 fetch 路径解析到 `/sim/` 并返回路径文本，导致裸 `.json()` 请求把启动带崩），模型响应增加 JSON 内容校验与失败兜底；保留赛车和赛道场景，界面使用系统字体。构建脚本会移除不支持文件并校验剩余扩展名。`?xhs=1` 仍可用于标准 H5 版预览快速开赛流程。保持静态 WebGL 构建，不使用 WASM。微信小游戏暂不纳入此构建，待小红书流量验证后再单独评估运行时迁移与广告接入。

小红书发布 ZIP：`minitool/apex-velocity-xhs.zip`（当前 9.08 MB）；重新出包前先运行 `npm run build:minitool`，再用 ZIP_DEFLATED 打包 `minitool/dist/` 内的内容到压缩包根目录（`assets/` + `index.html`）。

小红书发布资料：名称「极速之巅」（4/14 字）；简介「漂移集气，氮气冲线」（9/14 字）；图标 [xhs-icon.png](./minitool/materials/xhs-icon.png)（512×512 PNG，赛车尾部正视剪影 + 尾翼/尾灯/赛道虚线，小尺寸可辨）；封面 [xhs-cover.png](./minitool/materials/xhs-cover.png)（900×1200 PNG，3:4，实机画面 + 标题排版）。素材可用 `python tools/ui/gen_xhs_materials.py` 重新生成（封面底图来自 `materials/.raw-sunset.png`，由 Playwright 以 `?hud=0&w=sunset&q=high&bot=1` 截取）。旧版素材在 `minitool/materials/legacy/`。

## 目录

- `src/sim/` 赛道几何、车辆动力学、AI、比赛规则（不依赖 DOM，可在 Node 里跑：`npm run simtest`）
- `src/render/` 渲染引擎、天空与天气、赛道世界、场景、车辆外观、特效
- `src/audio/` 程序化音频（引擎合成、音效、音乐）
- `src/ui/` 菜单与 HUD
- `minitool/` 小红书版独立入口、构建配置和发布产物
- `tools/` 资产生成脚本（Blender / Python）与自动化测试脚本
- `public/assets/` 模型、贴图、天空

## 素材来源

车辆、赛道设施、植被模型为本项目用脚本生成。以下素材来自 [Poly Haven](https://polyhaven.com)（CC0）：
天空 HDRI（kloppenheim_06_puresky、kloofendal_48d_partly_cloudy_puresky、overcast_soil_puresky、qwantani_moonrise_puresky），
地表贴图（asphalt_track、leafy_grass、rock_face_03、gravel_floor_02、forest_ground_04、coast_sand_01、concrete_floor_02），
以及环境资产包中的树皮贴图与岩石扫描（详见 `public/assets/env/manifest.json` 的 `credits`）。
