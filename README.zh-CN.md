<h1>
  <img src="website/assets/logo.svg" width="48" height="48" align="texttop" alt="InferHearth 炉边 logo" />
  InferHearth 炉边
</h1>

**面向 Windows 与 Apple Silicon macOS 的本地大模型部署平台 —— 不用命令行也能用上 llama.cpp。**

[English](README.md) | **简体中文**

InferHearth（炉边）是一个 Tauri 2 桌面应用：自动发现磁盘上的 GGUF 模型，用可视化表单启动内置的 `llama-server` 进程并实时监控，对外提供 OpenAI 兼容 API，并内置流式对话客户端。所有内容都在本机运行。

![status](https://img.shields.io/badge/platform-Windows%2010%2F11%20x64%20%7C%20macOS%20Apple%20Silicon-0078D4)
![tauri](https://img.shields.io/badge/Tauri-2-24C8DB)
![runtime](https://img.shields.io/badge/llama.cpp-b13098-55F0C7)
![license](https://img.shields.io/badge/license-MIT-green)

> [仓库](https://github.com/SkyeYu785/InferHearth) · [官网](https://skyeu785.github.io/InferHearth/zh.html) · 英文名：**InferHearth**

## 下载

最新安装包见 [GitHub Releases](https://github.com/SkyeYu785/InferHearth/releases/latest)：

| 平台 | 安装包 | 体积 | 内置运行时 |
| --- | --- | --- | --- |
| Windows 10/11 x64 | `InferHearth_<version>_x64-setup.exe` | 约 595 MiB | CPU、CUDA 13.5、Vulkan |
| macOS 11+ Apple Silicon | `InferHearth_<version>_aarch64.dmg` | 约 17 MiB | Metal、CPU |

安装包内含运行时与第三方许可证文件，但**不包含模型权重**：InferHearth 管理的是你磁盘上已有的 GGUF 文件。macOS 版本仅做 ad-hoc 签名，首次启动请**右键 → 打开**。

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
  models/                  <- 把 .gguf 文件放在这里
  logs/                    app.log 与各运行实例的日志
  database/inferhearth.db
```

逐屏操作说明见[用户指南](docs/user-guide.md)。

## 功能

- **内置 llama.cpp 运行时** —— 固定使用 **b13098**：Windows 提供 CPU、CUDA 13.5 与 Vulkan，Apple Silicon 提供 Metal 与 CPU。无需单独安装运行时，也不需要 Python 或 Docker。
- **模型库** —— 扫描你指定的目录，解析 GGUF 元数据，正确合并多分片模型，并阻止缺少分片的模型启动。
- **对话 / 向量化 / 重排序三类推理服务** —— 每种服务类型有对应的配置表单，可调整上下文长度、GPU 层数、线程数、批大小、Flash Attention 与 KV cache 参数。
- **真实的进程管理** —— 启动、停止、重启、按运行实例分文件记录日志、健康检查与启动探针、崩溃处理与孤儿进程清理。Windows 上每个运行实例都绑定到 Job Object，应用退出时随之回收。
- **实时监控** —— CPU/内存，以及来自 `nvidia-smi` 或 Windows GPU 性能计数器的 GPU 利用率与显存；macOS 上显示 Metal 利用率与统一内存。驱动无法提供的指标显示为 **N/A**，绝不编造。
- **OpenAI 兼容 API** —— `/v1/chat/completions`、`/v1/embeddings` 与 `/rerank`，每个运行实例拥有独立端口与 API 密钥，可同时运行多个实例。
- **内置对话** —— 流式输出、停止生成、单次请求的推理开关、上下文窗口指示、首 token 延迟与实测吞吐。
- **桌面体验** —— 中英双语界面、深浅色主题、系统托盘、单实例启动，关闭前确认正在运行的实例。

## 环境要求

- **Windows 10/11 x64**，需要 [WebView2 运行时](https://developer.microsoft.com/microsoft-edge/webview2/)（当前 Windows 10/11 已内置）。
- **macOS 11 Big Sur 或更新版本，Apple Silicon**（M1 及更新）；不支持 Intel Mac。
- 从源码构建还需要：Node.js 20+、pnpm 10+、Rust 1.80+；Windows 上需要 Visual Studio Build Tools 的**使用 C++ 的桌面开发**工作负载。

| 厂商 | 内置加速 |
| --- | --- |
| NVIDIA | CUDA 13.5（驱动 R580+）、Vulkan |
| AMD、Intel | Vulkan（不内置 ROCm 或 SYCL） |
| Apple Silicon | Metal |
| 无可用 GPU 后端 | CPU |

InferHearth 会枚举显卡、检查驱动分支与计算能力，禁用无法运行的后端并说明原因。完整支持矩阵、R580/R620 规则与各架构说明见 [GPU 兼容性](docs/gpu-compatibility.md)。

## API

每个运行中的实例都有独立的地址与端口，以及由模型文件名派生的别名（例如 `inferhearth-qwen2-5-7b-instruct`），两者都显示在推理服务详情页，也可通过 `GET /v1/models` 获取。

```powershell
curl http://127.0.0.1:8080/v1/chat/completions `
  -H "Content-Type: application/json" `
  -d '{"model":"inferhearth-<model-slug>","messages":[{"role":"user","content":"你好！"}]}'
```

向量化与重排序服务分别提供 `/v1/embeddings` 与 `/rerank`，端点类型不能混用。若开启了 API 密钥认证，请追加 `-H "Authorization: Bearer <密钥>"`。

任何支持自定义 Base URL 的 OpenAI 兼容客户端都能接入 —— OpenAI Python/JS SDK、LangChain、LlamaIndex、Open WebUI、LibreChat、AnythingLLM —— 只需把 Base URL 指向 `http://127.0.0.1:8080/v1`。完整端点、流式响应、错误结构与 SDK 示例见 [API 参考](docs/api.md)（英文）。

## 隐私与离线

- **没有账号、没有遥测、没有云端。** 使用情况、崩溃信息与模型信息都不会发送到任何地方。
- **不发起外部网络请求。** 应用只与它自己启动的 `llama-server` 通信；固定版本的运行时压缩包由构建脚本下载，与已安装的应用无关。
- **仅本地存储。** 模型、配置、密钥、日志与 SQLite 数据库都保存在平台数据目录下；卸载不会删除你的 GGUF 文件。
- **模型由你自己提供。** InferHearth 从不下载权重。
- 只有在把服务绑定到 `0.0.0.0`（应用会给出警告），或用你自己的客户端连接外部主机时，数据才会离开本机。

## 安全

- 运行实例默认只监听 `127.0.0.1`；选择 `0.0.0.0` 时会显示警告。
- API 密钥自动生成，使用 Windows DPAPI 或 macOS 钥匙串支持的 AES-256-GCM 加密存储，并通过一个短期文件交给 `llama-server`，不会出现在命令行或日志中。
- 所有文件系统与进程操作都在 Rust 侧完成，前端没有 shell 或原始文件系统权限。

安全漏洞请通过 GitHub Security Advisories 私下报告，详见 [SECURITY.md](SECURITY.md)。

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
pnpm runtime:fetch:macos
pnpm tauri dev
```

`pnpm check` 做类型检查，`pnpm test:rust` 运行 Rust 单元测试。工具链、调试方式、安装包构建与仓库结构见[开发文档](docs/development.md)、[架构](docs/architecture.md)与[运行时打包](docs/runtime-packaging.md)。

## 路线图

计划中，不构成承诺：安装包代码签名与公证、应用内模型下载与导入、启动前的按实例显存预算、更多运行时、更多界面语言。

## 当前限制

- 仅支持 Windows x64 与 Apple Silicon macOS，不支持 Intel Mac。
- llama.cpp 是唯一运行时。内置 Windows 上的 CUDA、Vulkan 与 macOS 上的 Metal，不内置 ROCm 与 SYCL。
- 可同时运行多个实例，但实际上限取决于主机内存/显存；InferHearth 不会对所有实例做完整的显存预算校验。
- 不提供模型市场、训练、RAG 或 Agent 功能。
- 每台机器只能运行一个 InferHearth 实例，再次启动会聚焦已有窗口。默认关闭应用时会停止由其管理的运行实例，遗留实例会在下次启动时清理。

## 文档

- [用户指南](docs/user-guide.md)（英文）
- [API 参考](docs/api.md)（英文）
- [故障排查](docs/troubleshooting.md)（英文）
- [架构](docs/architecture.md)
- [开发](docs/development.md)
- [运行时打包](docs/runtime-packaging.md)
- [GPU 与驱动兼容性](docs/gpu-compatibility.md)
- [测试与验收](docs/testing.md)
- [界面截图](docs/screenshots)
- [更新日志](CHANGELOG.md)
- [第三方许可证](THIRD_PARTY_LICENSES.md)
- [官网源码](website/README.md)

## 参与贡献

欢迎提交 issue 与 pull request。请先阅读 [CONTRIBUTING.md](CONTRIBUTING.md)：其中说明了工具链、[DESIGN.md](DESIGN.md) 中的界面规则、CI 会执行的检查以及提交信息约定。本项目遵循[贡献者公约](CODE_OF_CONDUCT.md)行为准则。

## 许可证

InferHearth 使用 MIT 许可证，详见 [LICENSE](LICENSE)。
llama.cpp 同样为 MIT 许可证，详见 [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md)。
