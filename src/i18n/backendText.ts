import { currentLanguage, translate } from "./index";

// Some backend fields (`warning`, `error`, `parseError`, chat stream events)
// carry human-readable English prose instead of an error code. Translate the
// known wording here; anything unknown falls back to the original text so
// technical details are never lost. Keep the strings in sync with
// `src-tauri/src/core/{hardware_manager,runtime_manager,process_manager}.rs`,
// `src-tauri/src/core/gguf_parser.rs` and `src-tauri/src/commands/chat.rs`.
const exact: Record<string, string> = {
  // Hardware detection
  "No GPU was detected. The CPU runtime works on any Windows x64 machine.":
    "未检测到显卡。CPU 运行时可在任何 Windows x64 设备上使用。",
  "No NVIDIA GPU was detected. CUDA requires an NVIDIA GPU; AMD and Intel GPUs can use the Vulkan runtime.":
    "未检测到 NVIDIA 显卡。CUDA 需要 NVIDIA 显卡；AMD 和 Intel 显卡可使用 Vulkan 运行时。",
  "An NVIDIA GPU was detected, but nvidia-smi was not found. Update or reinstall the NVIDIA driver; CUDA requires a working NVIDIA driver.":
    "检测到 NVIDIA 显卡，但未找到 nvidia-smi。请更新或重新安装 NVIDIA 驱动；CUDA 需要可用的 NVIDIA 驱动。",
  "nvidia-smi is available but the CUDA version could not be parsed.":
    "nvidia-smi 可用，但无法解析 CUDA 版本。",
  "InferHearth for macOS supports Apple Silicon (arm64) only. This Mac is running an Intel processor.":
    "macOS 版炉边仅支持 Apple Silicon（arm64），当前 Mac 使用的是 Intel 处理器。",
  "No Metal-capable GPU was detected. Metal requires Apple Silicon.":
    "未检测到支持 Metal 的显卡。Metal 需要 Apple Silicon。",
  "CUDA is not available on macOS. InferHearth uses llama.cpp's Metal backend for GPU acceleration on Apple Silicon.":
    "macOS 不支持 CUDA。炉边在 Apple Silicon 上通过 llama.cpp 的 Metal 后端进行 GPU 加速。",
  "Unsupported platform.": "不支持的平台。",
  "Hardware detection did not complete.": "硬件检测未完成。",
  "Unknown CPU": "未知 CPU",
  "Apple GPU": "Apple 显卡",
  "The Vulkan loader (vulkan-1.dll) was not found. Update or reinstall the graphics driver, or use the CPU Runtime.":
    "未找到 Vulkan 加载器（vulkan-1.dll）。请更新或重新安装显卡驱动，或使用 CPU 运行时。",
  "No Vulkan-capable GPU was detected. Update the graphics driver, or use the CPU Runtime.":
    "未检测到支持 Vulkan 的显卡。请更新显卡驱动，或使用 CPU 运行时。",
  "Vulkan was selected but no usable Vulkan GPU / driver was detected. Switch this deployment to the CPU Runtime.":
    "已选择 Vulkan，但未检测到可用的 Vulkan 显卡或驱动。请将该推理服务切换为 CPU 运行时。",
  "The Vulkan Runtime is not installed.": "未安装 Vulkan 运行时。",

  // llama.cpp runtime
  "CUDA Runtime dependencies are missing. Install the full pinned CUDA runtime package before starting CUDA deployments.":
    "缺少 CUDA 运行时依赖。请先安装完整的内置 CUDA 运行时，再启动 CUDA 推理服务。",
  "The Metal backend library is missing. Reinstall the pinned macOS runtime with scripts/fetch-runtime-macos.sh.":
    "缺少 Metal 后端库。请使用 scripts/fetch-runtime-macos.sh 重新安装内置 macOS 运行时。",
  "The CPU backend library is missing. Reinstall the pinned macOS runtime with scripts/fetch-runtime-macos.sh.":
    "缺少 CPU 后端库。请使用 scripts/fetch-runtime-macos.sh 重新安装内置 macOS 运行时。",
  "One or more CPU backend DLLs are missing.": "缺少一个或多个 CPU 后端 DLL。",
  "The Vulkan backend library is missing. Reinstall the pinned runtime with scripts/fetch-runtime.ps1 -Runtime vulkan.":
    "缺少 Vulkan 后端库。请使用 scripts/fetch-runtime.ps1 -Runtime vulkan 重新安装内置运行时。",

  // Deployment health
  "llama-server exited unexpectedly.": "llama-server 意外退出。",
  "The server stopped responding to health checks.": "运行实例已无法响应健康检查。",
  "llama-server returned an error while generating.":
    "llama-server 在生成回复时返回错误。",
  "Quantized KV cache requires flash attention.":
    "量化 KV 缓存需要启用 Flash Attention。",

  // Deployment not running (chat and API test panels)
  "The model is still loading. Wait for the health check to pass.":
    "模型仍在加载，请等待健康检查通过。",
  "The deployment failed. Check its logs before chatting.":
    "运行实例已启动失败，请先查看日志再开始对话。",
  "The deployment failed. Check its logs before testing the API.":
    "运行实例已启动失败，请先查看日志再测试 API。",
  "The deployment is stopping.": "运行实例正在停止。",
  "Start the deployment before sending a message.":
    "请先启动运行实例再发送消息。",
  "Start the deployment before testing the API.":
    "请先启动运行实例再测试 API。",

  // GGUF parsing
  "File is smaller than a GGUF header": "文件小于 GGUF 文件头。",
  "Invalid GGUF magic (expected 'GGUF')": "GGUF 标识无效（应为 “GGUF”）。",
  "The model's architecture was not present in GGUF metadata.":
    "GGUF 元数据中缺少模型架构信息。",
};

