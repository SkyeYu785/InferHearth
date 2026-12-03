import type { RuntimeBuildInfo, RuntimeInfo, SystemInfo } from "@/types";

export function activeRuntimeBuild(
  runtime: RuntimeInfo | null | undefined,
  hardware: SystemInfo | null | undefined,
): RuntimeBuildInfo | undefined {
  if (!runtime) return undefined;
  if (hardware?.cuda.available && runtime.cuda.available) return runtime.cuda;
  if (runtime.cpu.available) return runtime.cpu;
  return runtime.recommended === "cuda" ? runtime.cuda : runtime.cpu;
}
