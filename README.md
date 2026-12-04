# Anormal VFX Pix — 白模四层可组合像素特效引擎与 AI 锻造工作室

**零外部依赖、纯 ES Module** 的程序化像素游戏特效（Pixel VFX）与同步程序化音效（DSP SFX）创作系统。  
采用**「色板 → 元素粒子 → 动态修饰 → 形态对象」**正交四层白模架构，内置可视化节点编排器 **VFX Studio**、多曲线/可旋转椭圆分镜画板、AI 文生特效管道与 Agent Skill。

---

## 特效展示 (Showcase)

### 程序化像素特效样例（原生像素渲染 + 同步 DSP 音效）

| 次元斩击 (Dimensional Slash) | 虚空黑洞 (Black Hole) | 仙侠万剑阵 (Xianxia Sword Array) |
| :---: | :---: | :---: |
| ![Dimensional Slash](docs/assets/dimensional_slash.gif) | ![Black Hole](docs/assets/black_hole.gif) | ![Xianxia Sword Array](docs/assets/xianxia_sword_array.gif) |

### VFX Studio 可视化工作室

**三栏节点编排与实时舞台预览**（支持纯特效 / 角色锚点预览、白模视图、序列帧与透明高清 MP4/PNG/WAV 一键导出）：

![VFX Studio Canvas](docs/assets/studio_canvas.png)

**多曲线 & 可旋转椭圆范围画板**（自由手绘 100% 平滑样条 + 稀疏锚点微调 + 中心拖拽旋转椭圆范围 + `Ctrl+Z` 撤销 + 文生特效 / 预设笔触双模式拆分）：

![Multi-Curve Sketch Studio](docs/assets/sketch_studio.png)

**右键画布文生特效节点**（按类型自动加载对应子 Skill + 静态安全门禁 + 3 帧沙箱验收 + 零刷新热加载 + 局部精准修改与一键撤销）：

![Text-to-VFX Popover](docs/assets/text_to_vfx.png)

---

## 核心特性

1. **正交四层白模渲染管线**
   - **形态对象 (Shape / Body / Ribbon / Projectile / Beam / Emitter)**：只负责 `128×128` 网格上的 `0..6` 阶白模亮度层级与 2D 速度场，零颜色耦合。
   - **动态修饰 (Trait)**：拖尾残影、边缘电弧、FBM 侵蚀、星芒闪光等可叠加后处理层。
   - **元素粒子 (Element)**：火、冰、雷、毒、虚空、圣光等物理微粒与声学材质。
   - **7 阶色板 (Palette)**：明度单调递增的 7 阶像素色板，一键换色即可将同一白模切换为任意元素风格。
2. **多曲线 & 范围分镜画板**
   - **自由手绘平滑纠正**：绘制中实时稳笔滤波，松手后自动去回钩、无收缩平滑并以 Catmull-Rom 样条渲染，支持选择模式下拖动稀疏锚点与 `Ctrl+Z` / `Cmd+Z` 多步撤销。
   - **圆 / 椭圆范围工具**：以圆心向外拖拽生成圆形（按住 `Shift`）或椭圆轮廓，支持中心平移、横纵半径缩放与自由角度旋转，专为地面法阵、冲击波、护盾等区域特效设计。
   - **双模式拆分**：**「文生特效」**模式将多条轨迹/范围坐标、时间帧与自然语言备注直接打包驱动 `body-design` + `audio-design` Skill；**「预设笔触」**模式直接渲染并保存为可复用形态预设。
3. **AI 文生特效 & 精准局部修改**
   - 支持 **本机 CLI**（`claude` / `codex` / `gemini`）与 **OpenAI 兼容 HTTP API** 双通道。
   - 支持 **快速 / 深度** 两档生成模式、可选联读 `audio-design` Skill 生成专属 `audioFx()` 程序化 DSP 音效。
   - 内置 `// @section` 代码区块索引与 `SEARCH/REPLACE` 局部补丁修改引擎，修改后自动备份支持一键撤销回退。
   - 所有生成代码均经静态安全扫描 + 独立 Node `worker_threads` 3 帧沙箱实跑验收，通过后零刷新热加载至节点库与画布。
4. **遥测驱动三层程序化音效 (DSP)**
   - 由视觉渲染帧自动输出 `impact / energy / headX / headY` 遥测曲线，实时烘焙 44.1kHz 立体声 WAV 音效，并在导出透明高清 MP4 时自动封装音画同步轨道。

---

## Quick Start

### 环境要求

- **Node.js >= 20**（项目核心引擎与工作室服务端零 npm 依赖，无需 `npm install`）
- **ffmpeg**（可选，仅导出 1024×1024 透明高清 MP4 时需要）
- **AI 生成通道**（可选，以下任选其一）：
  - 本机已安装并登录 `claude` / `codex` / `gemini` CLI；或
  - 在工作室弹窗设置中填写任意 OpenAI 兼容 API（Base URL / API Key / Model）。

### 启动 VFX Studio

```bash
git clone https://github.com/AlanUncommon/anormal-vfx-pix.git
cd anormal-vfx-pix
node vfx-studio/server.mjs
```