/**
 * llama.cpp answers any backend compute failure with this bare sentence, which
 * names neither the likely cause nor the next step. Replace it in both
 * languages instead of passing the raw wording through.
 */
const computeErrorText = "Compute error.";

/** Backend messages name the service type in lowercase; the UI uses the proper noun. */
const serviceNames: Record<string, string> = {
  chat: "Chat",
  embedding: "Embedding",
  rerank: "Rerank",
};

const rules: Array<[RegExp, string | ((match: RegExpMatchArray) => string)]> = [
  // Chat streaming
  [/^Unable to reach llama-server: ([\s\S]*)$/, "无法连接 llama-server：$1"],
  [/^llama-server returned HTTP ([\s\S]*)$/, "llama-server 返回 HTTP $1"],
  [/^The response stream ended unexpectedly: ([\s\S]*)$/, "响应流意外中断：$1"],

  // Deployment health
  [
    /^llama-server exited unexpectedly with code (-?\d+)\.$/,
    "llama-server 意外退出（退出码 $1）。",
  ],
  [
    /^The server did not become healthy within (\d+) seconds\.$/,
    "运行实例在 $1 秒内未通过健康检查。",
  ],
  [
    /^The (.+?) Runtime is not installed\. Expected (.*)\.$/,
    "未安装 $1 运行时（预期位置：$2）。",
  ],
  [
    /^(llama-server(?:\.exe)?) exists but failed to start: ([\s\S]*)$/,
    "$1 存在但启动失败：$2",
  ],
  [
    /^The Vulkan runtime failed to enumerate devices: ([\s\S]*)$/,
    "Vulkan 运行时枚举设备失败：$1",
  ],
  [
    /^The bundled CUDA 13\.5 runtime requires NVIDIA driver R(\d+) or newer\. Detected driver (.+?)\. Update the NVIDIA driver or switch this deployment to the CPU Runtime\.$/,
    "内置 CUDA 13.5 运行时需要 NVIDIA 驱动 R$1 或更高版本，当前检测到驱动 $2。请更新 NVIDIA 驱动，或将此推理服务切换为 CPU 运行时。",
  ],
  [
    /^The bundled CUDA 13\.5 build has no native kernels for compute capability (.+?)\. This GPU relies on PTX JIT, which requires NVIDIA driver R(\d+) or newer; on R580-R615 it may fail to initialize with CUDA\. Update the driver or use the CPU Runtime\.$/,
    "内置 CUDA 13.5 构建不包含计算能力 $1 的原生内核。此显卡依赖 PTX JIT，需要 NVIDIA 驱动 R$2 或更高版本；在 R580–R615 上可能无法初始化 CUDA。请更新驱动或使用 CPU 运行时。",
  ],
  [
    /^(chat|embedding|rerank) endpoint check failed(?: \(HTTP (\d+)\))?: ([\s\S]*)$/i,
    (match) =>
      `${serviceNames[match[1].toLowerCase()]} 接口检查失败${match[2] ? `（HTTP ${match[2]}）` : ""}：${translateBackendText(match[3])}`,
  ],
  [
    /^Unable to create API probe client: ([\s\S]*)$/,
    "无法创建 API 探测客户端：$1",
  ],
  [/no endpoint responded/, "无接口响应"],

  [
    /^llama-server returned no rerank results from (.*)\.$/,
    "llama-server 未从 $1 返回任何重排序结果。",
  ],

  // Backend plumbing errors (shown as toast bodies)
  [
    /^llama-server returned an unreadable response: ([\s\S]*)$/,
    "llama-server 返回了无法解析的响应：$1",
  ],
  [
    /^Unable to create model directory (.*): ([\s\S]*)$/,
    "无法创建模型目录 $1：$2",
  ],
  [
    /^Unable to create data directory (.*): ([\s\S]*)$/,
    "无法创建数据目录 $1：$2",
  ],
  [/^Unable to create (.*): ([\s\S]*)$/, "无法创建 $1：$2"],
  [/^The model directory is not writable: ([\s\S]*)$/, "模型目录不可写：$1"],
  [/^Directory does not exist: (.*)$/, "目录不存在：$1"],
  [/^Unknown close action: (.*)$/, "未知的关闭操作：$1"],
  [/^Unknown application path: (.*)$/, "未知的应用路径：$1"],
  [
    /^Unable to prepare the API key file: ([\s\S]*)$/,
    "无法准备 API Key 文件：$1",
  ],
  [/^Port (\d+) is not available on (.*)\.$/, "端口 $1 在 $2 上不可用。"],
  [
    /^No free port was found near (\d+) on (.*)\.$/,
    "在 $2 上未找到 $1 附近的可用端口。",
  ],
  [
    /^A model file named (.*) already exists in the model directory\.$/,
    "模型目录中已存在名为 $1 的文件。",
  ],
  [
    /^The copied size of (.*) did not match the source file\.$/,
    "$1 的复制大小与源文件不一致。",
  ],
  [/^Unable to finalize (.*): ([\s\S]*)$/, "无法完成 $1 的处理：$2"],
  [
    /^Unable to open deployment log (.*): ([\s\S]*)$/,
    "无法打开推理服务日志 $1：$2",
  ],
  [
    /^Unable to start the bundled llama-server from (.*): ([\s\S]*)$/,
    "无法从 $1 启动内置 llama-server：$2",
  ],
  [/^Unable to execute (.*): ([\s\S]*)$/, "无法执行 $1：$2"],
  [/^Unable to open (.*): ([\s\S]*)$/, "无法打开 $1：$2"],
  [
    /^This deployment is a (.+) service, not a (.+) service\.$/,
    "该推理服务是 $1 类型，不是 $2 类型。",
  ],
  [
    /^Unable to query the macOS Keychain: ([\s\S]*)$/,
    "无法读取 macOS 密钥链：$1",
  ],
  [
    /^Unable to write to the macOS Keychain: ([\s\S]*)$/,
    "无法写入 macOS 密钥链：$1",
  ],

  // GGUF parsing
  [
    /^GGUF header is valid but metadata could not be parsed: ([\s\S]*)$/,
    "GGUF 文件头有效，但元数据解析失败：$1",
  ],
  [
    /^Metadata entry count (\d+) exceeds the safety limit; metadata was not parsed\.$/,
    "元数据条目数 $1 超过安全上限，已跳过元数据解析。",
  ],
  [/^Unsupported GGUF version (\d+)$/, "不支持的 GGUF 版本 $1。"],
  [/^Unable to read GGUF file: ([\s\S]*)$/, "无法读取 GGUF 文件：$1"],
  [/^Malformed GGUF metadata: ([\s\S]*)$/, "GGUF 元数据格式错误：$1"],
];

