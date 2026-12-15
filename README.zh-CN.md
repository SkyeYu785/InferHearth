# InferHearth 炉边

**面向 Windows 与 Apple Silicon macOS 的本地大模型部署平台 —— 不用命令行也能用上
llama.cpp。**

[English](README.md) | **简体中文**

InferHearth（炉边）是一个 Tauri 2 桌面应用：自动发现本地 GGUF 模型，用可视化表单配置并
启动内置的 `llama-server` 进程，实时监控运行状态，对外提供 OpenAI 兼容 API，并内置流式
对话客户端。

![status](https://img.shields.io/badge/platform-Windows%2010%2F11%20x64%20%7C%20macOS%20Apple%20Silicon-0078D4)
![tauri](https://img.shields.io/badge/Tauri-2-24C8DB)
![runtime](https://img.shields.io/badge/llama.cpp-b13098-55F0C7)
![license](https://img.shields.io/badge/license-MIT-green)
![github](https://img.shields.io/badge/github-SkyeYu785%2FInferHearth-181717)

> 仓库：[SkyeYu785/InferHearth](https://github.com/SkyeYu785/InferHearth)
> · 官网：[skyeu785.github.io/InferHearth](https://skyeu785.github.io/InferHearth/zh.html)

## 下载

安装包发布在 [GitHub Releases](https://github.com/SkyeYu785/InferHearth/releases/latest)：

| 平台 | 安装包 | 体积 | 内置运行时 |
| --- | --- | --- | --- |
| Windows 10/11 x64 | `InferHearth_1.1.0_x64-setup.exe` | 约 595 MiB | CPU、CUDA 13.5、Vulkan |
| macOS 11+ Apple Silicon | `InferHearth_1.1.0_aarch64.dmg` | 约 17 MiB | Metal、CPU |

安装包内含运行时与第三方许可证文件，但**不包含模型权重**：InferHearth 管理的是你磁盘上已有的
GGUF 文件。macOS 版本仅做 ad-hoc 签名，首次启动请**右键 → 打开**；详见
[故障排查](docs/troubleshooting.md)。

## 1.1 版本包含什么

- **内置 llama.cpp 运行时** —— 固定使用 **b13098**：Windows x64 提供 CPU、CUDA 13.5 与
  Vulkan 三个版本，macOS 提供 arm64 通用版本（Metal 后端）。只安装 `llama-server` 所需的
  文件，省略了命令行工具与 RPC 后端。
- **模型库** —— 扫描 `%LOCALAPPDATA%\InferHearth\models`（Windows）或
  `~/Library/Application Support/InferHearth/models`（macOS），识别单文件与多分片 GGUF
  模型，解析 GGUF 头部与元数据，并正确合并分片。
- **对话 / 向量化 / 重排序三类推理服务** —— 每个推理服务可选择 `chat`、`embedding` 或
  `rerank`，启动时带上对应的 `--embeddings` / `--reranking` 参数。对话的上下文长度可配置，
  向量化与重排序的上下文由模型 GGUF 决定。
- **多实例并行** —— 每个运行实例都有独立的端口、日志、进程、API 密钥与监控数据；新建推理
  服务时自动选择空闲端口。
- **推理服务配置** —— 可视化配置 llama-server：模型、服务类型、CPU/CUDA/Vulkan/Metal
  运行时、监听地址、端口、上下文长度、GPU 层数、线程数、批大小、Flash Attention、
  KV cache 类型与位置、API 密钥。开启 API 密钥认证会自动生成强随机密钥，可在
  不重启服务的情况下从详情页复制。
- **真实的进程管理** —— 启动、停止、重启、stdout/stderr 采集、按会话分文件记录日志、PID
  跟踪、崩溃处理与孤儿进程清理。Windows 上每个运行实例都会加入 Job Object，因此即使应用
  崩溃或被强杀，进程也会被操作系统回收。
- **健康检查** —— 轮询 `GET /health`；只有服务响应成功、并且启动探针证明它确实能提供对应
  能力（对话服务发一个 token，向量化/重排序服务发一次真实请求）之后，状态才会变为
  **运行中**。对话探针很关键：llama.cpp 在预热计算失败后仍会继续对外服务，直到收到第一个
  真实请求才报错。上下文长度通过 `/props` 读取实际值。
- **监控** —— CPU/内存来自操作系统。Windows 上，NVIDIA 显卡的 GPU 利用率与显存来自
  `nvidia-smi`，Intel/AMD 显卡（含核显）来自任务管理器同源的 Windows GPU 性能计数器；核显
  上报共享内存工作集，因为其专用显存占用接近零。驱动提供时使用进程级显存，否则使用整卡显存
  加系统内存。无法测量的指标显示为 **N/A**，绝不编造。macOS 通过 `ioreg` 从 AGX 驱动读取
  整卡 GPU 利用率与统一内存占用，并对最后一次非零采样保持约 6 秒以避免 0%/峰值抖动；
  不提供进程级 GPU 归因。
- **对话** —— 通过 Rust 侧代理流式调用 `/v1/chat/completions`，支持停止生成、单次请求的
  推理开关、输出长度上限、上下文窗口指示、首 token 延迟与实测吞吐。
- **向量化 / 重排序测试面板** —— 直接调用 `/v1/embeddings` 与 `/rerank`，查看向量维度与
  相关度排序。向量维度从 GGUF 元数据读取，首次请求前就能在服务卡片/详情页看到。启动探针
  会在服务标记为运行中之前验证端点可用。
- **单实例** —— 再次启动 InferHearth 只会聚焦已有窗口，不会产生第二个后端或重复服务。
- **托盘与关闭行为** —— 首次关闭时询问「最小化到托盘」还是「退出」；勾选「记住我的选择」
  后长期生效，设置里可随时切换 询问 / 托盘 / 退出。有服务在运行时关闭会显示服务数量并二次
  确认。托盘菜单文案跟随应用语言。
- **安全** —— API 密钥使用 Windows DPAPI，或 macOS 登录钥匙串中的随机密钥做 AES-256-GCM
  加密存储；密钥通过一个短期文件交给 llama-server，不出现于进程命令行或日志中。
- **双语界面** —— 简体中文与英文，深浅色主题。

## 隐私与离线

- **没有账号、没有遥测、没有云端。** InferHearth 不会上传使用数据、崩溃报告或模型信息。
- **不发起外部网络请求。** 应用只与它自己启动的本地 `llama-server` 通信；固定版本的运行时
  压缩包由构建脚本（`pnpm runtime:fetch*`）下载，与已安装的应用无关。
- **数据不外流**，除非你主动把服务绑定到 `0.0.0.0`（应用会给出警告），或用你自己的客户端
  连接外部主机。
- **仅本地存储** —— 模型、配置、密钥、日志与 SQLite 数据库都保存在平台数据目录下；卸载
  不会删除你的 GGUF 文件。
- **不提供模型下载** —— GGUF 文件由你自己提供。

## 界面

| 界面 | 用途 |
| --- | --- |
| 概览 | 硬件信息、模型统计、运行中的实例、快捷操作 |
| 模型 | 搜索、筛选、查看、定位与删除 GGUF 模型 |
| 推理服务 | 创建 / 启动 / 停止 / 重启对话、向量化与重排序服务 |
| 推理服务详情 | 实时状态、监控、API 地址、对话或接口测试面板、日志 |
| 设置 | 模型目录、运行时校验、服务默认值、语言与主题 |

![概览 —— 硬件信息、运行中的实例与模型库](docs/screenshots/01-overview.zh.png)

| | |
| --- | --- |
| ![模型](docs/screenshots/02-models.zh.png) | ![推理服务](docs/screenshots/03-deployments.zh.png) |
| ![新建推理服务](docs/screenshots/05-deployment-new.zh.png) | ![推理服务详情](docs/screenshots/04-deployment-detail.zh.png) |
| ![对话](docs/screenshots/06-deployment-chat.zh.png) | ![向量化测试](docs/screenshots/07-embedding-test.zh.png) |
| ![日志](docs/screenshots/09-deployment-logs.zh.png) | ![设置](docs/screenshots/10-settings.zh.png) |
| ![模型详情](docs/screenshots/11-model-detail.zh.png) | |

更多截图（含模型元数据）见 [`docs/screenshots/`](docs/screenshots)；英文界面截图不带语言后缀。

## 环境要求

Windows：

- Windows 10/11 x64
- [WebView2 运行时](https://developer.microsoft.com/microsoft-edge/webview2/)（当前
  Windows 10/11 已内置）
- 开发环境：Node.js 20+、pnpm 10+、Rust 1.80+、Visual Studio Build Tools 的
  **使用 C++ 的桌面开发**工作负载

macOS：

- macOS 11 Big Sur 或更新版本
- Apple Silicon（M1/M2/M3/M4 及更新）；不支持 Intel Mac
- 开发环境：Xcode Command Line Tools、Node.js 20+、pnpm 10+、Rust 1.80+
  （`rustup target add aarch64-apple-darwin`）

运行时不需要 Python、Docker 或额外的 Node 后端。

### 显卡厂商与机型

| 厂商 | 示例 | 内置加速 |
| --- | --- | --- |
| NVIDIA | GeForce RTX 50/40/30、RTX 20、GTX 16 | CUDA 13.5（驱动 R580+）、Vulkan |
| AMD | Radeon RX、Radeon Pro、锐龙 APU 核显 | Vulkan（不内置 ROCm） |
| Intel | UHD/Iris Xe 核显、Arc A/B 独显 | Vulkan（不内置 SYCL） |
| 其他 | Microsoft 基本显示适配器、远程桌面显示 | CPU 运行时 |
| Apple | M1/M2/M3/M4（全部 Apple Silicon Mac） | Metal（llama.cpp Metal 后端） |

Windows 上，InferHearth 通过 `nvidia-smi` 与 Windows WMI 枚举所有适配器，尽可能标注
集成/独立/未知类型，并判断主机是笔记本、台式机还是迷你主机。AMD 与 Intel 适配器（含核显）
的 GPU 利用率与占用内存来自 Windows GPU 性能计数器，因此硬件面板与实例监控无需
`nvidia-smi` 也能显示实时数据。NVIDIA 优先使用 CUDA；AMD 与 Intel 使用内置的 Vulkan
版本，该版本同样覆盖驱动过旧、无法使用 CUDA 13.5 的 NVIDIA 机器。检测不到可用 GPU 后端时，
推理服务使用 CPU 运行时。
macOS 上，InferHearth 会显示 Apple GPU、Metal 家族、整卡 GPU 利用率与统一内存，硬件面板
因此显示真实负载而不是 **N/A**。Metal 运行时可用时，默认选中 Metal。

### NVIDIA 显卡支持

内置的 CUDA 13.5 运行时要求 **NVIDIA 驱动 R580 或更新**。R580 是 CUDA 13.x 的硬性下限，
运行时本身并不要求 R620 分支。固定版本的构建包含以下架构的原生内核：

| 显卡系列 | 计算能力 | 驱动 R580–R615 | 驱动 R620+ |
| --- | --- | --- | --- |
| GeForce RTX 50（Blackwell） | 12.0 / 12.1 | CUDA（原生） | CUDA |
| GeForce RTX 40（Ada） | 8.9 | CUDA（原生） | CUDA |
| GeForce RTX 30（Ampere） | 8.6 | CUDA（原生） | CUDA |
| GeForce RTX 20 / GTX 16（Turing） | 7.5 | 建议 Vulkan* | CUDA（PTX） |
| GeForce GTX 10（Pascal）及更早 | ≤ 6.1 | Vulkan / CPU** | Vulkan / CPU** |
| 数据中心 A100 / H100 | 8.0 / 9.0 | 建议 CPU* | CUDA（PTX） |

\* 这些架构在固定的 `ggml-cuda.dll` 中没有原生 SASS，只能通过 PTX JIT 运行，而 CUDA 13.5
的 PTX ISA 要求 R620 或更新。详见 [GPU 兼容性](docs/gpu-compatibility.md)。

\** CUDA 13 已放弃 Maxwell、Pascal 与 Volta。驱动支持 Vulkan 1.2+ 设备时请使用 Vulkan
运行时，否则使用 CPU 运行时。

NVIDIA Optimus 笔记本会使用其独立 NVIDIA 显卡，适用上表。Intel/AMD 核显、Intel Arc 与
AMD Radeon 独显使用 Vulkan 运行时。当没有 NVIDIA 显卡、驱动低于 R580，或架构需要
R620+ 时，InferHearth 会禁用 CUDA 选项并给出明确原因。

## 快速上手

1. 安装并启动 InferHearth。
2. 打开**设置**查看模型目录，或将其指向存放 GGUF 文件的文件夹。
3. 把一个或多个 `.gguf` 文件放入该目录，在**模型**界面点击**扫描模型**。
4. 打开**推理服务**，选择模型、服务类型与运行时，点击**启动**。
5. 状态变为**运行中**后，可使用内置对话面板，或调用详情页显示的 API 地址。

首次启动会创建：

```text
Windows: %LOCALAPPDATA%\InferHearth\
macOS:   ~/Library/Application Support/InferHearth/
  models/        <- 把 .gguf 文件放在这里
  configs/
  logs/
    deployments/
  cache/
  database/inferhearth.db
```

逐屏操作说明见[用户指南](docs/user-guide.md)。

## 使用 API

推理服务运行后，InferHearth 会对外提供一个地址与模型别名，两者都显示在推理服务详情页。
请求里的 `model` 值就是这个别名，由模型文件名派生（例如 `inferhearth-qwen2-5-7b-instruct`），
也可通过 `GET /v1/models` 获取。

### 对话

```powershell
curl http://127.0.0.1:8080/v1/chat/completions `
  -H "Content-Type: application/json" `
  -d '{"model":"inferhearth-<model-slug>","messages":[{"role":"user","content":"你好！"}]}'
```

### 向量化

```powershell
curl http://127.0.0.1:8080/v1/embeddings `
  -H "Content-Type: application/json" `
  -d '{"model":"inferhearth-<model-slug>","input":"你好，InferHearth"}'
```

### 重排序

```powershell
curl http://127.0.0.1:8080/rerank `
  -H "Content-Type: application/json" `
  -d '{"query":"什么是机器学习？","documents":["机器是物理设备。","机器学习从数据中学习。"]}'
```

若开启了 API 密钥认证，请追加请求头：

```text
-H "Authorization: Bearer <你的密钥>"
```

完整端点、流式响应、错误结构与 SDK 示例见 [API 参考](docs/api.md)（英文）。

## 客户端接入

InferHearth 提供 OpenAI 风格的 HTTP 接口，任何支持自定义 Base URL 的客户端都能接入，
应用侧无需额外配置。

| 客户端 | 配置方式 |
| --- | --- |
| OpenAI Python SDK | `OpenAI(base_url="http://127.0.0.1:8080/v1", api_key="<密钥或任意字符串>")` |
| OpenAI JS SDK | `new OpenAI({ baseURL: "http://127.0.0.1:8080/v1", apiKey: "<密钥或任意字符串>" })` |
| LangChain / LlamaIndex | 将 OpenAI 兼容的对话模型指向同一 Base URL |
| AnythingLLM、Open WebUI、LibreChat 等 | 选择自定义 OpenAI 兼容服务商 |
| curl / 其他 HTTP 工具 | 直接调用端点（见上） |

向量化与重排序服务分别提供 `/v1/embeddings` 与 `/rerank`，不能与对话端点混用。请求与响应
格式详见 [API 参考](docs/api.md)。

## 项目结构

```text
src/                         React 19 + TypeScript 界面
  app/                       路由与 Zustand store
  components/                布局、通用组件、模型/推理服务组件
  pages/                     概览、模型、推理服务、设置
  services/                  类型化的 Tauri 命令封装
  i18n/                      中英文文案
src-tauri/
  src/commands/              Tauri IPC 命令
  src/core/                  硬件、GGUF、模型、运行时、进程、部署、监控、对话与安全模块
  src/database/              SQLite 结构与查询
  resources/runtime/llama.cpp/  内置 CPU/CUDA/Vulkan/Metal 运行时与清单
  tauri.macos.conf.json        macOS DMG 打包配置
  Entitlements.plist           内置动态库所需的加固运行时权限
docs/                        架构、开发、API、用户指南、测试文档
scripts/fetch-runtime.ps1    校验版 Windows 运行时下载脚本
scripts/fetch-runtime-macos.sh  校验版 macOS arm64 运行时下载脚本
scripts/build-dmg-macos.sh   可在无头环境运行的 macOS .app + DMG 打包脚本
website/                     官方网站（中英文落地页 + 下载页）
```

## 开发

```powershell
# Windows
pnpm install
pnpm runtime:fetch      # 下载固定版本的 CPU、CUDA 与 Vulkan 运行时
pnpm tauri dev
```

```bash
# macOS（Apple Silicon）
pnpm install
pnpm runtime:fetch:macos   # 下载固定版本的 macOS arm64 Metal 运行时，安装后约 30 MiB
pnpm tauri dev
```

`pnpm check` 做类型检查，`pnpm test:rust` 运行 Rust 单元测试。工具链、调试方式与数据目录
见[开发文档](docs/development.md)。

## 构建安装包

Windows：

```powershell
pnpm runtime:fetch      # 固定版本的运行时压缩包
pnpm test:rust          # 单元测试
pnpm build              # TypeScript + Vite 生产构建
pnpm tauri build        # NSIS 安装包
```

产物：

```text
src-tauri\target\release\bundle\nsis\InferHearth_1.1.0_x64-setup.exe
```

Windows 安装包按当前用户安装，不会请求管理员权限。默认安装到
`%LOCALAPPDATA%\InferHearth`；自定义目录必须对当前用户可写，否则文件复制步骤会失败。
安装界面跟随系统语言，应用语言在 设置 → 语言 中修改。安装包没有许可证页面：`LICENSE`
与 `THIRD_PARTY_LICENSES.md` 会随应用安装，可在 设置 → 许可证 中查看。

macOS（Apple Silicon）：

```bash
pnpm runtime:fetch:macos
pnpm test:rust
pnpm build:macos
```

产物：

```text
src-tauri/target/release/bundle/dmg/InferHearth_1.1.0_aarch64.dmg
```

`pnpm build:macos` 会构建 `InferHearth.app`、做 ad-hoc 签名（或使用
`APPLE_SIGNING_IDENTITY`），并用 `hdiutil` 生成 DMG，因此在无头/CI Mac 上也能运行。
`tauri.macos.conf.json` 提供打包元数据与权限配置。除非设置了 `APPLE_SIGNING_IDENTITY`
（对外分发还需公证凭据），否则 DMG 处于未签名状态；签名说明见
[运行时打包](docs/runtime-packaging.md)。

安装包内含运行时与第三方许可证文件，**不包含**模型权重。构建产物不进入仓库：推送 `v*`
标签后，CI 会构建 Windows 与 macOS 安装包并自动发布到 GitHub Releases
（[`release.yml`](.github/workflows/release.yml)）。标签必须与 `package.json`、`Cargo.toml`
和 `tauri.conf.json` 中的版本一致。

`THIRD_PARTY_LICENSES.md` 收录了所有 Rust crate 与前端生产依赖的完整许可证文本，并在
设置 → 许可证 中展示。依赖变化后用 `pnpm licenses:generate` 重新生成；Rust 部分需要先
`cargo install cargo-about --locked --features cli`。

## 安全说明

- llama-server 默认只监听 `127.0.0.1`；选择 `0.0.0.0` 时会显示警告。
- 开启认证时会自动生成 API 密钥，使用 Windows DPAPI 或 macOS 钥匙串支持的 AES-256-GCM
  加密存储，且不会出现在常规的推理服务数据中。「复制 API 密钥」是显式操作，仅解密到剪贴板。
- 所有文件系统与进程操作都通过 Rust 命令完成，前端没有 shell 或原始文件系统权限。
- 只有命令行中带有 InferHearth 唯一标记 `--alias inferhearth-<slug>` 的进程才会被纳入孤儿
  清理。

安全漏洞请通过 GitHub Security Advisories 私下报告，详见 [SECURITY.md](SECURITY.md)。

## 常见问题

**InferHearth 会下载模型吗？**
不会。它只扫描你指定的目录，管理你放进去的 GGUF 文件。

**需要联网吗？**
不需要。已安装的应用不发起外部请求；运行时压缩包只在开发/构建阶段下载。

**可以同时运行多个模型吗？**
可以。每个推理服务都是独立进程，拥有自己的端口、日志与 API 密钥，上限取决于机器的
内存与显存。

**支持哪些量化格式？**
内置 llama.cpp 能加载的任意 GGUF。多分片模型会自动合并；缺少分片时模型会被标记为
**不完整**并禁止启动。

**Windows 提示 SmartScreen 警告怎么办？**
安装包尚未做代码签名。选择**更多信息 → 仍要运行**，或自行从源码构建。macOS 首次启动
请使用**右键 → 打开**。

**端口被占用怎么办？**
换一个端口（1024–65535）；新建推理服务会自动选择空闲端口。

**日志在哪里？**
平台数据目录下的 `logs/app.log` 与 `logs/deployments/*.log`，以及每个推理服务的**日志**页。

更多内容见[故障排查](docs/troubleshooting.md)。

## 路线图

计划中，不构成承诺：

- Windows 与 macOS 安装包的代码签名与公证。
- 应用内模型下载/导入助手。
- 启动前的按实例显存预算。
- 除 llama.cpp 之外的更多运行时。
- 更多界面语言。

历史记录与当前限制见[更新日志](CHANGELOG.md)与 issue 列表。

## 1.1 版本限制

- 仅支持 Windows x64 与 Apple Silicon macOS，不支持 Intel Mac。
- llama.cpp 是唯一运行时。
- GPU 加速使用 CUDA、Vulkan 或 Metal。Windows 上 NVIDIA 在驱动支持时优先 CUDA，
  否则回退到 Vulkan；AMD 与 Intel 显卡使用 Vulkan。不内置 ROCm、SYCL，也不支持 macOS
  上的 CUDA。驱动不支持 Vulkan 1.2+ 的机器回退到 CPU 运行时。
- 支持多个运行实例，但实际上限取决于主机内存/显存；InferHearth 不会对所有实例做完整的
  显存预算校验。
- 不提供模型下载市场、训练、RAG 或 Agent 功能。
- 默认情况下关闭 InferHearth 会停止由其管理的运行实例。若关闭该设置，遗留实例会在下次
  启动时被清理。
- 同一时间只能运行一个 InferHearth 实例；再次启动会聚焦已有窗口。

## 文档

- [用户指南](docs/user-guide.md)（英文）
- [API 参考](docs/api.md)（英文）
- [故障排查](docs/troubleshooting.md)（英文）
- [架构](docs/architecture.md)
- [开发](docs/development.md)
- [运行时打包](docs/runtime-packaging.md)
- [GPU 与驱动兼容性](docs/gpu-compatibility.md)
- [测试与验收](docs/testing.md)
- [更新日志](CHANGELOG.md)
- [第三方许可证](THIRD_PARTY_LICENSES.md)

## 参与贡献

欢迎提交 issue 与 pull request。请先阅读 [CONTRIBUTING.md](CONTRIBUTING.md)：其中说明了
工具链、[DESIGN.md](DESIGN.md) 中的界面规则、CI 会执行的检查以及提交信息约定。本项目遵循
[贡献者公约](CODE_OF_CONDUCT.md)行为准则。

## 许可证

InferHearth 使用 MIT 许可证，详见 [LICENSE](LICENSE)。
llama.cpp 同样为 MIT 许可证，详见 [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md)。

## 官方网站

官网源码在 [`website/`](website/README.md)：一个无依赖的静态站点，包含中英文落地页与下载页。

```powershell
npx serve website
```

部署由 [`.github/workflows/deploy-website.yml`](.github/workflows/deploy-website.yml)
完成（GitHub Pages）。下载页主按钮指向仓库的最新 GitHub Release；如仓库迁移，请修改
`website/main.js` 中的 `REPO` 常量。
