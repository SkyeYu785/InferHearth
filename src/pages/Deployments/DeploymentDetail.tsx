import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Boxes,
  Copy,
  Cpu,
  Gauge,
  HardDrive,
  HeartPulse,
  KeyRound,
  Layers,
  ListFilter,
  Lock,
  MemoryStick,
  MessageSquare,
  Pencil,
  Play,
  RotateCw,
  Server,
  Square,
  Terminal,
  Trash2,
  Zap,
} from "lucide-react";
import { useAppStore } from "@/app/store/useAppStore";
import { toast } from "@/app/store/useToastStore";
import { useI18n } from "@/i18n/useI18n";
import { translateBackendText } from "@/i18n/backendText";
import { PageHeader } from "@/components/layout/PageHeader";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/common/Card";
import { Button } from "@/components/common/Button";
import { Badge } from "@/components/common/Badge";
import { Progress } from "@/components/common/Switch";
import { ConfirmDialog } from "@/components/common/Dialog";
import { CopyButton } from "@/components/common/CopyButton";
import { DeploymentStatusBadge, ModelStatusBadge } from "@/components/common/StatusBadge";
import { ChatPanel } from "@/components/deployment/ChatPanel";
import { InferenceTestPanel } from "@/components/deployment/InferenceTestPanel";
import { LogViewer } from "@/components/deployment/LogViewer";
import { DeploymentFormDialog } from "./DeploymentFormDialog";
import {
  deleteDeployment,
  getDeployment,
  getDeploymentApiKey,
  getDeploymentMetrics,
  getDeploymentTokenUsage,
  restartDeployment,
  startDeployment,
  stopDeployment,
} from "@/services/deployments";
import { normalizeError } from "@/utils/errors";
import {
  copyText,
  formatBytes,
  formatDateTime,
  formatDuration,
  formatPercent,
  formatTime,
  formatTokenCount,
  formatTokenRate,
  percentOf,
} from "@/utils/format";
import { cn } from "@/utils/cn";

type Tab = "overview" | "chat" | "test" | "logs";

function StatTile({
  icon: Icon,
  label,
  value,
  hint,
  progress,
  tone = "accent",
}: {
  icon: typeof Cpu;
  label: string;
  value: string;
  hint?: string;
  progress?: number;
  tone?: "accent" | "info" | "success" | "warning" | "danger";
}) {
  return (
    <div className="flex min-w-0 flex-col rounded-lg border border-border bg-surface-1/50 p-3">
      <span className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-subtle">
        <Icon className="size-3 shrink-0" />
        {label}
      </span>
      <p className="mt-1.5 break-words text-lg font-semibold tracking-tight text-foreground tabular-nums">
        {value}
      </p>
      {hint ? (
        <p className="mt-0.5 break-words text-[11px] leading-relaxed text-muted-foreground">
          {hint}
        </p>
      ) : null}
      {progress !== undefined ? (
        <div className={hint ? "mt-auto pt-2.5" : "mt-auto pt-2"}>
          <Progress
            value={progress}
            indicatorClassName={
              tone === "info"
                ? "bg-info"
                : tone === "success"
                  ? "bg-success"
                  : tone === "warning"
                    ? "bg-warning"
                    : tone === "danger"
                      ? "bg-danger"
                      : undefined
            }
          />
        </div>
      ) : null}
    </div>
  );
}

function ConfigRow({
  label,
  value,
  mono = true,
  copy,
  title,
}: {
  label: string;
  value: ReactNode;
  mono?: boolean;
  copy?: string;
  title?: string;
}) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-border py-1.5 last:border-0">
      <span className="shrink-0 whitespace-nowrap text-xs text-muted-foreground">{label}</span>
      <span className="flex min-w-0 items-center gap-1">
        <span
          title={title}
          className={cn("min-w-0 truncate text-right text-xs text-foreground", mono && "font-mono")}
        >
          {value}
        </span>
        {copy ? <CopyButton value={copy} /> : null}
      </span>
    </div>
  );
}