const endpointHint =
  /[.!?]?\s*Use a dedicated embedding GGUF model, or set this deployment's service type to Rerank for reranker models\./;
const endpointHintZh =
  "。请使用专用的 Embedding GGUF 模型，或将此推理服务的类型设为 Rerank。";

export function translateBackendText(text: string): string;
export function translateBackendText(
  text: string | null | undefined,
): string | null | undefined;
export function translateBackendText(
  text: string | null | undefined,
): string | null | undefined {
  if (text == null) return text;

  const language = currentLanguage();
  const trimmed = text.trim();
  if (trimmed === computeErrorText) return translate(language, "chat.computeError");
  if (language !== "zh") return text;
  if (exact[trimmed]) return exact[trimmed];

  let result = text.replace(endpointHint, endpointHintZh);
  for (const [pattern, replacement] of rules) {
    const match = result.match(pattern);
    if (!match) continue;
    if (typeof replacement === "string") {
      result = result.replace(pattern, replacement);
    } else {
      result = result.replace(pattern, () => replacement(match));
    }
  }
  return result;
}

export function scanProgressLabel(progress: {
  phase: string;
  current: number;
  total: number;
  message: string;
}): string {
  const language = currentLanguage();
  if (progress.phase === "discover") {
    return translate(language, "scan.discover");
  }
  if (progress.phase === "parse" && progress.current === 0) {
    return translate(language, "scan.parse", { count: progress.total });
  }
  if (progress.phase === "done") {
    return translate(language, "models.found", { count: progress.total });
  }
  // Individual model names during the parse phase are language-neutral.
  return progress.message;
}
