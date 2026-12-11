import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  Boxes,
  ChevronRight,
  Cpu,
  Gauge,
  HardDrive,
  MemoryStick,
  Monitor,
  Plus,
  RefreshCw,
  ScanLine,
  Server,
  Zap,
} from "lucide-react";
import { useAppStore } from "@/app/store/useAppStore";
import { useI18n } from "@/i18n/useI18n";
import { scanProgressLabel, translateBackendText } from "@/i18n/backendText";
import { PageHeader } from "@/components/layout/PageHeader";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/common/Card";
import { Button } from "@/components/common/Button";
import { Badge } from "@/components/common/Badge";
import { Progress } from "@/components/common/Switch";
import { EmptyState } from "@/components/common/EmptyState";
import { DeploymentStatusBadge, ModelStatusBadge } from "@/components/common/StatusBadge";
import { toast } from "@/app/store/useToastStore";
import { normalizeError } from "@/utils/errors";
import { activeRuntimeBuild } from "@/utils/runtime";
import { formatBytes, formatDuration, formatPercent, formatTime, percentOf } from "@/utils/format";
import { cn } from "@/utils/cn";

/** Progress color encodes pressure, not domain (DESIGN §4.9). */
function pressureTone(percent: number) {
  if (percent >= 95) return "bg-danger";
  if (percent >= 80) return "bg-warning";
  return undefined;
}

