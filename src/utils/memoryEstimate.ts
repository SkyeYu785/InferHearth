import type { GgufInfo, RuntimeType, SystemInfo } from "@/types";

const MIB = 1024 * 1024;
/** llama.cpp allocates transient compute buffers on top of the weights. */
const GPU_WORKING_BUFFER_BYTES = 512 * MIB;
const RAM_WORKING_BUFFER_BYTES = 256 * MIB;
/** Reserved so the desktop and driver keep working while a service loads. */
const GPU_RESERVE_BYTES = 768 * MIB;
const MIN_CONTEXT = 256;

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
 * context size, and GPU layer count. Mirrors the backend recommendation math:
 * f16 KV cache, per-layer weights, and a fixed working buffer.
 */
export function estimateDeploymentMemory({
  modelSizeBytes,
  gguf,
  contextSize,
  gpuLayers,
  runtimeType,
  hardware,
}: {
  modelSizeBytes: number;
  gguf?: GgufInfo | null;
  contextSize: number;
  gpuLayers: number;
  runtimeType: RuntimeType;
  hardware?: SystemInfo | null;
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
  // Key and value are stored as f16: two bytes per element.
  const kvBytesPerLayerToken = kvHeads * (headDim + valueDim) * 2;
  const kvBytesPerLayer = kvBytesPerLayerToken * context;

  const gpu = hardware?.gpus
    .filter((item) => (item.vramTotal ?? 0) > 0)
    .sort((a, b) => (b.vramTotal ?? 0) - (a.vramTotal ?? 0))[0];
  const unified = runtimeType !== "cpu" && gpu?.vendor === "Apple";
  const canOffload = runtimeType !== "cpu" && gpu !== undefined;
  const offloadedLayers = !canOffload
    ? 0
    : gpuLayers < 0
      ? totalLayers
      : Math.max(0, Math.min(Math.floor(gpuLayers), totalLayers));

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
  if (moe && expertBytes > 0 && canOffload && gpu) {
    const vramTotal = gpu.vramTotal ?? 0;
    const vramUsed = gpu.vramUsed ?? 0;
    const budget = unified
      ? (vramTotal * 2) / 3
      : Math.max(0, vramTotal - vramUsed - GPU_RESERVE_BYTES);
    const denseOnGpu = densePerLayer * offloadedLayers;
    const kvOnGpu = kvBytesPerLayer * offloadedLayers;
    const available = budget - GPU_WORKING_BUFFER_BYTES - denseOnGpu - kvOnGpu;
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
  const kvGpu = kvBytesPerLayer * offloadedLayers;
  const weightsCpu = modelSizeBytes - weightsGpu;
  const kvCpu = kvBytesPerLayer * (totalLayers - offloadedLayers);

  const memoryTotal = hardware?.memoryTotal ?? null;
  const memoryAvailable = hardware?.memoryAvailable ?? null;
  const memoryUsed =
    memoryTotal !== null && memoryAvailable !== null
      ? Math.max(0, memoryTotal - memoryAvailable)
      : null;

  const pools: MemoryPoolEstimate[] = [];
  let maxContextTokens: number | null = null;

  if (unified) {
    const required = modelSizeBytes + kvBytesPerLayer * totalLayers + GPU_WORKING_BUFFER_BYTES;
    pools.push({
      kind: "unified",
      requiredBytes: required,
      totalBytes: memoryTotal,
      availableBytes: memoryAvailable,
      usedBytes: memoryUsed,
      weightsBytes: modelSizeBytes,
      kvCacheBytes: kvBytesPerLayer * totalLayers,
      bufferBytes: GPU_WORKING_BUFFER_BYTES,
      severity: severityOf(required, memoryAvailable),
    });
    maxContextTokens = contextLimit(
      memoryAvailable,
      modelSizeBytes + GPU_WORKING_BUFFER_BYTES,
      kvBytesPerLayerToken * totalLayers,
    );
  } else {
    if (offloadedLayers > 0 && gpu) {
      const total = gpu.vramTotal ?? null;
      const used = gpu.vramUsed ?? 0;
      const available = total !== null ? Math.max(0, total - used) : null;
      const required = weightsGpu + kvGpu + GPU_WORKING_BUFFER_BYTES;
      pools.push({
        kind: "vram",
        requiredBytes: required,
        totalBytes: total,
        availableBytes: available,
        usedBytes: total !== null ? used : null,
        weightsBytes: weightsGpu,
        kvCacheBytes: kvGpu,
        bufferBytes: GPU_WORKING_BUFFER_BYTES,
        severity: severityOf(required, available),
      });
      maxContextTokens = contextLimit(
        available,
        weightsGpu + GPU_WORKING_BUFFER_BYTES,
        kvBytesPerLayerToken * offloadedLayers,
      );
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

    if (offloadedLayers < totalLayers) {
      maxContextTokens = tighterContext(
        maxContextTokens,
        contextLimit(
          memoryAvailable,
          weightsCpu + RAM_WORKING_BUFFER_BYTES,
          kvBytesPerLayerToken * (totalLayers - offloadedLayers),
        ),
      );
    }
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
