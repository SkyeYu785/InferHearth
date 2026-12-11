export type RuntimeType = "cpu" | "cuda" | "vulkan" | "metal";
export type ServiceType = "chat" | "embedding" | "rerank";
export type FlashAttention = "auto" | "on" | "off";
export type KvCacheType = "f16" | "q8_0" | "q4_0";
export type DeploymentStatus =
  | "stopped"
  | "starting"
  | "running"
  | "stopping"
  | "failed";
export type ModelStatus = "valid" | "incomplete" | "invalid";

export interface Model {
  id: string;
  name: string;
  path: string;
  format: "GGUF";
  size: number;
  architecture?: string | null;
  parameterSize?: string | null;
  quantization?: string | null;
  shardCount: number;
  status: ModelStatus;
  createdAt: string;
  updatedAt: string;
}

export interface GgufInfo {
  version: number;
  tensorCount: number;
  metadataCount: number;
  architecture?: string | null;
  name?: string | null;
  fileType?: number | null;
  quantization?: string | null;
  parameterCount?: number | null;
  blockCount?: number | null;
  contextLength?: number | null;
  embeddingLength?: number | null;
  headCount?: number | null;
  headCountKv?: number | null;
  keyLength?: number | null;
  valueLength?: number | null;
  /** Experts per layer for mixture-of-experts models. */
  expertCount?: number | null;
  /** Experts activated per token. */
  expertUsedCount?: number | null;
  /** Per-expert feed-forward width, used to estimate expert weight bytes. */
  expertFeedForwardLength?: number | null;
  /** Feed-forward width of always-active shared experts (dense weights). */
  expertSharedFeedForwardLength?: number | null;
  /** True when the chat template exposes a thinking switch, so a reply can skip reasoning. */
  supportsReasoning: boolean;
  warnings: string[];
}

export interface ModelShard {
  index: number;
  total: number;
  path: string;
  fileName: string;
  size: number;
  exists: boolean;
}

export interface ModelDetail {
  model: Model;
  fileExists: boolean;
  shards: ModelShard[];
  gguf?: GgufInfo | null;
  parseError?: string | null;
}

export interface IgnoredModel {
  path: string;
  createdAt: string;
}

export interface ScanProgress {
  phase: string;
  current: number;
  total: number;
  message: string;
}

