import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  Boxes,
  ChevronRight,
  Cpu,
  Database,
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
import { useModelImport } from "@/hooks/useModelImport";
import { toast } from "@/app/store/useToastStore";
import { normalizeError } from "@/utils/errors";
import { activeRuntimeBuild } from "@/utils/runtime";
import { formatBytes, formatDuration, formatPercent, formatTime, percentOf } from "@/utils/format";
import { cn } from "@/utils/cn";

function Metric({
  icon: Icon,
  label,
  value,
  hint,
  tone = "accent",
}: {
  icon: typeof Boxes;
  label: string;
  value: string;
  hint?: string;
  tone?: "accent" | "info" | "success" | "warning";
}) {
  const tones = {
    accent: "text-accent bg-accent/10 border-accent/20",
    info: "text-info bg-info/10 border-info/20",
    success: "text-success bg-success/10 border-success/20",
    warning: "text-warning bg-warning/10 border-warning/20",
  };
  return (
    <div className="flex min-w-0 items-start gap-3 bg-card p-4">
      <div
        className={cn(
          "flex size-8 shrink-0 items-center justify-center rounded-lg border",
          tones[tone],
        )}
      >
        <Icon className="size-4" />
      </div>
      <div className="min-w-0">
        <p className="text-[11px] font-medium uppercase tracking-wide text-subtle">{label}</p>
        <p className="mt-1 truncate text-lg font-semibold tracking-tight text-foreground" title={value}>
          {value}
        </p>
        {hint ? (
          <p className="mt-0.5 truncate text-[11px] text-muted-foreground" title={hint}>
            {hint}
          </p>
        ) : null}
      </div>
    </div>
  );
}