启动后浏览器访问：

```text
http://127.0.0.1:4180/app/
```

### 快速上手流程

1. **体验内置模板**：在左侧「工程文件」中打开任意 `.vfx.json`，右侧舞台即刻播放像素动画与同步音效。
2. **自由组合节点**：切换到左侧「节点库」，将任意「形态对象 / 动态修饰 / 元素粒子 / 色板」拖入画布并连线，实时预览换色与叠加效果。
3. **右键文生特效**：在画布空白处点击 **鼠标右键**（或点击底部输入框），选择生成类型并输入描述（如 `紫黑空间裂隙爆发`），自动生成并通过沙箱验收后直接热加载上画布。
4. **多曲线分镜生成主体**：在节点库点击 `+ 自定义形态（打开多曲线画板）`，绘制方向轨迹与椭圆范围、拖动底部时间轴编排先后帧、填写每条备注（如 `无数飞剑沿着这个方向汇聚`），点击 **AI 生成特效主体** 即可在画板内实时预览与试听。
5. **导出成品**：在右侧舞台面板点击导出 **PNG 序列帧图集**、**WAV 音效** 或 **1024×1024 透明高清 MP4**。

### SDK 命令行校验

```bash
node vfx-studio/sdk/cli/vfx.mjs validate --all
```

### 导出到我的世界（NetEase / 基岩版）

把任意 `.vfx.json` 离线转成资源包可直接加载的**翻转书粒子**（垂直条带图集 + `particles/*.particle.json` + WAV 音效 + `sound_definitions` 合并）：

```bash
# 单个特效 → 暂存目录
node vfx-studio/sdk/cli/vfx.mjs mc vfx-studio/sdk/templates/projectile_fireball.vfx.json out/mc --ns pixvfx --frame 64

# 整套模板批量导出（附带逐帧单图，供 Mesh / 旧版 effect 使用）
node vfx-studio/sdk/cli/vfx.mjs mc vfx-studio/sdk/templates out/mc --ns pixvfx --frame 64 --split

# 直接写进已存在的资源包根目录（增量合并，不覆盖其它条目）
node vfx-studio/sdk/cli/vfx.mjs mc <file.vfx.json> <忽略> --pack "F:\path\to\RP" --ns pixvfx
```

### 导出为 MC 3D 网格 + 着色器 + 5-Pass 后处理（RP + BP）

支持将任意 `.vfx.json`（含内置 3D 模板与原有 2D 像素工程）在 Studio 中以 **WebGL1 实时 3D MC 体素场景 + 深度接触光边（Contact Rim）+ 双相 Curl Flowmap + 5-Pass 深度后处理**预览（支持 `cone60` / `rupture` / `wave_crest` 等多种立体拓扑与原画保真双遍渲染），并一键导出为网易我的世界可直接集成的 **RP + BP（参数化 `poly_mesh` + ES100/ES300 GLSL + 5-Pass 后处理 + Python 2.7 ModSDK 运行时）**：

```bash
# 导出单个 3D 特效包（含 RP + BP + 自动 ES100/材质/Python 静态校验）
node vfx-studio/sdk/cli/vfx.mjs mc3d vfx-studio/sdk/templates/mc3d_molten_slash.vfx.json out/mc3d --ns pixvfx

# 批量导出全部模板为 3D RP + BP
node vfx-studio/sdk/cli/vfx.mjs mc3d vfx-studio/sdk/templates out/mc3d --ns pixvfx
```

命令会打印每个特效的 `identifier` 与 `/particle` 命令，进游戏即可直接验证。完整参数（`--anchor` 弹头对齐、`--size`、`--fps`、`--material`、`--max-frame`）与 3D 着色器/后处理架构详见 [vfx-studio/docs/minecraft-bridge.md](vfx-studio/docs/minecraft-bridge.md)。

---

## 目录结构

```text
.
├── vfx-studio/                     # VFX Studio 工作室与核心零依赖引擎
│   ├── server.mjs                  # 本地 HTTP + 文件系统 + AI 生成 + MP4 导出服务
│   ├── ai/                         # AI 文生特效管道、代码区块索引与 3 帧沙箱 Worker
│   ├── app/                        # 前端可视化节点画布、多曲线画板、舞台预览与 Web Worker
│   ├── sdk/                        # 零依赖纯 ESM 四层像素特效与 DSP 音效 SDK
│   │   ├── core/                   # IndexSurface、贝塞尔/样条、管线、合成器、自定义形态引擎
│   │   ├── assets/                 # 内置色板、元素粒子、动态修饰、条带笔触与爆发主体
│   │   ├── audio/                  # 遥测驱动三层程序化 DSP 音频合成引擎
│   │   ├── templates/              # 14 套内置战斗特效工程模板
│   │   └── cli/                    # CLI 批量校验、渲染与 MC 资源包导出工具
│   └── docs/                       # 像素特效设计原则 + Minecraft 桥接文档
├── .agents/skills/                 # AI 锻造配套子 Skill（body/texture/trait/element/audio-design）
└── docs/assets/                    # README 展示用动图与界面截图
```

---

## License

MIT
