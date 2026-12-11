import type { RuntimeBuildInfo, RuntimeInfo, RuntimeType, SystemInfo } from "@/types";

export type GpuRuntimeType = "cuda" | "vulkan" | "metal";

/** GPU runtimes this build exposes, in preference order (Metal, CUDA, Vulkan). */
export function gpuRuntimeTypes(
  runtime: RuntimeInfo | null | undefined,
): GpuRuntimeType[] {
  const types: GpuRuntimeType[] = [];
  if (runtime?.metal) types.push("metal");
  if (runtime?.cuda) types.push("cuda");
  if (runtime?.vulkan) types.push("vulkan");
  return types;
}

export function gpuRuntimeType(
  runtime: RuntimeInfo | null | undefined,
): GpuRuntimeType | null {
  return gpuRuntimeTypes(runtime)[0] ?? null;
}

export function gpuRuntimeBuild(
  runtime: RuntimeInfo | null | undefined,
): RuntimeBuildInfo | undefined {
  return runtime?.metal ?? runtime?.cuda ?? runtime?.vulkan ?? undefined;
}

export function runtimeBuildFor(
  runtime: RuntimeInfo | null | undefined,
  runtimeType: RuntimeType,
): RuntimeBuildInfo | undefined {
  if (!runtime) return undefined;
  if (runtimeType === "cpu") return runtime.cpu;
  if (runtimeType === "metal") return runtime.metal ?? undefined;
  if (runtimeType === "vulkan") return runtime.vulkan ?? undefined;
  return runtime.cuda ?? undefined;
}

/** A GPU runtime is usable only when both the build and the driver/device are present. */
export function runtimeHardwareAvailable(
  runtime: RuntimeInfo | null | undefined,
  hardware: SystemInfo | null | undefined,
  runtimeType: RuntimeType,
): boolean {
  if (runtimeType === "cpu") return true;
  if (!runtimeBuildFor(runtime, runtimeType)?.available) return false;
  if (runtimeType === "metal") return Boolean(hardware?.metal?.available);
  if (runtimeType === "vulkan") return Boolean(hardware?.vulkan?.available);
  return Boolean(hardware?.cuda.available);
}

export function gpuRuntimeAvailable(
  runtime: RuntimeInfo | null | undefined,
  hardware: SystemInfo | null | undefined,
): boolean {
  return gpuRuntimeTypes(runtime).some((type) =>
    runtimeHardwareAvailable(runtime, hardware, type),
  );
}

/**
 * Preferred GPU runtime: CUDA on NVIDIA, Vulkan for AMD/Intel, Metal on Apple Silicon.
 * Falls back to `cpu` when no GPU runtime is usable.
 */
export function preferredRuntimeType(
  runtime: RuntimeInfo | null | undefined,
  hardware: SystemInfo | null | undefined,
): RuntimeType {
  for (const type of ["cuda", "vulkan", "metal"] as const) {
    if (runtimeHardwareAvailable(runtime, hardware, type)) return type;
  }
  return "cpu";
}

export function activeRuntimeBuild(
  runtime: RuntimeInfo | null | undefined,
  hardware: SystemInfo | null | undefined,
): RuntimeBuildInfo | undefined {
  if (!runtime) return undefined;
  const preferred = preferredRuntimeType(runtime, hardware);
  if (preferred !== "cpu") return runtimeBuildFor(runtime, preferred);
  return runtime.cpu.available ? runtime.cpu : gpuRuntimeBuild(runtime) ?? runtime.cpu;
}

export function accelerationLabel(
  hardware: SystemInfo | null | undefined,
): string {
  if (hardware?.metal?.available) return "Metal";
  if (hardware?.cuda.available) return "CUDA";
  if (hardware?.vulkan?.available) return "Vulkan";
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
