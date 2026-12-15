# 产品命名方案（Branding Proposal）

> 状态：已执行（2026-12-03）  
> 日期：2026-12-03  
> 适用项目：本地 LLM 部署 / 推理管理桌面应用（Windows 首发，后续 macOS / Linux）

---

## 1. 结论先行

| 项目 | 建议 |
| --- | --- |
| **推荐名称** | **InferHearth** |
| **中文名** | **炉边** |
| **一句话定位** | 开源、本地优先的 LLM 部署与推理管理台 |
| **核心 Slogan** | Local AI, by your hearth. / 本地推理，就在炉边。 |
| **主域名** | `inferhearth.com`（已核查：可注册） |
| **备选名称** | ModelHollow / 模谷；InferStead / 推庄 |
| **不建议继续使用** | InferDeck（已被同领域开源项目占用） |

---

## 2. 为什么必须重新命名

### 2.1 `InferDeck` 存在直接撞名

现有开源项目 **`davidtaylor6130/InferDeck`** 与本产品定位高度重合：

- 本地 LLM 推理引擎
- 基于 `llama.cpp`
- 提供 OpenAI 兼容 API
- 自带 React Dashboard
- MIT License

这意味着继续使用 `InferDeck` 会带来：

1. 搜索结果被同名项目分流，用户难以判断哪个才是你的产品；
2. 容易被误认为对方的 fork、改名版或附属项目；
3. GitHub 仓库、域名、安装包、文档等品牌资产难以建立；
4. 后续做官网和下载页时，SEO 与口碑都会被稀释。

**结论：如果产品尚未大规模发布，现在是最适合改名的时机。**

### 2.2 当前目录名 `Locus` 也不建议

`Locus` 语义很好（拉丁语“地方”，天然契合 local / 本地），但已被大量占用：

- GitHub 用户、npm 包均存在；
- `.com`、`.dev`、`.ai` 均已被注册；
- 已有 Locus Robotics、Locus.sh 等不同领域品牌。

如果坚持使用，只能加限定词（如 `LocusKit`、`Locus AI`），品牌辨识度会被削弱，不建议作为主品牌。

---

## 3. 命名原则

一个适合本产品的名字，应同时满足：

1. **语义契合**：能联想到“本地、私有、可控、部署、服务”中的至少两个。
2. **不绑定实现**：不能绑定 `llama.cpp`、GGUF、Windows，否则后续扩展 runtime / 系统时会被名字限制。
3. **易读易拼**：英文 2–4 个音节，中文 2–3 个字，口头传播不费力。
4. **可注册**：`.com` 优先，至少 `.dev` / `.ai` 可用；GitHub、npm、社交媒体尽量干净。
5. **开源气质**：专业、克制、有温度，不浮夸、不碰瓷大厂。
6. **中英双语都成立**：中文名不是英文名的生硬音译，而是能独立成立的品牌。

---

## 4. 推荐名称：InferHearth / 炉边

### 4.1 含义

- **Infer**：推理，直接点明产品能力。
- **Hearth**：壁炉、炉边，西方文化中“家”的象征，代表温暖、私密、归属感。
- **InferHearth** = 把推理放回自己的炉边，即“在自己的机器上，安安静静地跑模型”。

### 4.2 为什么适合这个产品

| 维度 | 契合点 |
| --- | --- |
| 本地 / 私有 | “炉边”天然意味着家里、身边、不外出 |
| 部署 / 服务 | 炉火需要被照看、被管理，和进程管理、监控的意象一致 |
| 开源气质 | 温暖、平实，不像营销味很重的 AI 产品名 |
| 跨平台 | 不绑定 Windows、不绑定 llama.cpp |
| 中文品牌 | “炉边”两个字独立成立，温暖、好记、有画面感 |
| 官网叙事 | 容易做视觉：炉火、暖光、暗色背景、ASCII 火焰、终端窗口 |

### 4.3 可用性核查

| 渠道 | 状态 |
| --- | --- |
| `inferhearth.com` | **可注册**（RDAP 404） |
| GitHub 用户 / 组织名 | 可用（API 404） |
| npm 包名 | 可用（404） |
| 公开网页搜索 | 未发现同名 AI 产品 |
| `.dev` / `.ai` | 未发现占用，建议注册时一并确认并防御性购买 |

> 注：域名与商标状态会变化，正式发布前建议再通过注册商和商标数据库复核。

### 4.4 品牌文案

**英文**

- 主 Slogan：`Local AI, by your hearth.`
- 副 Slogan：`Your models. Your machine. Your rules.`
- 产品描述：`An open-source desktop app for running, serving and monitoring local LLMs — no cloud, no command line.`

**中文**

- 主 Slogan：`本地推理，就在炉边。`
- 副 Slogan：`模型在你手里，数据留在家里。`
- 产品描述：`开源、本地优先的大模型部署与推理管理台。支持 Windows，macOS / Linux 在路上。`

### 4.5 视觉方向（供官网 / Logo 使用）

