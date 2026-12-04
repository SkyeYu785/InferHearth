import type { RuntimeBuildInfo, RuntimeInfo, RuntimeType, SystemInfo } from "@/types";

export type GpuRuntimeType = "cuda" | "metal";

/** The GPU runtime family this build exposes: Metal on macOS, CUDA on Windows. */
export function gpuRuntimeType(
  runtime: RuntimeInfo | null | undefined,
): GpuRuntimeType | null {
  if (runtime?.metal) return "metal";
  if (runtime?.cuda) return "cuda";
  return null;
}

export function gpuRuntimeBuild(
  runtime: RuntimeInfo | null | undefined,
): RuntimeBuildInfo | undefined {
  return runtime?.metal ?? runtime?.cuda ?? undefined;
}

export function runtimeBuildFor(
  runtime: RuntimeInfo | null | undefined,
  runtimeType: RuntimeType,
): RuntimeBuildInfo | undefined {
  if (!runtime) return undefined;
  if (runtimeType === "cpu") return runtime.cpu;
  if (runtimeType === "metal") return runtime.metal ?? undefined;
  return runtime.cuda ?? undefined;
}

export function gpuRuntimeAvailable(
  runtime: RuntimeInfo | null | undefined,
  hardware: SystemInfo | null | undefined,
): boolean {
  if (runtime?.metal) {
    return Boolean(runtime.metal.available && hardware?.metal?.available);
  }
  return Boolean(runtime?.cuda?.available && hardware?.cuda.available);
}

export function activeRuntimeBuild(
  runtime: RuntimeInfo | null | undefined,
  hardware: SystemInfo | null | undefined,
): RuntimeBuildInfo | undefined {
  if (!runtime) return undefined;
  if (runtime.metal?.available) return runtime.metal;
  if (hardware?.cuda.available && runtime.cuda?.available) return runtime.cuda;
  if (runtime.cpu.available) return runtime.cpu;
  return runtime.metal ?? runtime.cuda ?? runtime.cpu;
}

export function accelerationLabel(
  hardware: SystemInfo | null | undefined,
): string {
  if (hardware?.metal?.available) return "Metal";
  if (hardware?.cuda.available) return "CUDA";
  return "CPU";
}

/** Human-readable platform badge, for example `macOS · Apple Silicon`. */
export function platformLabel(platform?: string | null): string {
  if (!platform) return "";
  const [os, arch] = platform.toLowerCase().split(/\s+/);
  if (os === "macos") {
    return arch === "aarch64" || arch === "arm64"
      ? "macOS · Apple Silicon"
      : "macOS";
  }
  if (os === "windows") {
    return arch === "x86_64" || arch === "x64" ? "Windows x64" : "Windows";
  }
  return platform;
}