export default function DeploymentDetailPage() {
  const { t } = useI18n();
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const deployments = useAppStore((state) => state.deployments);
  const metrics = useAppStore((state) => state.metrics);
  const upsertDeployment = useAppStore((state) => state.upsertDeployment);
  const removeDeployment = useAppStore((state) => state.removeDeployment);
  const lastRunUsage = useAppStore((state) => state.lastRunUsage);
  const rememberRunUsage = useAppStore((state) => state.rememberRunUsage);
  const deployment = deployments.find((item) => item.id === id);
  const [loading, setLoading] = useState(!deployment);
  const [notFound, setNotFound] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [stopOpen, setStopOpen] = useState(false);
  const [restartOpen, setRestartOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [copyingKey, setCopyingKey] = useState(false);

  const tabParam = searchParams.get("tab") as Tab | null;
  const isChatService = deployment?.serviceType === "chat";
  const tab: Tab =
    tabParam === "logs"
      ? "logs"
      : tabParam === "chat" && isChatService
        ? "chat"
        : tabParam === "test" && !isChatService
          ? "test"
          : "overview";

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    setLoading(true);
    getDeployment(id)
      .then((item) => {
        if (!cancelled) {
          upsertDeployment(item);
          setNotFound(false);
        }
      })
      .catch(() => {
        if (!cancelled && !deployment) setNotFound(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  useEffect(() => {
    if (!id || deployment?.status !== "running") return;
    let cancelled = false;
    const refreshMetrics = () => {
      void getDeploymentMetrics(id)
        .then((value) => {
          if (!cancelled && value) useAppStore.getState().setMetrics(value);
        })
        .catch(() => undefined);
    };
    refreshMetrics();
    const timer = window.setInterval(refreshMetrics, 5000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [id, deployment?.status]);

  // Status transitions depend on a push event from the backend. Reconcile against the
  // source of truth while a service is starting or stopping so a missed event can never
  // leave the page showing a stale transitional state.
  useEffect(() => {
    if (!id || (deployment?.status !== "starting" && deployment?.status !== "stopping")) {
      return;
    }
    let cancelled = false;
    const reconcile = () => {
      void getDeployment(id)
        .then((item) => {
          if (!cancelled) upsertDeployment(item);
        })
        .catch(() => undefined);
    };
    const timer = window.setInterval(reconcile, 1500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [id, deployment?.status, upsertDeployment]);

  const setTab = (next: Tab) => {
    setSearchParams(next === "overview" ? {} : { tab: next });
  };

  const metric = id ? metrics[id] : undefined;

  const copyApiKey = async () => {
    if (!deployment) return;
    setCopyingKey(true);
    try {
      const key = await getDeploymentApiKey(deployment.id);
      await copyText(key);
      toast.success(t("deployments.apiKeyCopied"));
    } catch (error) {
      toast.error(t("errors.copyFailed"), normalizeError(error).message);
    } finally {
      setCopyingKey(false);
    }
  };

  const curl = useMemo(() => {
    if (!deployment) return "";
    const base = deployment.apiBaseUrl ?? `http://${deployment.host}:${deployment.port}`;
    const alias = deployment.modelAlias;
    const auth = deployment.apiKeyEnabled ? ' \\\n  -H "Authorization: Bearer <API_KEY>"' : "";
    if (deployment.serviceType === "embedding") {
      return `curl ${base}/v1/embeddings \\
  -H "Content-Type: application/json"${auth} \\
  -d '{"model":"${alias}","input":"Hello from InferHearth"}'`;
    }
    if (deployment.serviceType === "rerank") {
      return `curl ${base}/rerank \\
  -H "Content-Type: application/json"${auth} \\
  -d '{"query":"What is machine learning?","documents":["A machine is a physical system.","Machine learning learns from data."]}'`;
    }
    return `curl ${base}/v1/chat/completions \\
  -H "Content-Type: application/json"${auth} \\
  -d '{"model":"${alias}","messages":[{"role":"user","content":"Hello!"}]}'`;
  }, [deployment]);

  const run = async (action: "start" | "stop" | "restart") => {
    if (!id) return;
    setBusy(action);
    try {
      if (action === "stop") {
        // Snapshot the counters with a token-only read: it must not delay the stop with
        // CPU or GPU sampling, and the counters disappear with the process.
        const snapshot = await getDeploymentTokenUsage(id).catch(() => null);
        if (snapshot) rememberRunUsage(id, snapshot);
      }
      const result =
        action === "start"
          ? await startDeployment(id)
          : action === "stop"
            ? await stopDeployment(id)
            : await restartDeployment(id);
      upsertDeployment(result);
      toast.success(
        action === "start"
          ? t("deployments.startSuccess")
          : action === "stop"
            ? t("deployments.stopSuccess")
            : t("deployments.restartSuccess"),
        result.name,
      );
      return true;
    } catch (error) {
      toast.error(
        action === "stop"
          ? t("errors.stopFailed")
          : action === "restart"
            ? t("errors.restartFailed")
            : t("errors.startFailed"),
        normalizeError(error).message,
      );
      return false;
    } finally {
      setBusy(null);
    }
  };

  const onStop = async () => {
    const ok = await run("stop");
    if (ok) setStopOpen(false);
  };

  const onRestart = async () => {
    const ok = await run("restart");
    if (ok) setRestartOpen(false);
  };

  const onDelete = async () => {
    if (!id || !deployment) return;
    setDeleting(true);
    try {
      await deleteDeployment(id);
      removeDeployment(id);
      toast.success(t("toast.deploymentDeleted"), deployment.name);
      navigate("/deployments");
    } catch (error) {
      toast.error(t("errors.deleteFailed"), normalizeError(error).message);
    } finally {
      setDeleting(false);
    }
  };

  if (loading && !deployment) {
    return <div className="py-24 text-center text-sm text-muted-foreground">{t("common.loading")}</div>;
  }

  if (notFound || !deployment) {
    return (
      <div className="flex flex-col items-center justify-center py-24">
        <p className="text-sm text-muted-foreground">{t("deployments.notFound")}</p>
        <Link to="/deployments" className="mt-4">
          <Button variant="secondary">
            <ArrowLeft className="size-4" />
            {t("common.back")}
          </Button>
        </Link>
      </div>
    );
  }

  const active =
    deployment.status === "running" ||
    deployment.status === "starting" ||
    deployment.status === "stopping";
  const running = deployment.status === "running";
  const cpu = metric?.cpuPercent;
  const instanceMemory = metric?.memoryBytes;
  // Apple Silicon has one memory pool shared by CPU and GPU: the Metal device's "unified
  // memory" total is the host total, and the GPU in-use figure is a subset of host used
  // memory. Rendering both would count the same pool twice, so Metal deployments replace
  // the system-memory tile with one shared-pool tile, and move the context window out of
  // the configuration rows into the slot that frees up.
  const unifiedMemory = deployment.runtimeType === "metal";
  const baseUrl = deployment.apiBaseUrl ?? `http://${deployment.host}:${deployment.port}`;
  const modelAliasValue = deployment.modelAlias;
  const endpointPath =
    deployment.serviceType === "embedding"
      ? "/v1/embeddings"
      : deployment.serviceType === "rerank"
        ? "/rerank"
        : "/v1/chat/completions";
  const openAiBaseUrl =
    deployment.serviceType === "rerank" ? null : `${baseUrl.replace(/\/+$/, "")}/v1`;
  const modelFileName = deployment.modelPath?.split(/[\\/]/).pop() ?? null;
  const systemMemory =
    metric?.systemMemoryUsed != null && metric?.systemMemoryTotal != null
      ? { used: metric.systemMemoryUsed, total: metric.systemMemoryTotal }
      : null;
  const systemMemoryPercent = systemMemory
    ? percentOf(systemMemory.used, systemMemory.total)
    : null;
  const systemMemoryFree = systemMemory
    ? Math.max(0, systemMemory.total - systemMemory.used)
    : null;
  const instanceMemoryShare = systemMemory
    ? percentOf(instanceMemory, systemMemory.total)
    : null;
  const systemMemoryTone =
    (systemMemoryPercent ?? 0) >= 95
      ? "danger"
      : (systemMemoryPercent ?? 0) >= 80
        ? "warning"
        : "accent";
  const gpuUtil = metric?.gpuUtilization;
  const vramUsed = metric?.gpuMemoryUsed;
  const vramTotal = metric?.gpuMemoryTotal;
  const vramScope =
    metric?.gpuMemoryScope === "process" ? t("overview.vramProcess") : t("overview.vramDevice");
  const serverContext = deployment.serverContextSize ?? deployment.contextSize;
  const lastRun = id ? lastRunUsage[id] : undefined;
  // A stopped run keeps its final token totals for the lifetime of the app session, the
  // same way the chat transcript does; the row is relabeled so it never reads as live.
  const usage = running ? metric : lastRun;
  const hasTokenUsage = usage?.promptTokens != null || usage?.generatedTokens != null;

  return (
    <div>
      <div className="mb-4">
        <Link
          to="/deployments"
          className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-3.5" />
          {t("deployments.title")}
        </Link>
      </div>

      <PageHeader
        title={
          <span className="flex items-center gap-3">
            {deployment.name}
            <DeploymentStatusBadge status={deployment.status} />
          </span>
        }
        description={
          <span className="flex flex-wrap items-center gap-2">
            <span>{deployment.modelName ?? deployment.modelId}</span>
            <span className="text-subtle">·</span>
            <span className="inline-flex items-center gap-1">
              {deployment.serviceType === "embedding" ? (
                <Boxes className="size-3 text-accent" />
              ) : deployment.serviceType === "rerank" ? (
                <ListFilter className="size-3 text-accent" />
              ) : (
                <MessageSquare className="size-3 text-accent" />
              )}
              {deployment.serviceType === "embedding"
                ? t("service.embedding")
                : deployment.serviceType === "rerank"
                  ? t("service.rerank")
                  : t("service.chat")}
            </span>
            <span className="text-subtle">·</span>
            <span className="inline-flex items-center gap-1">
              {deployment.runtimeType === "cpu" ? (
                <Cpu className="size-3 text-subtle" />
              ) : (
                <Zap className="size-3 text-info" />
              )}
              {deployment.runtimeType.toUpperCase()}
            </span>
            {deployment.serviceType === "embedding" && deployment.embeddingDimension ? (
              <>
                <span className="text-subtle">·</span>
                <span className="font-mono text-[11px]">
                  {t("deployments.dimensionsShort", {
                    count: deployment.embeddingDimension,
                  })}
                </span>
              </>
            ) : null}
          </span>
        }
        actions={
          <>
            {running || deployment.status === "starting" ? (
              <Button
                variant="danger"
                onClick={() => setStopOpen(true)}
                loading={busy === "stop"}
                disabled={deployment.status === "stopping"}
              >
                <Square className="size-4" />
                {t("deployments.stop")}
              </Button>
            ) : (
              <Button
                variant="primary"
                onClick={() => void run("start")}
                loading={busy === "start"}
                disabled={deployment.status === "stopping"}
              >
                <Play className="size-4" />
                {t("deployments.start")}
              </Button>
            )}
            {running ? (
              <Button
                variant="secondary"
                onClick={() => setRestartOpen(true)}
                loading={busy === "restart"}
              >
                <RotateCw className="size-4" />
                {t("deployments.restart")}
              </Button>
            ) : null}
          </>
        }
      />

      <div className="mb-5 inline-flex rounded-lg border border-border bg-surface-1 p-1">
        {(
          [
            { key: "overview", label: t("deployments.overview"), icon: Gauge },
            isChatService
              ? { key: "chat", label: t("deployments.chat"), icon: MessageSquare }
              : { key: "test", label: t("deployments.apiTest"), icon: ListFilter },
            { key: "logs", label: t("deployments.logs"), icon: Terminal },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => setTab(item.key as Tab)}
              className={cn(
                "flex items-center gap-2 rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors",
                tab === item.key
                  ? "bg-surface-3 text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Icon className="size-3.5" />
              {item.label}
            </button>
          );
        })}
      </div>

      {deployment.error && deployment.status === "failed" ? (
        <div className="mb-5 flex items-start gap-3 rounded-xl border border-danger/30 bg-danger/10 p-4">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-danger" />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold text-danger">{t("deployments.lastError")}</p>
            <p className="mt-1 break-words text-xs leading-relaxed text-danger">
              {translateBackendText(deployment.error)}
            </p>
            <p className="mt-1.5 text-xs text-danger/70">{t("deployments.failedHint")}</p>
          </div>
          <Button variant="danger" size="sm" onClick={() => setTab("logs")}>
            {t("deployments.logs")}
          </Button>
        </div>
      ) : null}

      {tab === "overview" ? (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
          <Card className="min-w-0 xl:col-span-12">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Activity className="size-4 text-accent" />
                {t("deployments.metrics")}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
                <StatTile
                  icon={Cpu}
                  label="CPU"
                  value={
                    cpu !== null && cpu !== undefined
                      ? formatPercent(cpu)
                      : t("common.na")
                  }
                  hint={cpu !== null && cpu !== undefined ? t("overview.cpuTotalShare") : undefined}
                  progress={cpu !== null && cpu !== undefined ? Math.min(100, cpu) : undefined}
                />
                <StatTile
                  icon={MemoryStick}
                  label={t("overview.instanceMemory")}
                  value={
                    instanceMemory !== null && instanceMemory !== undefined
                      ? formatBytes(instanceMemory)
                      : t("common.na")
                  }
                  hint={
                    systemMemory
                      ? unifiedMemory
                        ? t("overview.memoryShareUnified", {
                            percent: formatPercent(instanceMemoryShare),
                          })
                        : `${t("overview.memoryShare", {
                            percent: formatPercent(instanceMemoryShare),
                          })} · ${t("overview.memoryFree", {
                            free: formatBytes(systemMemoryFree),
                          })}`
                      : undefined
                  }
                  progress={instanceMemoryShare ?? undefined}
                  tone="info"
                />
                <StatTile
                  icon={Gauge}
                  label={t("overview.gpu")}
                  value={
                    gpuUtil !== null && gpuUtil !== undefined
                      ? formatPercent(gpuUtil)
                      : t("common.na")
                  }
                  hint={metric ? (metric.gpuName ?? t("common.na")) : undefined}
                  progress={gpuUtil !== null && gpuUtil !== undefined ? gpuUtil : undefined}
                />
                {unifiedMemory ? (
                  <StatTile
                    icon={MemoryStick}
                    label={t("overview.unifiedMemory")}
                    value={
                      systemMemory
                        ? `${formatBytes(systemMemory.used)} / ${formatBytes(systemMemory.total)}`
                        : t("common.na")
                    }
                    hint={
                      systemMemory
                        ? t("overview.unifiedMemoryFree", {
                            free: formatBytes(systemMemoryFree),
                          })
                        : undefined
                    }
                    progress={systemMemoryPercent ?? undefined}
                    tone={systemMemoryTone}
                  />
                ) : (
                  <StatTile
                    icon={HardDrive}
                    label={t("overview.vram")}
                    value={
                      vramTotal
                        ? `${formatBytes(vramUsed)} / ${formatBytes(vramTotal)}`
                        : t("common.na")
                    }
                    hint={
                      vramTotal
                        ? `${vramScope} · ${t("overview.vramFree", {
                            free: formatBytes(Math.max(0, vramTotal - (vramUsed ?? 0))),
                          })}`
                        : undefined
                    }
                    progress={percentOf(vramUsed, vramTotal)}
                    tone="warning"
                  />
                )}
              </div>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
                <StatTile
                  icon={HeartPulse}
                  label={t("deployments.uptime")}
                  value={formatDuration(deployment.uptimeSeconds)}
                  hint={deployment.startedAt ? formatDateTime(deployment.startedAt) : undefined}
                  tone="success"
                />
                <StatTile
                  icon={Server}
                  label={t("deployments.pid")}
                  value={deployment.pid ? String(deployment.pid) : "—"}
                  hint={deployment.exitCode != null ? `${t("deployments.exitCode")} ${deployment.exitCode}` : undefined}
                />
                <StatTile
                  icon={HeartPulse}
                  label={t("deployments.lastHealth")}
                  value={deployment.lastHealthAt ? formatTime(deployment.lastHealthAt) : "—"}
                  hint={
                    deployment.lastHealthAt
                      ? formatDateTime(deployment.lastHealthAt)
                      : running
                        ? t("status.running")
                        : t("status.stopped")
                  }
                />
                <StatTile
                  icon={Layers}
                  label={t("deployments.contextWindow")}
                  value={t("deployments.contextWindowValue", {
                    tokens: formatTokenCount(serverContext),
                  })}
                  hint={t("deployments.contextWindowHint")}
                />
              </div>
              {hasTokenUsage ? (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border/60 pt-3 text-[11px] text-subtle">
                  <span className="flex items-center gap-1.5 font-medium">
                    <Activity className="size-3" />
                    {running ? t("deployments.tokenUsage") : t("deployments.tokenUsageLastRun")}
                  </span>
                  <span>
                    {t("deployments.tokenInput")}{" "}
                    <span className="font-mono text-foreground tabular-nums">
                      {formatTokenCount(usage?.promptTokens)}
                    </span>
                  </span>
                  {isChatService ? (
                    <span>
                      {t("deployments.tokenOutput")}{" "}
                      <span className="font-mono text-foreground tabular-nums">
                        {formatTokenCount(usage?.generatedTokens)}
                      </span>
                    </span>
                  ) : null}
                  {usage?.promptCachedTokens != null && (usage.promptTokens ?? 0) > 0 ? (
                    <span>
                      {t("deployments.cacheHit", {
                        percent: formatPercent(
                          (usage.promptCachedTokens / (usage.promptTokens ?? 1)) * 100,
                        ),
                      })}
                    </span>
                  ) : null}
                  {isChatService ? (
                    <span className="ml-auto font-mono text-muted-foreground tabular-nums">
                      {t("deployments.tokenRateAverage", {
                        rate: formatTokenRate(usage?.tokensPerSecond),
                      })}
                    </span>
                  ) : null}
                </div>
              ) : null}
              {deployment.status === "starting" ? (
                <div className="flex items-center gap-3 rounded-lg border border-warning/25 bg-warning/5 px-3 py-2.5 text-xs text-warning">
                  <span className="size-1.5 animate-pulse rounded-full bg-warning" />
                  {t("deployments.startingHint")}
                </div>
              ) : null}
            </CardContent>
          </Card>

          <Card className="min-w-0 xl:col-span-8">
            <CardHeader>
              <div className="min-w-0">
                <CardTitle className="flex items-center gap-2">
                  <KeyRound className="size-4 text-accent" />
                  {t("deployments.api")}
                </CardTitle>
                <CardDescription className="font-mono text-[11px]">
                  POST {endpointPath}
                </CardDescription>
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              <div>
                <ConfigRow
                  label={t("deployments.apiBase")}
                  value={baseUrl}
                  title={baseUrl}
                  copy={baseUrl}
                />
                {openAiBaseUrl ? (
                  <ConfigRow
                    label={t("deployments.openaiBase")}
                    value={openAiBaseUrl}
                    title={openAiBaseUrl}
                    copy={openAiBaseUrl}
                  />
                ) : null}
                <ConfigRow
                  label={t("deployments.modelAlias")}
                  value={modelAliasValue}
                  title={modelAliasValue}
                  copy={modelAliasValue}
                />
                <div className="flex items-center justify-between gap-3 py-2.5">
                  <span className="shrink-0 whitespace-nowrap text-xs text-muted-foreground">
                    {t("deployments.apiKey")}
                  </span>
                  <div className="flex min-w-0 items-center gap-1.5">
                    <Badge variant={deployment.apiKeyEnabled ? "accent" : "muted"}>
                      {deployment.apiKeyEnabled ? t("common.enabled") : t("common.disabled")}
                    </Badge>
                    {deployment.apiKeyEnabled && deployment.apiKeySet ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => void copyApiKey()}
                        loading={copyingKey}
                        title={t("deployments.copyApiKey")}
                      >
                        {copyingKey ? null : <Copy className="size-3.5" />}
                        {t("deployments.copyApiKey")}
                      </Button>
                    ) : null}
                  </div>
                </div>
              </div>
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                {deployment.apiKeyEnabled
                  ? t("deployments.apiKeyChangeHint")
                  : t("deployments.apiKeyDisabledHint")}
              </p>
              <div className="rounded-lg border border-border bg-terminal p-3">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-[11px] uppercase tracking-wide text-terminal-muted">
                    curl
                  </span>
                  <CopyButton value={curl} />
                </div>
                <pre className="scrollbar max-h-40 overflow-auto whitespace-pre font-mono text-[11px] leading-relaxed text-terminal-foreground">
                  {curl}
                </pre>
                {deployment.apiKeyEnabled ? (
                  <p className="mt-2 border-t border-terminal-muted/25 pt-2 text-[11px] leading-relaxed text-terminal-muted">
                    {t("deployments.curlApiKeyHint")}
                  </p>
                ) : null}
              </div>
            </CardContent>
          </Card>

          <Card className="flex min-w-0 flex-col xl:col-span-4">
            <CardHeader>
              <div className="min-w-0">
                <CardTitle className="flex items-center gap-2">
                  <Boxes className="size-4 text-accent" />
                  {t("deployments.config")}
                </CardTitle>
              </div>
              <Button
                variant="secondary"
                size="sm"
                disabled={active}
                onClick={() => setEditOpen(true)}
                title={active ? t("deployments.configLocked") : undefined}
              >
                <Pencil className="size-3.5" />
                {t("common.edit")}
              </Button>
            </CardHeader>
            <CardContent className="flex flex-1 flex-col">
              {active ? (
                <div className="mb-2 flex items-start gap-2 rounded-lg border border-warning/25 bg-warning/5 px-3 py-2 text-[11px] leading-relaxed text-warning">
                  <Lock className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                  {t("deployments.configLocked")}
                </div>
              ) : null}
              <div>
                {modelFileName ? (
                  <ConfigRow
                    label={t("deployments.modelFile")}
                    value={modelFileName}
                    title={deployment.modelPath ?? undefined}
                    copy={deployment.modelPath ?? undefined}
                  />
                ) : null}
                <ConfigRow
                  label={t("deployments.gpuLayers")}
                  value={deployment.gpuLayers < 0 ? t("common.auto") : deployment.gpuLayers}
                  mono={deployment.gpuLayers >= 0}
                />
                <ConfigRow
                  label={t("deployments.threads")}
                  value={deployment.threads === 0 ? t("common.auto") : deployment.threads}
                  mono={deployment.threads !== 0}
                />
                <ConfigRow label={t("deployments.batch")} value={deployment.batchSize} />
                <ConfigRow
                  label={t("deployments.flashAttention")}
                  value={
                    deployment.flashAttention === "auto"
                      ? t("deployments.flashAuto")
                      : deployment.flashAttention === "on"
                        ? t("deployments.flashOn")
                        : t("deployments.flashOff")
                  }
                  mono={false}
                />
                <ConfigRow
                  label={t("deployments.kvCacheType")}
                  value={
                    deployment.kvCacheType === "q8_0"
                      ? t("deployments.kvQ8_0")
                      : deployment.kvCacheType === "q4_0"
                        ? t("deployments.kvQ4_0")
                        : t("deployments.kvF16")
                  }
                  mono={false}
                />
                <ConfigRow
                  label={t("deployments.kvCacheLocation")}
                  value={
                    deployment.runtimeType !== "cpu" &&
                    deployment.gpuLayers !== 0 &&
                    deployment.kvCacheOffload
                      ? t("deployments.kvCacheLocationVram")
                      : t("deployments.kvCacheLocationRam")
                  }
                  mono={false}
                />
                <ConfigRow
                  label={t("deployments.modelStatus")}
                  value={
                    deployment.modelStatus ? (
                      <ModelStatusBadge status={deployment.modelStatus} />
                    ) : (
                      t("common.na")
                    )
                  }
                  mono={false}
                />
                <ConfigRow
                  label={t("deployments.createdAt")}
                  value={formatDateTime(deployment.createdAt)}
                  mono={false}
                />
                <ConfigRow
                  label={t("deployments.updatedAt")}
                  value={formatDateTime(deployment.updatedAt)}
                  mono={false}
                />
              </div>
              <div className="mt-auto">
                <div className="mt-4 flex items-center justify-end border-t border-border pt-3">
                  <Button
                    variant="danger"
                    size="sm"
                    disabled={active}
                    onClick={() => setDeleteOpen(true)}
                    title={active ? t("deployments.configLocked") : undefined}
                  >
                    <Trash2 className="size-3.5" />
                    {t("common.delete")}
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      ) : null}

      {tab === "chat" && isChatService ? <ChatPanel deployment={deployment} /> : null}
      {tab === "test" && !isChatService ? (
        <InferenceTestPanel deployment={deployment} />
      ) : null}
      {tab === "logs" ? <LogViewer deploymentId={deployment.id} /> : null}

      <DeploymentFormDialog
        open={editOpen}
        onClose={() => setEditOpen(false)}
        deployment={deployment}
      />

      <ConfirmDialog
        open={stopOpen}
        onClose={() => setStopOpen(false)}
        onConfirm={() => void onStop()}
        loading={busy === "stop"}
        title={t("deployments.stopTitle")}
        description={t("deployments.stopBody")}
        confirmLabel={t("confirm.stopDeployment")}
        cancelLabel={t("common.cancel")}
      />

      <ConfirmDialog
        open={restartOpen}
        onClose={() => setRestartOpen(false)}
        onConfirm={() => void onRestart()}
        loading={busy === "restart"}
        danger={false}
        title={t("deployments.restartTitle")}
        description={t("deployments.restartBody")}
        confirmLabel={t("confirm.restartDeployment")}
        cancelLabel={t("common.cancel")}
      />

      <ConfirmDialog
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        onConfirm={onDelete}
        loading={deleting}
        title={t("deployments.deleteTitle")}
        description={t("deployments.deleteBody")}
        confirmLabel={t("confirm.deleteDeployment")}
        cancelLabel={t("common.cancel")}
      />
    </div>
  );
}