- **关键词**：炉火、暖光、深夜工作台、安静、可靠。
- **主色**：暖琥珀 `#F5A524` / 余烬橙 `#E8590C`。
- **背景**：深炭黑 `#070B10`（与现有 App 暗色主题一致）。
- **辅助色**：灰白 `#E6E8EB`、冷灰 `#8B949E`。
- **Logo 概念**：一个极简的火焰 / 炉膛轮廓，内部是电路节点或 `>_` 终端符号；或直接用 `IH` 字母组合成炉火形状。
- **字体**：英文用 Inter / Geist；中文用思源黑体 / HarmonyOS Sans。

### 4.6 风险与应对

| 风险 | 应对 |
| --- | --- |
| `InferHearth` 偏长（11 个字母） | 官网、安装包、GitHub 仓库都可正常使用；日常简称可用 `Hearth`（仅内部/社区昵称，不作为主商标） |
| `hearth` 是文学化词汇 | 中文名“炉边”补足画面感；Slogan 直接解释 |
| 与壁炉、家居品牌潜在混淆 | 限定在“AI / 软件”类别，正式发布前做一次商标检索 |

---

## 5. 备选方案

### 5.1 ModelHollow / 模谷

- **含义**：山间的小谷地、安静隐蔽之处；模型安身的本地山谷。
- **英文 Slogan**：`A quiet hollow for local models.`
- **中文 Slogan**：`让模型，住进自己的山谷。`
- **可用性**：`modelhollow.com` 可注册；GitHub、npm 均可用；未发现同名 AI 产品。
- **优点**：画面感强，独特，容易做视觉。
- **缺点**：`hollow` 有“空心的”负面联想；中文“模谷”稍显常规。

### 5.2 InferStead / 推庄

- **含义**：`stead` 是“地方、家园”（homestead）；同时谐音 `instead`，暗含“infer instead（不去云端，在本地推理）”。
- **英文 Slogan**：`Infer locally, instead.`
- **中文 Slogan**：`不去云端，在自家推理。`
- **可用性**：`inferstead.com` 可注册；GitHub、npm 均可用；未发现同名 AI 产品。
- **优点**：双关巧妙，极客感强。
- **缺点**：`InferStead` 容易被看成 `instead` 的拼写错误；中文“推庄”不够自然。

---

## 6. 已排除的名称

| 名称 | 排除原因 |
| --- | --- |
| **InferDeck** | 已被 `davidtaylor6130/InferDeck` 占用，且为同领域开源项目 |
| **Locus** | GitHub / npm / `.com` / `.dev` / `.ai` 均被占用；有多个同名品牌 |
| **ModelStead** | 已有 `themodelstead.com` 本地 AI 产品 |
| **Locanda** | 已有 `locanda.ai` AI 品牌 |
| **Modelry** | 已有 `modelry.ai` 3D 建模平台 |
| **Modelvisor** | 已有 `modelvisor.com` 及 Modelvisor LLC |
| **Infervisor** | 已有 `infervisor.ai` 推理平台（同领域） |
| **InferKeep** | 已有 `inferkeep.com` API 网关 |
| **InferLoom** | 已有 `inferloom.com` AI 视频产品 |
| **ModelHaus** | `.com` 已占用；存在同名时尚/模型品牌 |
| **Modelwright** | 已有 `modelwright.co` 金融建模公司 |
| **Hearth** | GitHub / npm / `.com` 均被占用 |
| **LlamaDeck** | `.com` 可用，但绑定 llama.cpp，不利于后续多 runtime / 多系统 |
| **Autarky / Uncloud / Terrarium / Larder** | 语义不错，但均已被现有产品或项目占用 |

---

## 7. 官网信息架构

### 7.1 技术选型建议

- **Astro**（推荐）：静态生成、加载快、SEO 好，适合开源产品官网；交互部分可用 React island。
- 或 **Vite + React**：与现有前端技术栈一致，适合后续复用组件。
- 托管：Cloudflare Pages / GitHub Pages / Vercel 均可。
- 分析：Plausible / Umami（隐私友好），或先不接。

### 7.2 页面结构

```text
/                 首页（Hero + 下载 CTA + 特性 + 截图 + 快速开始 + FAQ）
/download         下载页（Windows 安装包、版本、SHA-256、系统要求、Release Notes）
/docs             文档入口（可跳转 GitHub docs 或独立文档站）
/roadmap          路线图（macOS / Linux / 多 runtime）
/changelog        版本更新记录
/about            开源说明、License、贡献者
```

### 7.3 首页模块（从上到下）

1. **Hero**
   - 品牌名 + 一句话定位
   - 主按钮：`Download for Windows`
   - 次按钮：`View on GitHub`
   - 右侧：App 截图 / 终端 + 模型运行状态的可视化
2. **Why local**
   - 隐私：数据不出本机
   - 成本：没有按 token 计费
   - 可控：模型、端口、API Key 都在自己手里
3. **Features**
   - 模型库（GGUF 扫描 / 分片识别）
   - 可视化部署（chat / embedding / rerank）
   - 实时监控（CPU / RAM / GPU / VRAM）
   - 内置聊天与 API 测试
   - OpenAI 兼容 API
   - 多服务并发、日志、健康检查