function HardwareCard() {
  const { t } = useI18n();
  const hardware = useAppStore((state) => state.hardware);
  const bootstrapped = useAppStore((state) => state.bootstrapped);
  const refreshHardware = useAppStore((state) => state.refreshHardware);
  const [refreshing, setRefreshing] = useState(false);

  const refresh = async () => {
    setRefreshing(true);
    try {
      await refreshHardware();
    } catch (error) {
      toast.error(t("errors.hardwareFailed"), normalizeError(error).message);
    } finally {
      setRefreshing(false);
    }
  };

  const gpu =
    hardware?.gpus.find((item) => item.vendor === "Apple") ??
    hardware?.gpus.find((item) => item.vendor === "NVIDIA") ??
    hardware?.gpus[0];
  const otherGpus = hardware?.gpus.filter((item) => item !== gpu) ?? [];
  const metal = hardware?.metal ?? null;
  const vulkan = hardware?.vulkan ?? null;
  const cuda = hardware?.cuda ?? null;
  const cudaActive = Boolean(cuda?.available);
  const vulkanActive = !metal?.available && !cudaActive && Boolean(vulkan?.available);
  const activeGpu = metal?.available
    ? metal
    : cudaActive && cuda
      ? cuda
      : vulkan?.available
        ? vulkan
        : cuda?.deviceName
          ? cuda
          : vulkan;
  const gpuWarning = metal
    ? null
    : cudaActive
      ? cuda?.warning ?? null
      : null;
  const appleGpu = gpu?.vendor === "Apple";
  const gpuCores = metal?.gpuCores;
  const memoryUsed = hardware ? hardware.memoryTotal - hardware.memoryAvailable : 0;
  const memoryPercent = percentOf(memoryUsed, hardware?.memoryTotal);
  // Vulkan reports real device memory; WMI often under-reports VRAM on AMD/Intel.
  const displayGpuName = vulkanActive ? vulkan?.deviceName ?? gpu?.name : gpu?.name;
  const vramTotal = vulkanActive
    ? vulkan?.deviceMemoryTotal ?? null
    : gpu?.vramTotal ?? null;
  const vramUsed = vulkanActive
    ? Math.max(
        0,
        (vulkan?.deviceMemoryTotal ?? 0) -
          (vulkan?.deviceMemoryFree ?? vulkan?.deviceMemoryTotal ?? 0),
      )
    : gpu?.vramUsed ?? 0;
  const vramPercent = percentOf(vramUsed, vramTotal);
  const deviceLabel =
    hardware?.deviceType === "laptop"
      ? t("overview.deviceLaptop")
      : hardware?.deviceType === "mini_pc"
        ? t("overview.deviceMiniPc")
        : hardware?.deviceType === "desktop"
          ? t("overview.deviceDesktop")
          : t("overview.deviceUnknown");
  const adapterLabel = (type?: string | null) =>
    type === "integrated"
      ? t("overview.gpuIntegrated")
      : type === "discrete"
        ? t("overview.gpuDiscrete")
        : t("overview.gpuUnknownType");

  return (
    <Card>
      <CardHeader>
        <div className="min-w-0">
          <CardTitle className="flex items-center gap-2">
            <Monitor className="size-4 text-accent" />
            {t("overview.hardware")}
          </CardTitle>
          <CardDescription>{t("overview.hardwareSubtitle")}</CardDescription>
        </div>
        <div className="flex shrink-0 items-center gap-3">
          {hardware ? (
            <span className="text-[11px] tabular-nums text-subtle">
              {t("overview.detected", { time: formatTime(hardware.detectedAt) })}
            </span>
          ) : null}
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={refresh}
            disabled={refreshing}
            title={t("common.refresh")}
            aria-label={t("common.refresh")}
          >
            <RefreshCw className={cn("size-3.5", refreshing && "animate-spin")} />
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {!hardware ? (
          <div className="flex flex-col items-center gap-2 py-8 text-center">
            <p className="text-sm text-muted-foreground">
              {bootstrapped ? t("overview.hardwareError") : t("common.loading")}
            </p>
            {bootstrapped ? (
              <Button variant="secondary" size="sm" onClick={refresh} loading={refreshing}>
                <RefreshCw className="size-3.5" />
                {t("common.refresh")}
              </Button>
            ) : null}
          </div>
        ) : (
          <>
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-12">
              <div className="rounded-lg border border-border bg-surface-1/60 p-3.5 xl:col-span-6">
                <div className="mb-2 flex items-center gap-2 text-[11px] font-medium uppercase tracking-wide text-subtle">
                  <Cpu className="size-3.5" /> {t("overview.cpu")}
                </div>
                <p
                  className="truncate text-sm font-medium text-foreground"
                  title={translateBackendText(hardware.cpuBrand)}
                >
                  {translateBackendText(hardware.cpuBrand)}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {t("overview.cores", {
                    cores: hardware.cpuCores,
                    threads: hardware.cpuThreads,
                  })}
                </p>
                <p className="mt-2 text-[11px] text-subtle">
                  {hardware.osVersion
                    .toLowerCase()
                    .startsWith(hardware.osName.toLowerCase())
                    ? hardware.osVersion
                    : `${hardware.osName} ${hardware.osVersion}`}{" "}
                  · {hardware.architecture} · {deviceLabel}
                </p>
              </div>

              <div className="rounded-lg border border-border bg-surface-1/60 p-3.5 xl:col-span-6">
                <div className="mb-2 flex items-center gap-2 text-[11px] font-medium uppercase tracking-wide text-subtle">
                  <MemoryStick className="size-3.5" /> {t("overview.memory")}
                </div>
                <p className="text-sm font-medium text-foreground tabular-nums">
                  {formatBytes(memoryUsed)} / {formatBytes(hardware.memoryTotal)}
                </p>
                <Progress
                  className="mt-2.5"
                  value={memoryPercent}
                  indicatorClassName={pressureTone(memoryPercent)}
                />
                <p className="mt-2 text-xs text-subtle">
                  {t("overview.memoryFree", {
                    free: formatBytes(hardware.memoryAvailable),
                  })}
                </p>
              </div>

              <div className="rounded-lg border border-border bg-surface-1/60 p-3.5 sm:col-span-2 xl:col-span-12">
                <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-[11px] font-medium uppercase tracking-wide text-subtle">
                    <Gauge className="size-3.5" /> {t("overview.gpu")}
                  </div>
                  {metal?.available ? (
                    <Badge variant="success">
                      <Zap className="size-3" />
                      {metal.metalFamily ?? t("overview.metal")}
                    </Badge>
                  ) : cudaActive ? (
                    <Badge variant="success">
                      <Zap className="size-3" />
                      {t("overview.cudaVersion", {
                        version: cuda?.driverCudaVersion ?? "",
                      })}
                    </Badge>
                  ) : vulkan?.available ? (
                    <Badge variant="success">
                      <Zap className="size-3" />
                      {t("overview.vulkan")}
                    </Badge>
                  ) : (
                    <Badge variant="muted">{t("overview.gpuUnavailable")}</Badge>
                  )}
                </div>
                {gpu ? (
                  <>
                    <div className="grid gap-x-6 gap-y-4 sm:grid-cols-2 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)]">
                      <div className="min-w-0 sm:col-span-2 xl:col-span-1">
                        <p className="text-sm font-medium text-foreground">
                          {translateBackendText(displayGpuName)}
                        </p>
                        <p className="mt-1 text-[11px] text-subtle">
                          {gpu.vendor}
                          {gpu.adapterType ? ` · ${adapterLabel(gpu.adapterType)}` : ""}
                          {appleGpu ? (
                            <>
                              {gpuCores ? ` · ${t("overview.gpuCores", { count: gpuCores })}` : ""}
                            </>
                          ) : (
                            <>
                              {" · "}
                              {t("overview.driver")} {gpu.driverVersion ?? t("common.na")}
                              {gpu.computeCapability
                                ? ` · ${t("overview.computeCapability", {
                                    capability: gpu.computeCapability,
                                  })}`
                                : ""}
                            </>
                          )}
                        </p>
                      </div>
                      <div className="min-w-0 xl:pt-0.5">
                        <div className="flex items-baseline justify-between gap-3 text-xs">
                          <span className="text-muted-foreground">
                            {appleGpu ? t("overview.unifiedMemory") : t("overview.vram")}
                          </span>
                          <span className="shrink-0 tabular-nums text-foreground">
                            {appleGpu
                              ? formatBytes(vramTotal)
                              : vramTotal
                                ? t("overview.vramUsed", {
                                    used: formatBytes(vramUsed),
                                    total: formatBytes(vramTotal),
                                  })
                                : t("common.na")}
                          </span>
                        </div>
                        {appleGpu ? null : (
                          <Progress
                            className="mt-1.5"
                            value={vramPercent}
                            indicatorClassName={pressureTone(vramPercent)}
                          />
                        )}
                        {vramTotal ? (
                          <p className="mt-2 text-xs text-subtle">
                            {appleGpu
                              ? t("overview.unifiedMemoryHint")
                              : t("overview.vramFree", {
                                  free: formatBytes(Math.max(0, vramTotal - vramUsed)),
                                })}
                          </p>
                        ) : null}
                      </div>
                      <div className="min-w-0 xl:pt-0.5">
                        <div className="flex items-baseline justify-between gap-3 text-xs">
                          <span className="text-muted-foreground">
                            {t("overview.gpuUtilization")}
                          </span>
                          <span className="shrink-0 tabular-nums text-foreground">
                            {formatPercent(gpu.utilization)}
                          </span>
                        </div>
                        <Progress className="mt-1.5" value={gpu.utilization ?? 0} />
                      </div>
                    </div>
                    {otherGpus.length ? (
                      <div className="mt-3 space-y-1.5 border-t border-border/60 pt-2.5">
                        <p className="text-[11px] uppercase tracking-wide text-subtle">
                          {t("overview.otherGpus")}
                        </p>
                        {otherGpus.map((item, index) => (
                          <div
                            key={`${item.name}-${index}`}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/60 bg-surface-1/40 px-2.5 py-1.5"
                          >
                            <span className="min-w-0 truncate text-xs text-foreground">
                              {item.name}
                            </span>
                            <span className="text-xs text-subtle">
                              {item.vendor}
                              {item.adapterType ? ` · ${adapterLabel(item.adapterType)}` : ""}
                              {item.vramTotal ? ` · ${formatBytes(item.vramTotal)}` : ""}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </>
                ) : (
                  <p className="text-sm text-muted-foreground">{t("overview.noGpu")}</p>
                )}
              </div>
            </div>

            {gpuWarning ? (
              <div className="rounded-lg border border-warning/20 bg-warning/5 p-3 text-[11px] leading-relaxed text-warning">
                {translateBackendText(gpuWarning)}
              </div>
            ) : null}
            {!activeGpu?.available && activeGpu?.error ? (
              <div
                className={cn(
                  "rounded-lg border p-3 text-[11px] leading-relaxed",
                  !metal && cudaActive && cuda?.driverCompatible === false
                    ? "border-warning/20 bg-warning/5 text-warning"
                    : "border-border bg-surface-1/60 text-muted-foreground",
                )}
              >
                {translateBackendText(activeGpu.error)}
              </div>
            ) : null}
          </>
        )}
      </CardContent>
    </Card>
  );
}

export default function OverviewPage() {
  const { t } = useI18n();
  const models = useAppStore((state) => state.models);
  const deployments = useAppStore((state) => state.deployments);
  const runtime = useAppStore((state) => state.runtime);
  const hardware = useAppStore((state) => state.hardware);
  const scanModels = useAppStore((state) => state.scanModels);
  const scanProgress = useAppStore((state) => state.scanProgress);
  const [scanning, setScanning] = useState(false);

  const running = deployments.filter(
    (deployment) => deployment.status === "running" || deployment.status === "starting",
  );

  useEffect(() => {
    if (models.length === 0) {
      // The backend performs a startup scan; this only makes the first render resilient.
      const timer = window.setTimeout(() => {
        void useAppStore
          .getState()
          .refreshModels()
          .catch(() => undefined);
      }, 1500);
      return () => window.clearTimeout(timer);
    }
  }, [models.length]);

  const onScan = async () => {
    setScanning(true);
    try {
      await scanModels();
    } catch (error) {
      toast.error(t("errors.scanFailed"), normalizeError(error).message);
    } finally {
      setScanning(false);
    }
  };

  const recent = models.slice(0, 4);
  const runtimeBuild = activeRuntimeBuild(runtime, hardware);

  return (
    <div>
      <PageHeader
        title={t("overview.title")}
        description={t("overview.subtitle")}
        actions={
          <Button variant="secondary" onClick={onScan} loading={scanning}>
            <ScanLine className="size-4" />
            {t("common.scan")}
          </Button>
        }
      />

      {scanProgress ? (
        <div className="mb-5 flex items-center gap-3 rounded-xl border border-accent/20 bg-accent/5 px-4 py-3">
          <RefreshCw className="size-4 animate-spin text-accent" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-foreground">{t("models.scanProgress")}</span>
              <span className="text-muted-foreground">
                {scanProgress.current}/{scanProgress.total || "?"}
              </span>
            </div>
            <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
              {scanProgressLabel(scanProgress)}
            </p>
          </div>
          <Progress
            className="w-32"
            value={
              scanProgress.total > 0
                ? (scanProgress.current / scanProgress.total) * 100
                : 20
            }
          />
        </div>
      ) : null}

      <div className="space-y-5">
        <Card>
          <CardHeader>
            <div className="min-w-0">
              <CardTitle className="flex items-center gap-2">
                <Server className="size-4 text-accent" />
                {t("overview.runningServicesCount", { count: running.length })}
              </CardTitle>
            </div>
            <Link
              to="/deployments"
              className="shrink-0 text-xs text-muted-foreground transition-colors hover:text-foreground"
            >
              {t("overview.viewDeployments")}
              <ChevronRight className="ml-1 inline size-3.5" />
            </Link>
          </CardHeader>
          <CardContent>
            {runtime && !runtimeBuild?.available ? (
              <div className="mb-3 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-warning/20 bg-warning/5 px-3 py-2 text-[11px] text-warning">
                <span className="font-medium">
                  {t("overview.runtime")}: {t("settings.unavailable")}
                </span>
                <Link to="/settings" className="underline underline-offset-2">
                  {t("nav.settings")}
                </Link>
              </div>
            ) : null}

            {running.length > 0 ? (
              <div className="divide-y divide-border">
                {running.slice(0, 5).map((service) => (
                  <Link
                    key={service.id}
                    to={`/deployments/${service.id}`}
                    className="group flex flex-wrap items-center gap-3 py-3 first:pt-0 last:pb-0"
                  >
                    <div className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-border bg-surface-2 text-accent">
                      <Server className="size-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-foreground group-hover:text-accent">
                        {service.name}
                      </p>
                      <p className="truncate text-[11px] text-muted-foreground">
                        {service.serviceType === "embedding"
                          ? t("service.embedding")
                          : service.serviceType === "rerank"
                            ? t("service.rerank")
                            : t("service.chat")}
                        {" · "}
                        {service.modelName ?? t("common.unknown")}
                        {" · "}
                        {service.port}
                        {service.serviceType === "embedding" && service.embeddingDimension
                          ? ` · ${t("deployments.dimensionsShort", {
                              count: service.embeddingDimension,
                            })}`
                          : ""}
                      </p>
                    </div>
                    <div className="hidden text-right sm:block">
                      <p className="text-[11px] uppercase tracking-wide text-subtle">
                        {t("deployments.uptime")}
                      </p>
                      <p className="mt-0.5 font-mono text-xs text-foreground">
                        {formatDuration(service.uptimeSeconds)}
                      </p>
                    </div>
                    <DeploymentStatusBadge status={service.status} />
                    <ChevronRight className="size-4 text-subtle transition-transform group-hover:translate-x-0.5" />
                  </Link>
                ))}
                {running.length > 5 ? (
                  <p className="py-2 text-center text-[11px] text-subtle">
                    {t("overview.moreServices", { count: running.length - 5 })}
                  </p>
                ) : null}
              </div>
            ) : (
              <div className="flex flex-col gap-4 rounded-xl border border-dashed border-border p-5 sm:flex-row sm:items-center">
                <div className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-border bg-surface-2 text-accent">
                  <Server className="size-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-foreground">{t("overview.noService")}</p>
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                    {t("overview.noServiceBody")}
                  </p>
                </div>
                <Link to="/deployments" className="shrink-0">
                  <Button variant="secondary">
                    <Plus className="size-4" />
                    {t("overview.createDeployment")}
                  </Button>
                </Link>
              </div>
            )}
          </CardContent>
        </Card>

        <HardwareCard />

        <Card>
          <CardHeader>
            <div className="min-w-0">
              <CardTitle className="flex items-center gap-2">
                <Boxes className="size-4 text-accent" />
                {t("overview.modelLibraryCount", { count: models.length })}
              </CardTitle>
            </div>
            <Link
              to="/models"
              className="shrink-0 text-xs text-muted-foreground transition-colors hover:text-foreground"
            >
              {t("common.viewAll")} <ChevronRight className="inline size-3.5" />
            </Link>
          </CardHeader>
          <CardContent>
            {recent.length === 0 ? (
              <EmptyState
                icon={<HardDrive className="size-5" />}
                title={t("overview.noModels")}
                description={t("overview.noModelsBody")}
                className="border-0 py-8"
              />
            ) : (
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
                {recent.map((model) => (
                  <Link
                    key={model.id}
                    to="/models"
                    className="group rounded-lg border border-border bg-surface-1/50 p-3.5 transition-all duration-150 hover:-translate-y-0.5 hover:border-border-bright hover:bg-surface-2 hover:shadow-[0_12px_30px_-20px_rgba(0,0,0,0.5)]"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex size-8 items-center justify-center rounded-lg border border-border bg-surface-2 text-accent">
                        <Boxes className="size-4" />
                      </div>
                      <ModelStatusBadge status={model.status} />
                    </div>
                    <p className="mt-3 truncate text-sm font-medium text-foreground" title={model.name}>
                      {model.name}
                    </p>
                    <p className="mt-0.5 truncate text-[11px] text-subtle">
                      {model.quantization ?? model.format} ·{" "}
                      {formatBytes(model.size)}
                    </p>
                  </Link>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
