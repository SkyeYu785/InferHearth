import { call } from "./api";
import type { GpuInfo, MemoryInfo, SystemInfo } from "@/types";

export const getSystemInfo = () => call<SystemInfo>("get_system_info");
export const refreshSystemInfo = () => call<SystemInfo>("refresh_system_info");
export const getGpuInfo = () => call<GpuInfo[]>("get_gpu_info");
export const getMemoryInfo = () => call<MemoryInfo>("get_memory_info");