function HardwareCard() {
  const { t } = useI18n();
  const hardware = useAppStore((state) => state.hardware);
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
  const gpuHardware = metal ?? hardware?.cuda ?? null;
  const appleGpu = gpu?.vendor === "Apple";
  const gpuCores = metal?.gpuCores;
  const memoryUsed = hardware ? hardware.memoryTotal - hardware.memoryAvailable : 0;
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
        <Button variant="ghost" size="icon-sm" onClick={refresh} disabled={refreshing}>
          <RefreshCw className={cn("size-3.5", refreshing && "animate-spin")} />
        </Button>
      </CardHeader>
      <CardContent className="space-y-4">
        {!hardware ? (
          <div className="py-8 text-center text-sm text-muted-foreground">
            {t("common.loading")}
          </div>
        ) : (
          <>
            <div className="grid items-start gap-4 sm:grid-cols-2 xl:grid-cols-3">
              <div className="rounded-lg border border-border bg-surface-1/60 p-3.5">
                <div className="mb-2 flex items-center gap-2 text-[11px] font-medium uppercase tracking-wide text-subtle">
                  <Cpu className="size-3.5" /> {t("overview.cpu")}
                </div>
                <p className="truncate text-sm font-medium text-foreground" title={hardware.cpuBrand}>
                  {hardware.cpuBrand}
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

              <div className="rounded-lg border border-border bg-surface-1/60 p-3.5">
                <div className="mb-2 flex items-center gap-2 text-[11px] font-medium uppercase tracking-wide text-subtle">
                  <MemoryStick className="size-3.5" /> {t("overview.memory")}
                </div>
                <p className="text-sm font-medium text-foreground">
                  {formatBytes(memoryUsed)} / {formatBytes(hardware.memoryTotal)}
                </p>
                <Progress
                  className="mt-2.5"
                  value={percentOf(memoryUsed, hardware.memoryTotal)}
                />
                <p className="mt-2 text-[11px] text-subtle">
                  {t("overview.memoryUsed", {
                    used: formatBytes(memoryUsed),
                    total: formatBytes(hardware.memoryTotal),
                  })}
                </p>
              </div>

              <div className="rounded-lg border border-border bg-surface-1/60 p-3.5 sm:col-span-2 xl:col-span-1">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-[11px] font-medium uppercase tracking-wide text-subtle">
                    <Gauge className="size-3.5" /> {t("overview.gpu")}
                  </div>
                  {metal?.available ? (
                    <Badge variant="success">
                      <Zap className="size-3" />
                      {metal.metalFamily ?? t("overview.metal")}
                    </Badge>
                  ) : hardware.cuda.available ? (
                    <Badge variant="success">
                      <Zap className="size-3" />
                      {t("overview.cudaVersion", {
                        version: hardware.cuda.driverCudaVersion ?? "",
                      })}
                    </Badge>
                  ) : (
                    <Badge variant="muted">{t("overview.gpuUnavailable")}</Badge>
                  )}
                </div>
                {gpu ? (
                  <>
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <p className="text-sm font-medium text-foreground">{gpu.name}</p>
                      <p className="text-[11px] text-subtle">
                        {gpu.vendor}
                        {gpu.adapterType ? ` · ${adapterLabel(gpu.adapterType)}` : ""}
                        {appleGpu ? (
                          <>
                            {gpuCores ? ` · ${t("overview.gpuCores", { count: gpuCores })}` : ""}
                            {metal?.metalFamily ? ` · ${metal.metalFamily}` : ""}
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
                    <div className="mt-2.5 flex items-center justify-between text-[11px] text-muted-foreground">
                      <span>{appleGpu ? t("overview.unifiedMemory") : t("overview.vram")}</span>
                      <span>
                        {appleGpu
                          ? formatBytes(gpu.vramTotal)
                          : gpu.vramTotal
                            ? t("overview.vramUsed", {
                                used: formatBytes(gpu.vramUsed),
                                total: formatBytes(gpu.vramTotal),
                              })
                            : t("common.na")}
                      </span>
                    </div>
                    {appleGpu ? null : (
                      <Progress
                        className="mt-1.5"
                        value={percentOf(gpu.vramUsed, gpu.vramTotal)}
                        indicatorClassName="bg-info"
                      />
                    )}
                    {gpu.vramTotal ? (
                      <p className="mt-2 text-[11px] text-subtle">
                        {appleGpu
                          ? t("overview.unifiedMemoryHint")
                          : t("overview.vramFree", {
                              free: formatBytes(
                                Math.max(0, gpu.vramTotal - (gpu.vramUsed ?? 0)),
                              ),
                            })}
                      </p>
                    ) : null}
                    <div className="mt-2.5 flex items-center justify-between text-[11px] text-muted-foreground">
                      <span>{t("overview.gpuUtilization")}</span>
                      <span>{formatPercent(gpu.utilization)}</span>
                    </div>
                    <Progress className="mt-1.5" value={gpu.utilization ?? 0} />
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
                            <span className="min-w-0 truncate text-[11px] text-foreground">
                              {item.name}
                            </span>
                            <span className="text-[11px] text-subtle">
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

            {gpuHardware?.warning ? (
              <div
                className={cn(
                  "rounded-lg border p-3 text-[11px] leading-relaxed",
                  metal
                    ? "border-border bg-surface-1/60 text-muted-foreground"
                    : "border-warning/20 bg-warning/5 text-warning",
                )}
              >
                {translateBackendText(gpuHardware.warning)}
              </div>
            ) : null}
            {!gpuHardware?.available && gpuHardware?.error ? (
              <div
                className={cn(
                  "rounded-lg border p-3 text-[11px] leading-relaxed",
                  !metal && hardware.cuda.driverCompatible === false
                    ? "border-warning/20 bg-warning/5 text-warning"
                    : "border-border bg-surface-1/60 text-muted-foreground",
                )}
              >
                {translateBackendText(gpuHardware.error)}
              </div>
            ) : null}

            <p className="text-right text-[11px] text-subtle">
              {t("overview.detected", { time: formatTime(hardware.detectedAt) })}
            </p>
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
  const settings = useAppStore((state) => state.settings);
  const { pickAndImport, busy } = useModelImport();
  const [scanning, setScanning] = useState(false);

  const running = deployments.filter(
    (deployment) => deployment.status === "running" || deployment.status === "starting",
  );
  const totalSize = models.reduce((sum, model) => sum + model.size, 0);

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
          <>
            <Button variant="secondary" onClick={onScan} loading={scanning}>
              <ScanLine className="size-4" />
              {t("common.scan")}
            </Button>
            <Button variant="primary" onClick={pickAndImport} loading={busy}>
              <Plus className="size-4" />
              {t("overview.addModel")}
            </Button>
          </>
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
        <Card className="overflow-hidden">
          <div className="grid gap-px bg-border sm:grid-cols-2 xl:grid-cols-4">
            <Metric
              icon={Boxes}
              label={t("overview.modelCount")}
              value={String(models.length)}
              hint={t("overview.models")}
            />
            <Metric
              icon={Database}
              label={t("overview.totalSize")}
              value={formatBytes(totalSize)}
              hint={t("overview.recentModels")}
              tone="info"
            />
            <Metric
              icon={Server}
              label={t("overview.runningServices")}
              value={String(running.length)}
              hint={
                running[0]
                  ? (running[0].modelName ?? running[0].name)
                  : t("topbar.idle")
              }
              tone="success"
            />
            <Metric
              icon={Zap}
              label={t("overview.gpu")}
              value={
                hardware?.metal?.available
                  ? "Metal"
                  : hardware?.cuda.available
                    ? t("topbar.cuda")
                    : t("topbar.cpu")
              }
              hint={hardware?.gpus[0]?.name ?? t("overview.noGpu")}
              tone="warning"
            />
          </div>
        </Card>

        <Card>
          <CardHeader>
            <div className="min-w-0">
              <CardTitle className="flex items-center gap-2">
                <Server className="size-4 text-accent" />
                {t("overview.runningServices")}
              </CardTitle>
              <CardDescription>{t("deployments.subtitle")}</CardDescription>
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
                          ? ` · ${service.embeddingDimension} dim`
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
                {t("overview.recentModels")}
              </CardTitle>
              <CardDescription
                className="truncate"
                title={
                  settings?.modelDirectory
                    ? `${t("overview.modelDir")}: ${settings.modelDirectory}`
                    : undefined
                }
              >
                {t("overview.modelDir")}: <span className="font-mono">{settings?.modelDirectory}</span>
              </CardDescription>
            </div>
            <Link to="/models" className="text-xs text-muted-foreground hover:text-foreground">
              {t("common.viewAll")} <ChevronRight className="inline size-3.5" />
            </Link>
          </CardHeader>
          <CardContent>
            {recent.length === 0 ? (
              <EmptyState
                icon={<HardDrive className="size-5" />}
                title={t("overview.noModels")}
                description={t("overview.noModelsBody")}
                className="py-10"
              />
            ) : (
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
                {recent.map((model) => (
                  <Link
                    key={model.id}
                    to="/models"
                    className="group rounded-lg border border-border bg-surface-1/50 p-3.5 transition-colors hover:border-border-bright hover:bg-surface-2"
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
