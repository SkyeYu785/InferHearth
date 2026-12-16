import type {
  FlashAttention,
  GgufInfo,
  KvCacheType,
  RuntimeType,
  SystemInfo,
} from "@/types";

const MIB = 1024 * 1024;
/** llama.cpp allocates transient graph/scratch buffers on top of the weights. */
const GPU_COMPUTE_BUFFER_BYTES = 512 * MIB;
const RAM_WORKING_BUFFER_BYTES = 256 * MIB;
/** GPU backend context and driver allocations that every GPU process pays. */
const GPU_CONTEXT_BYTES = 320 * MIB;
/** f32 logits for one batch token at roughly a 160k vocabulary. */
const LOGITS_BYTES_PER_TOKEN = 640 * 1024;
/** llama.cpp defaults to a 512-token micro-batch, which sizes the logits buffer. */
const MAX_UBATCH = 512;
const MIN_CONTEXT = 256;

/** Bytes per KV element. f16 = 2; q8_0 = 34 and q4_0 = 18 bytes per 32 elements. */
const KV_BYTES_PER_ELEMENT: Record<KvCacheType, number> = {
  f16: 2,
  q8_0: 34 / 32,
  q4_0: 18 / 32,
};

export type MemoryPoolKind = "vram" | "ram" | "unified";
export type MemorySeverity = "ok" | "warning" | "danger" | "unknown";

export interface MemoryPoolEstimate {
  kind: MemoryPoolKind;
  requiredBytes: number;
  totalBytes: number | null;
  availableBytes: number | null;
  usedBytes: number | null;
  weightsBytes: number;
  kvCacheBytes: number;
  bufferBytes: number;
  severity: MemorySeverity;
}

export interface DeploymentMemoryEstimate {
  totalLayers: number;
  offloadedLayers: number;
  unified: boolean;
  /** Best-case context window with the selected GPU layers inside the tighter pool. */
  maxContextTokens: number | null;
  pools: MemoryPoolEstimate[];
  /** Mixture-of-experts model: expert weights can stay in system memory. */
  moe: boolean;
  expertBytes: number;
  denseBytes: number;
  /** Layers whose expert weights stay in system memory (`--n-cpu-moe`). */
  cpuMoeLayers: number;
}

function severityOf(requiredBytes: number, availableBytes: number | null): MemorySeverity {
  if (availableBytes === null) return "unknown";
  if (requiredBytes > availableBytes) return "danger";
  if (availableBytes > 0 && requiredBytes > availableBytes * 0.8) return "warning";
  return "ok";
}

function contextLimit(
  availableBytes: number | null,
  fixedBytes: number,
  bytesPerToken: number,
): number | null {
  if (availableBytes === null || availableBytes <= 0 || bytesPerToken <= 0) return null;
  const tokens = Math.floor((availableBytes - fixedBytes) / bytesPerToken);
  return tokens >= MIN_CONTEXT ? tokens : null;
}

function tighterContext(a: number | null, b: number | null): number | null {
  if (a === null) return b;
  if (b === null) return a;
  return Math.min(a, b);
}

/**
 * Estimates the VRAM and system RAM a deployment needs for the selected model,
 * context size, GPU layer count, KV cache type, and batch settings. Mirrors the
 * backend recommendation math: per-layer weights, KV cache, and the runtime
 * buffers llama.cpp allocates (GPU context, logits, and graph memory).
 */
