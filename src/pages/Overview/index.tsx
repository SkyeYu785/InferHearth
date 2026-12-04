import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  Activity,
  ArrowUpRight,
  Boxes,
  ChevronRight,
  Cpu,
  Database,
  Download,
  Gauge,
  HardDrive,
  Layers3,
  MemoryStick,
  Monitor,
  Plus,
  RefreshCw,
  Rocket,
  ScanLine,
  Server,
  Sparkles,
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
import { activeRuntimeBuild, gpuRuntimeBuild, platformLabel } from "@/utils/runtime";
import {
  formatBytes,
  formatDateTime,
  formatDuration,
  formatPercent,
  formatTime,
  percentOf,
} from "@/utils/format";
import { cn } from "@/utils/cn";

function StatCard({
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
    <Card className="p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-medium uppercase tracking-wide text-subtle">{label}</p>
          <p className="mt-2 text-2xl font-semibold tracking-tight text-foreground">{value}</p>
          {hint ? (
            <p
              className="mt-1 line-clamp-2 text-[11px] leading-snug text-muted-foreground"
              title={hint}
            >
              {hint}
            </p>
          ) : null}
        </div>
        <div
          className={cn(
            "flex size-9 shrink-0 items-center justify-center rounded-lg border",
            tones[tone],
          )}
        >
          <Icon className="size-4.5" />
        </div>
      </div>
    </Card>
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
            <div className="grid gap-4 sm:grid-cols-2">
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
            </div>

            <div className="rounded-lg border border-border bg-surface-1/60 p-3.5">
              <div className="mb-2 flex items-center justify-between">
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
                  {otherGpus.length ? (
                    <div className="mt-3 space-y-1.5 border-t border-border/60 pt-2.5">
                      <p className="text-[10px] uppercase tracking-wide text-subtle">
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
                          <span className="text-[10px] text-subtle">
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

            <p className="text-right text-[10px] text-subtle">
              {t("overview.detected", { time: formatTime(hardware.detectedAt) })}
            </p>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function RuntimeCard() {
  const { t } = useI18n();
  const runtime = useAppStore((state) => state.runtime);
  const hardware = useAppStore((state) => state.hardware);
  const build = activeRuntimeBuild(runtime, hardware);
  const gpuBuild = gpuRuntimeBuild(runtime);
  return (
    <Card className="relative overflow-hidden">
      <div className="absolute inset-0 bg-gradient-to-br from-accent/10 via-transparent to-transparent" />
      <CardHeader className="relative">
        <div className="min-w-0 flex-1">
          <CardTitle className="flex items-center gap-2">
            <Layers3 className="size-4 text-accent" />
            {t("overview.runtime")}
          </CardTitle>
          <CardDescription className="truncate" title={build?.path}>
            {build?.path ?? "llama.cpp"}
          </CardDescription>
        </div>
        <Badge variant={build?.available ? "success" : "warning"} className="shrink-0">
          {build?.available ? t("overview.runtimeReady") : t("overview.runtimeMissing")}
        </Badge>
      </CardHeader>
      <CardContent className="relative space-y-3">
        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-lg border border-border bg-surface-1/60 p-3">
            <p className="text-[10px] uppercase tracking-wide text-subtle">
              {t("settings.runtimePinned")}
            </p>
            <p className="mt-1 font-mono text-sm text-foreground">
              {runtime?.pinnedVersion ?? "b12921"}
            </p>
          </div>
          <div className="rounded-lg border border-border bg-surface-1/60 p-3">
            <p className="text-[10px] uppercase tracking-wide text-subtle">llama.cpp</p>
            <p className="mt-1 truncate text-sm text-foreground" title={build?.version ?? ""}>
              {build?.version?.split(" ")[0] ?? t("common.na")}
            </p>
          </div>
        </div>
        <div className="space-y-2 text-xs">
          <div className="flex items-center justify-between">
            <span className="text-muted-foreground">CPU</span>
            <Badge variant={runtime?.cpu.available ? "success" : "danger"}>
              {runtime?.cpu.available ? t("settings.available") : t("settings.unavailable")}
            </Badge>
          </div>
          {gpuBuild ? (
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">{gpuBuild.displayName}</span>
              <Badge variant={gpuBuild.available ? "success" : "muted"}>
                {gpuBuild.available ? t("settings.available") : t("settings.unavailable")}
              </Badge>
            </div>
          ) : null}
        </div>
        <Link
          to="/settings"
          className="flex items-center justify-between rounded-lg border border-border bg-surface-1/40 px-3 py-2 text-xs text-muted-foreground transition-colors hover:text-foreground"
        >
          {t("settings.refreshRuntime")}
          <ChevronRight className="size-3.5" />
        </Link>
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
  const appInfo = useAppStore((state) => state.appInfo);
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

      <div className="grid gap-5 xl:grid-cols-12">
        <Card className="relative overflow-hidden xl:col-span-8">
          <div className="hero-grid absolute inset-0 opacity-40" />
          <div className="absolute -right-24 -top-24 size-72 rounded-full bg-accent/10 blur-3xl" />
          <CardContent className="relative flex min-h-56 flex-col justify-between p-7">
            <div>
              <Badge variant="accent" className="mb-4">
                <Sparkles className="size-3" />
                llama.cpp
                {platformLabel(appInfo?.platform)
                  ? ` · ${platformLabel(appInfo?.platform)}`
                  : ""}
              </Badge>
              <h2 className="max-w-xl text-[30px] font-semibold leading-[1.15] tracking-tight text-foreground">
                {t("overview.heroTitle")}
              </h2>
              <p className="mt-3 max-w-lg text-sm leading-relaxed text-muted-foreground">
                {t("overview.heroBody")}
              </p>
            </div>
            <div className="mt-7 flex flex-wrap items-center gap-2.5">
              <Button variant="primary" onClick={pickAndImport} loading={busy}>
                <Download className="size-4" />
                {t("overview.addModel")}
              </Button>
              <Button variant="secondary" onClick={onScan} loading={scanning}>
                <ScanLine className="size-4" />
                {t("overview.scanModels")}
              </Button>
              <Link to="/deployments">
                <Button variant="ghost">
                  <Rocket className="size-4" />
                  {t("overview.createDeployment")}
                </Button>
              </Link>
              <div className="ml-auto hidden items-center gap-2 text-[11px] text-subtle lg:flex">
                <Activity className="size-3.5 text-accent" />
                {running.length > 1 ? (
                  <span className="text-muted-foreground">
                    {t("topbar.servicesRunning", { count: running.length })}
                  </span>
                ) : running[0] ? (
                  <span className="text-muted-foreground">
                    {running[0].modelName} · {running[0].apiBaseUrl}
                  </span>
                ) : (
                  <span>{t("overview.noService")}</span>
                )}
              </div>
            </div>
          </CardContent>
        </Card>

        <div className="xl:col-span-4">
          <RuntimeCard />
        </div>

        <div className="grid gap-4 sm:grid-cols-2 xl:col-span-4 xl:grid-cols-1">
          <StatCard
            icon={Boxes}
            label={t("overview.modelCount")}
            value={String(models.length)}
            hint={t("overview.models")}
          />
          <StatCard
            icon={Database}
            label={t("overview.totalSize")}
            value={formatBytes(totalSize)}
            hint={t("overview.recentModels")}
            tone="info"
          />
        </div>
        <div className="grid gap-4 sm:grid-cols-2 xl:col-span-4 xl:grid-cols-1">
          <StatCard
            icon={Server}
            label={t("overview.runningServices")}
            value={String(running.length)}
            hint={t("deployments.onlyOne")}
            tone="success"
          />
          <StatCard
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

        <div className="xl:col-span-4">
          <Card className="h-full">
            <CardHeader>
              <div className="min-w-0">
                <CardTitle className="flex items-center gap-2">
                  <Rocket className="size-4 text-accent" />
                  {t("overview.service")}
                </CardTitle>
                <CardDescription>{t("deployments.subtitle")}</CardDescription>
              </div>
            </CardHeader>
            <CardContent>
              {running.length > 0 ? (
                <div className="space-y-3">
                  <div className="space-y-2">
                    {running.slice(0, 3).map((service) => (
                      <Link
                        key={service.id}
                        to={`/deployments/${service.id}`}
                        className="flex items-center gap-2.5 rounded-lg border border-border bg-surface-1/50 px-3 py-2.5 transition-colors hover:border-border-bright hover:bg-surface-2"
                      >
                        <div className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-border bg-surface-2 text-accent">
                          <Server className="size-4" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-medium text-foreground">
                            {service.name}
                          </p>
                          <p className="truncate text-[10px] text-subtle">
                            {service.serviceType === "embedding"
                              ? t("service.embedding")
                              : service.serviceType === "rerank"
                                ? t("service.rerank")
                                : t("service.chat")}{" "}
                            · {service.port} · {formatDuration(service.uptimeSeconds)}
                            {service.serviceType === "embedding" &&
                            service.embeddingDimension
                              ? ` · ${service.embeddingDimension} dim`
                              : ""}
                          </p>
                        </div>
                        <DeploymentStatusBadge status={service.status} />
                      </Link>
                    ))}
                    {running.length > 3 ? (
                      <p className="text-center text-[10px] text-subtle">
                        {t("overview.moreServices", { count: running.length - 3 })}
                      </p>
                    ) : null}
                  </div>
                  <Link to="/deployments">
                    <Button variant="secondary" className="w-full">
                      {t("overview.viewDeployments")}
                      <ArrowUpRight className="size-3.5" />
                    </Button>
                  </Link>
                </div>
              ) : (
                <div className="space-y-4 py-2">
                  <div className="flex size-11 items-center justify-center rounded-xl border border-border bg-surface-2 text-subtle">
                    <Server className="size-5" />
                  </div>
                  <div>
                    <p className="text-sm font-medium text-foreground">
                      {t("overview.noService")}
                    </p>
                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                      {t("overview.noServiceBody")}
                    </p>
                  </div>
                  <Link to="/deployments">
                    <Button variant="primary" className="w-full">
                      <Plus className="size-4" />
                      {t("overview.createDeployment")}
                    </Button>
                  </Link>
                  <p className="text-center text-[10px] text-subtle">
                    {runtimeBuild?.available
                      ? `${runtimeBuild.displayName} ${runtimeBuild.version ?? ""}`
                      : t("overview.runtimeMissing")}
                  </p>
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="xl:col-span-7">
          <HardwareCard />
        </div>

        <Card className="xl:col-span-12">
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

      <p className="mt-5 text-center text-[10px] text-subtle">
        {t("overview.detected", { time: hardware ? formatDateTime(hardware.detectedAt) : "—" })}
        {hardware?.gpus.length ? ` · ${formatPercent(hardware.gpus[0].utilization)} GPU` : ""}
      </p>
    </div>
  );
}