4. **Screenshots**
   - Overview / Models / Deployments / Chat 四张主图
5. **Quick start**
   - 下载安装 → 放入 GGUF → 扫描 → 启动 → 开始对话
6. **Roadmap**
   - Windows x64（已支持）
   - macOS（计划）
   - Linux（计划）
   - 更多 runtime（计划）
7. **FAQ**
   - 是否需要显卡？
   - 是否上传数据？
   - 支持哪些模型格式？
   - 是否免费 / 开源协议？
   - 如何参与贡献？
8. **Footer**
   - GitHub / Docs / License / Changelog / 社区

### 7.4 下载页要点

- 自动识别用户系统，默认高亮对应安装包。
- 展示：版本号、文件大小、发布日期、SHA-256。
- 主下载源用 GitHub Releases，官网只做跳转/镜像，避免自己承担大文件带宽。
- 明确系统要求：Windows 10/11 x64、WebView2、内存/显存建议。
- 提供 `All releases` 和 `Verify checksum` 说明。
- 后续 macOS / Linux 用同一页面按平台切换。

### 7.5 SEO / 分享

- Title：`InferHearth — Run local LLMs on Windows`
- Description：`Open-source desktop app to deploy, serve and monitor local GGUF models with llama.cpp. No cloud, no command line.`
- OG 图：暗色背景 + 炉火暖光 + 产品截图。
- JSON-LD：`SoftwareApplication`（name、OS、license、downloadUrl、version）。
- 社交预览：GitHub 仓库 + 官网互相链接。

---

## 8. 改名落地清单

> 建议在正式公开发布前完成；如果已有用户，需要额外的数据迁移与兼容层。

### 8.1 代码与配置

- [x] `package.json`：`name`、`description`
- [x] `src-tauri/tauri.conf.json`：
  - `productName` → `InferHearth`
  - `identifier` → `io.inferhearth.desktop`
  - 窗口 `title`
  - `shortDescription` / `longDescription` / `copyright`
- [x] `src-tauri/Cargo.toml`：`name`、`[lib] name`、`description`、`authors`
- [x] `README.md`、`docs/*.md`、`THIRD_PARTY_LICENSES.md` 中的品牌名
- [x] `src/i18n/` 英文 / 中文词典
- [x] Tray tooltip / 菜单 / 对话框文案
- [x] 安装包输出文件名与 NSIS 显示名（重新构建后生效）
- [x] 桌面端图标与 Logo 资源（已用官网火焰 Logo 生成 Tauri 图标，并替换侧栏/关于页品牌图标）

### 8.2 数据与命名（不兼容旧名称）

- [x] 数据目录：`%LOCALAPPDATA%\InferHearth`
- [x] SQLite：`database/inferhearth.db`
- [x] 进程别名：`inferhearth-<model-slug>`（`inferhearth-` 前缀用于识别自有进程）
- [x] API 模型别名：`inferhearth-<model-slug>`
- [x] API Key 前缀：`sk-inferhearth-`
- [x] 运行时环境变量：`INFERHEARTH_RUNTIME_DIR`
- 说明：按最终决策不保留旧名称兼容；不读取旧目录、旧数据库、旧别名或旧环境变量。

### 8.3 品牌与渠道

- [ ] 注册 `inferhearth.com`（建议同时拿下 `.dev` / `.ai`）
- [x] GitHub 仓库：`https://github.com/SkyeYu785/InferHearth`
- [ ] npm scope：`@inferhearth/*`（如需发布包）
- [ ] X / Mastodon / Bilibili / 微信公众号等社交账号
- [x] 官网、下载页（`website/`，含 GitHub Pages 工作流）
- [ ] 商标检索（中国 CNIPA + 主要目标市场）

---

## 9. 决策建议

- 本项目按全新名称发布：**InferHearth / 炉边**。
- 不保留旧名称兼容；旧版本用户如需保留数据，需要自行迁移。
- 官网、下载页、安装包与仓库统一使用新名称。
- **推荐路径：InferHearth / 炉边 + `inferhearth.com`。**

---

## 10. 执行结果（2026-12-03）

- 应用、Cargo 包、Tauri 标识符、窗口标题、托盘、i18n、文档与安装包名称已统一为
  **InferHearth**；中文界面使用 **炉边**。
- 不保留旧名称兼容；数据目录、数据库、进程别名、API Key 前缀与运行时环境变量均为
  `inferhearth`。
- API 模型别名与新建 API Key 前缀为 `inferhearth-` / `sk-inferhearth-`。
- 官网位于 `website/`，包含英文/中文首页、下载页、响应式布局、系统检测与 GitHub Pages
  工作流；仓库地址为 `https://github.com/SkyeYu785/InferHearth`。
- 验证结果：`pnpm check` 通过；`pnpm build` 通过；`cargo test` 18 项通过；
  Lighthouse（首页 / 下载页 / 中文页）Accessibility / Best Practices / SEO 均为 100。
- 安装包已重新构建；构建产物不随仓库提交，推送 `v*` 标签后由 CI 构建并发布到 GitHub Releases。
- 待办：注册域名、代码签名、部署官网、发布安装包。
