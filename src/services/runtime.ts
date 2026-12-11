import { call } from "./api";
import type {
  FlashAttention,
  GpuLayerRecommendation,
  KvCacheType,
  RuntimeBuildInfo,
  RuntimeInfo,
  RuntimeType,
} from "@/types";

export const getRuntimeInfo = () => call<RuntimeInfo>("get_runtime_info");
export const checkRuntime = () => call<RuntimeInfo>("check_runtime");
export const validateRuntime = (runtimeType: RuntimeType) =>
  call<RuntimeBuildInfo>("validate_runtime", { runtimeType });
export const getRuntimeVersion = () => call<string>("get_runtime_version");
export const getGpuLayerRecommendation = (
  modelId: string,
  runtimeType: RuntimeType,
  contextSize: number,
  kvCacheType: KvCacheType = "f16",
  kvCacheOffload = true,
  batchSize = 512,
  flashAttention: FlashAttention = "auto",
) =>
  call<GpuLayerRecommendation>("get_gpu_layer_recommendation", {
    modelId,
    runtimeType,
    contextSize,
    kvCacheType,
    kvCacheOffload,
    batchSize,
    flashAttention,
  });