export interface Deployment {
  id: string;
  name: string;
  modelId: string;
  runtimeType: RuntimeType;
  runtimeVersion: string;
  serviceType: ServiceType;
  host: string;
  port: number;
  contextSize: number;
  gpuLayers: number;
  threads: number;
  batchSize: number;
  flashAttention: FlashAttention;
  kvCacheType: KvCacheType;
  kvCacheOffload: boolean;
  apiKeyEnabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface DeploymentView extends Deployment {
  status: DeploymentStatus;
  pid?: number | null;
  startedAt?: string | null;
  lastHealthAt?: string | null;
  exitCode?: number | null;
  error?: string | null;
  apiBaseUrl?: string | null;
  modelAlias: string;
  uptimeSeconds?: number | null;
  serverContextSize?: number | null;
  modelName?: string | null;
  modelPath?: string | null;
  modelStatus?: ModelStatus | null;
  apiKeySet: boolean;
  embeddingDimension?: number | null;
  /** Whether the chat template can skip reasoning per request; null for non-chat services. */
  supportsReasoning?: boolean | null;
}

export interface DeploymentInput {
  name: string;
  modelId: string;
  runtimeType: RuntimeType;
  runtimeVersion?: string | null;
  serviceType: ServiceType;
  host: string;
  port: number;
  contextSize: number;
  gpuLayers: number;
  threads: number;
  batchSize: number;
  flashAttention: FlashAttention;
  kvCacheType: KvCacheType;
  kvCacheOffload: boolean;
  apiKeyEnabled: boolean;
}

export interface DeploymentStatusEvent {
  deploymentId: string;
  status: DeploymentStatus;
  pid?: number | null;
  startedAt?: string | null;
  lastHealthAt?: string | null;
  exitCode?: number | null;
  error?: string | null;
  apiBaseUrl?: string | null;
  modelAlias?: string | null;
  uptimeSeconds?: number | null;
  serverContextSize?: number | null;
}

export interface DeploymentLog {
  deploymentId: string;
  timestamp: string;
  stream: "stdout" | "stderr" | string;
  line: string;
}

export interface DeploymentMetrics {
  deploymentId: string;
  timestamp: string;
  pid?: number | null;
  cpuPercent?: number | null;
  memoryBytes?: number | null;
  uptimeSeconds?: number | null;
  /** Cumulative prompt tokens for the current server process. */
  promptTokens?: number | null;
  /** Cumulative prompt tokens reused from the KV cache for the current server process. */
  promptCachedTokens?: number | null;
  /** Cumulative generated tokens for the current server process. */
  generatedTokens?: number | null;
  /** Average generation throughput in tokens per second. */
  tokensPerSecond?: number | null;
  gpuName?: string | null;
  gpuUtilization?: number | null;
  gpuMemoryUsed?: number | null;
  gpuMemoryTotal?: number | null;
  gpuMemoryScope?: "process" | "device" | null;
  systemMemoryUsed?: number | null;
  systemMemoryTotal?: number | null;
  source: string;
}

/**
 * Cumulative token counters of one service process, scraped from llama-server. They are
 * live while the process runs and kept as the final snapshot after it stops; only these
 * counters stay true once the process is gone.
 */
export interface TokenUsage {
  /** Prompt tokens, including prompt tokens reused from the KV cache. */
  promptTokens?: number | null;
  /** Prompt tokens served from the KV cache instead of being evaluated again. */
  promptCachedTokens?: number | null;
  /** Tokens generated by the model. */
  generatedTokens?: number | null;
  /** Average generation throughput in tokens per second. */
  tokensPerSecond?: number | null;
}

export interface AppSettings {
  modelDirectory: string;
  defaultHost: string;
  defaultPort: number;
  defaultContextSize: number;
  defaultGpuLayersPolicy: "auto" | "manual";
  stopServicesOnExit: boolean;
  language: "auto" | "en" | "zh";
  theme: "system" | "dark" | "light";
  closeBehavior: "ask" | "tray" | "quit";
}

export interface SettingsPatch {
  modelDirectory?: string;
  defaultHost?: string;
  defaultPort?: number;
  defaultContextSize?: number;
  defaultGpuLayersPolicy?: "auto" | "manual";
  stopServicesOnExit?: boolean;
  language?: "auto" | "en" | "zh";
  theme?: "system" | "dark" | "light";
  closeBehavior?: "ask" | "tray" | "quit";
}

export interface GpuInfo {
  name: string;
  vendor: string;
  vramTotal?: number | null;
  vramUsed?: number | null;
  driverVersion?: string | null;
  adapterType?: string | null;
  computeCapability?: string | null;
  utilization?: number | null;
  source: string;
}

export interface CudaInfo {
  available: boolean;
  driverCudaVersion?: string | null;
  driverVersion?: string | null;
  minimumDriverVersion?: string | null;
  driverCompatible?: boolean;
  deviceName?: string | null;
  nvidiaSmiAvailable: boolean;
  warning?: string | null;
  error?: string | null;
}

export interface MetalInfo {
  available: boolean;
  deviceName?: string | null;
  gpuCores?: number | null;
  metalFamily?: string | null;
  unifiedMemory: boolean;
  recommendedMemoryBytes?: number | null;
  error?: string | null;
}

export interface VulkanDevice {
  index: number;
  name: string;
  memoryTotal?: number | null;
  memoryFree?: number | null;
}

/** Cross-vendor Vulkan acceleration, bundled on Windows. */
export interface VulkanInfo {
  available: boolean;
  loaderAvailable: boolean;
  devices: VulkanDevice[];
  /** Device llama.cpp is pointed at with `--device Vulkan{n}`. */
  selectedDeviceIndex?: number | null;
  deviceName?: string | null;
  deviceMemoryTotal?: number | null;
  deviceMemoryFree?: number | null;
  warning?: string | null;
  error?: string | null;
}

export interface SystemInfo {
  osName: string;
  osVersion: string;
  architecture: string;
  deviceType?: string | null;
  cpuBrand: string;
  cpuCores: number;
  cpuThreads: number;
  memoryTotal: number;
  memoryAvailable: number;
  gpus: GpuInfo[];
  cuda: CudaInfo;
  vulkan?: VulkanInfo | null;
  metal?: MetalInfo | null;
  detectedAt: string;
}

export interface MemoryInfo {
  total: number;
  available: number;
  used: number;
}

export interface RuntimeBuildInfo {
  runtimeType: RuntimeType;
  displayName: string;
  version?: string | null;
  build?: string | null;
  path: string;
  available: boolean;
  dependenciesOk: boolean;
  missingFiles: string[];
  missingDependencies: string[];
  warning?: string | null;
  error?: string | null;
  sizeBytes: number;
}

export interface RuntimeInfo {
  pinnedVersion: string;
  manifestVersion: string;
  source: string;
  checkedAt: string;
  cpu: RuntimeBuildInfo;
  cuda?: RuntimeBuildInfo | null;
  vulkan?: RuntimeBuildInfo | null;
  metal?: RuntimeBuildInfo | null;
  recommended: RuntimeType;
}

export interface GpuLayerNote {
  code: string;
  value?: number | null;
}

export interface GpuLayerRecommendation {
  recommendedLayers: number;
  totalLayers?: number | null;
  modelSizeBytes: number;
  vramTotalBytes?: number | null;
  vramBudgetBytes: number;
  estimatedKvCacheBytes: number;
  perLayerBytes?: number | null;
  moe: boolean;
  expertBytes: number;
  denseBytes: number;
  /** Layers whose expert weights should stay in system memory (`--n-cpu-moe`). */
  cpuMoeLayers?: number | null;
  estimated: boolean;
  notes: GpuLayerNote[];
}

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ChatRequest {
  deploymentId: string;
  messages: ChatMessage[];
  temperature: number;
  maxTokens: number;
  topP: number;
  /** False asks llama-server to skip reasoning for this turn. */
  enableThinking?: boolean;
}

export type ChatEvent =
  | { type: "start"; model: string; startedAt: string }
  | { type: "delta"; content: string; reasoning?: string }
  | {
      type: "done";
      completionTokens?: number;
      promptTokens?: number;
      /** Share of this reply's prompt tokens served from the KV cache, 0–1. */
      cacheHitRatio?: number;
      firstTokenMs?: number;
      tokensPerSecond?: number;
      totalMs: number;
      /** `stop` for a natural finish, `length` when a token or context limit cut it short. */
      finishReason?: string;
    }
  | { type: "stopped"; totalMs: number }
  | { type: "error"; message: string };

export interface DeploymentApiInfo {
  deploymentId: string;
  baseUrl: string;
  apiKeyEnabled: boolean;
  modelAlias: string;
  serviceType: ServiceType;
  status: DeploymentStatus;
}

export interface EmbeddingItem {
  index: number;
  embedding: number[];
}

export interface EmbeddingResult {
  model?: string | null;
  dimension: number;
  data: EmbeddingItem[];
  promptTokens?: number | null;
  totalTokens?: number | null;
  totalMs: number;
}

export interface RerankItem {
  index: number;
  relevanceScore: number;
  document?: string | null;
}

export interface RerankResult {
  model?: string | null;
  results: RerankItem[];
  totalMs: number;
}

export interface AppInfo {
  name: string;
  version: string;
  tauriVersion: string;
  runtimeVersion: string;
  platform: string;
}

export type LicenseDocument = "app" | "thirdParty";

export interface CloseRequest {
  mode: "ask" | "quit";
  runningServices: number;
  totalServices: number;
}