export function estimateDeploymentMemory({
  modelSizeBytes,
  gguf,
  contextSize,
  gpuLayers,
  runtimeType,
  hardware,
  kvCacheType = "f16",
  kvCacheOffload = true,
  batchSize = 512,
  flashAttention = "auto",
}: {
  modelSizeBytes: number;
  gguf?: GgufInfo | null;
  contextSize: number;
  gpuLayers: number;
  runtimeType: RuntimeType;
  hardware?: SystemInfo | null;
  kvCacheType?: KvCacheType;
  kvCacheOffload?: boolean;
  batchSize?: number;
  flashAttention?: FlashAttention;
}): DeploymentMemoryEstimate | null {
  const totalLayers = gguf?.blockCount ?? 0;
  if (!modelSizeBytes || totalLayers <= 0) return null;

  const context = Number.isFinite(contextSize)
    ? Math.max(MIN_CONTEXT, Math.floor(contextSize))
    : MIN_CONTEXT;
  const heads = gguf?.headCount ?? 0;
  const kvHeads = Math.max(1, gguf?.headCountKv ?? heads);
  const embedding = gguf?.embeddingLength ?? 0;
  const headDim =
    gguf?.keyLength ?? (embedding > 0 && heads > 0 ? Math.floor(embedding / heads) : 128);
  const valueDim = gguf?.valueLength ?? headDim;
  const kvBytesPerLayerToken =
    kvHeads * (headDim + valueDim) * KV_BYTES_PER_ELEMENT[kvCacheType];
  const kvBytesPerLayer = kvBytesPerLayerToken * context;

  const gpu = hardware?.gpus
    .filter((item) => (item.vramTotal ?? 0) > 0)
    .sort((a, b) => (b.vramTotal ?? 0) - (a.vramTotal ?? 0))[0];
  // Vulkan reports device memory directly, which is more reliable than WMI for AMD and
  // Intel adapters, so prefer it when this deployment runs on Vulkan.
  const vulkan = runtimeType === "vulkan" ? hardware?.vulkan : undefined;
  const vramTotal = vulkan?.deviceMemoryTotal ?? gpu?.vramTotal ?? null;
  const vramUsed =
    vulkan?.deviceMemoryTotal != null
      ? Math.max(
          0,
          vulkan.deviceMemoryTotal -
            (vulkan.deviceMemoryFree ?? vulkan.deviceMemoryTotal),
        )
      : gpu?.vramUsed ?? 0;
  const unified = runtimeType !== "cpu" && gpu?.vendor === "Apple";
  const canOffload = runtimeType !== "cpu" && (vramTotal ?? 0) > 0;
  // Dedicated GPUs can use all free VRAM: the runtime buffer already covers the
  // service's own context, logits, and graph allocations. Apple Silicon shares RAM
  // with the CPU, so it keeps a wider margin to avoid swapping.
  const vramBudget = unified
    ? ((vramTotal ?? 0) * 2) / 3
    : Math.max(0, (vramTotal ?? 0) - vramUsed);
  const offloadedLayers = !canOffload
    ? 0
    : gpuLayers < 0
      ? totalLayers
      : Math.max(0, Math.min(Math.floor(gpuLayers), totalLayers));

  // llama.cpp keeps the GPU context, logits, and the graph scratch buffer on the GPU.
  // Without flash attention the attention scores dominate and scale with the context.
  const ubatch = Math.max(1, Math.min(Math.floor(batchSize || MAX_UBATCH), MAX_UBATCH));
  const attentionBytes =
    flashAttention === "off" ? context * ubatch * Math.max(1, heads) * 4 : 0;
  const gpuBufferBytes =
    GPU_COMPUTE_BUFFER_BYTES +
    GPU_CONTEXT_BYTES +
    ubatch * LOGITS_BYTES_PER_TOKEN +
    attentionBytes;

  // MoE models split weights into expert tensors (which llama.cpp can keep in system
  // memory with --n-cpu-moe) and dense tensors (attention, embeddings) that go to VRAM.
  const expertCount = gguf?.expertCount ?? 0;
  const expertFeedForward = gguf?.expertFeedForwardLength ?? 0;
  const sharedFeedForward = gguf?.expertSharedFeedForwardLength ?? 0;
  const parameterCount = gguf?.parameterCount ?? 0;
  const moe = expertCount > 1;
  let expertBytes = 0;
  if (moe && expertFeedForward > 0 && embedding > 0) {
    const expertParams = totalLayers * expertCount * 3 * embedding * expertFeedForward;
    // Share the file between expert and dense tensors. `general.parameter_count` is
    // optional, so derive an approximate total from the architecture when missing.
    const sharedParams = totalLayers * 3 * embedding * sharedFeedForward;
    const attentionPerLayer =
      2 * embedding * embedding + 2 * embedding * kvHeads * headDim;
    const denseParams = sharedParams + totalLayers * attentionPerLayer;
    const totalParams =
      parameterCount > expertParams ? parameterCount : expertParams + denseParams;
    const estimated =
      totalParams > 0 ? Math.round(modelSizeBytes * (expertParams / totalParams)) : 0;
    if (estimated > 0 && estimated < modelSizeBytes) expertBytes = estimated;
  }
  const denseBytes = Math.max(0, modelSizeBytes - expertBytes);
  const densePerLayer = denseBytes / totalLayers;
  const expertPerLayer = expertBytes / totalLayers;

  let cpuMoeLayers = 0;
  if (moe && expertBytes > 0 && canOffload) {
    const denseOnGpu = densePerLayer * offloadedLayers;
    const kvOnGpu = kvCacheOffload ? kvBytesPerLayer * offloadedLayers : 0;
    const available = Math.max(
      0,
      vramBudget - gpuBufferBytes - denseOnGpu - kvOnGpu,
    );
    const expertsOnGpu =
      expertPerLayer > 0
        ? Math.max(0, Math.min(totalLayers, Math.floor(available / expertPerLayer)))
        : totalLayers;
    cpuMoeLayers = Math.max(0, totalLayers - expertsOnGpu);
  }

  // Experts of layers that are already on the CPU sit in system memory too; only the
  // overlapping offloaded layers contribute expert bytes to VRAM.
  const cpuOverlap = Math.max(0, cpuMoeLayers - (totalLayers - offloadedLayers));
  const gpuExpertLayers = Math.max(0, offloadedLayers - cpuOverlap);
  const weightsGpu = densePerLayer * offloadedLayers + expertPerLayer * gpuExpertLayers;
  const kvGpu = kvCacheOffload ? kvBytesPerLayer * offloadedLayers : 0;
  const weightsCpu = modelSizeBytes - weightsGpu;
  // `-nkvo` keeps the whole KV cache in system memory, including offloaded layers.
  const kvCpu = kvCacheOffload
    ? kvBytesPerLayer * (totalLayers - offloadedLayers)
    : kvBytesPerLayer * totalLayers;

  const memoryTotal = hardware?.memoryTotal ?? null;
  const memoryAvailable = hardware?.memoryAvailable ?? null;
  const memoryUsed =
    memoryTotal !== null && memoryAvailable !== null
      ? Math.max(0, memoryTotal - memoryAvailable)
      : null;

  const pools: MemoryPoolEstimate[] = [];
  let maxContextTokens: number | null = null;

  if (unified) {
    const kvAll = kvBytesPerLayer * totalLayers;
    const required = modelSizeBytes + kvAll + gpuBufferBytes;
    pools.push({
      kind: "unified",
      requiredBytes: required,
      totalBytes: memoryTotal,
      availableBytes: memoryAvailable,
      usedBytes: memoryUsed,
      weightsBytes: modelSizeBytes,
      kvCacheBytes: kvAll,
      bufferBytes: gpuBufferBytes,
      severity: severityOf(required, memoryAvailable),
    });
    maxContextTokens = contextLimit(
      memoryAvailable,
      modelSizeBytes + gpuBufferBytes,
      kvBytesPerLayerToken * totalLayers,
    );
  } else {
    if (offloadedLayers > 0 && canOffload) {
      const total = vramTotal;
      const used = vramUsed;
      const available = total !== null ? Math.max(0, total - used) : null;
      const required = weightsGpu + kvGpu + gpuBufferBytes;
      pools.push({
        kind: "vram",
        requiredBytes: required,
        totalBytes: total,
        availableBytes: available,
        usedBytes: total !== null ? used : null,
        weightsBytes: weightsGpu,
        kvCacheBytes: kvGpu,
        bufferBytes: gpuBufferBytes,
        severity: severityOf(required, available),
      });
      if (kvCacheOffload) {
        // Growing the context makes the recommender spill expert weights to system
        // memory, so the ceiling assumes only dense weights stay on the GPU. Measure
        // against the same free VRAM the pool row shows, not the recommender's
        // reserved budget, or the hint would cap context below a window that fits.
        const denseOnGpu = densePerLayer * offloadedLayers;
        maxContextTokens = contextLimit(
          available,
          denseOnGpu + gpuBufferBytes,
          kvBytesPerLayerToken * offloadedLayers,
        );
      }
    }

    const ramRequired = weightsCpu + kvCpu + RAM_WORKING_BUFFER_BYTES;
    pools.push({
      kind: "ram",
      requiredBytes: ramRequired,
      totalBytes: memoryTotal,
      availableBytes: memoryAvailable,
      usedBytes: memoryUsed,
      weightsBytes: weightsCpu,
      kvCacheBytes: kvCpu,
      bufferBytes: RAM_WORKING_BUFFER_BYTES,
      severity: severityOf(ramRequired, memoryAvailable),
    });

    const kvTokensInRam = kvCacheOffload
      ? totalLayers - offloadedLayers
      : totalLayers;
    if (kvTokensInRam > 0) {
      maxContextTokens = tighterContext(
        maxContextTokens,
        contextLimit(
          memoryAvailable,
          weightsCpu + RAM_WORKING_BUFFER_BYTES,
          kvBytesPerLayerToken * kvTokensInRam,
        ),
      );
    }
  }

  // The trained context is the hard ceiling; never suggest a window the model cannot serve.
  const trainedContext =
    gguf?.contextLength && gguf.contextLength > 0
      ? Math.floor(Number(gguf.contextLength))
      : null;
  if (maxContextTokens !== null && trainedContext !== null) {
    maxContextTokens = Math.min(maxContextTokens, trainedContext);
  }

  return {
    totalLayers,
    offloadedLayers,
    unified,
    maxContextTokens,
    pools,
    moe,
    expertBytes,
    denseBytes,
    cpuMoeLayers,
  };
}
