import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  Activity,
  AlertTriangle,
  ArrowDownToLine,
  ArrowLeft,
  ArrowUpFromLine,
  ArrowUpRight,
  Boxes,
  Copy,
  Cpu,
  Gauge,
  HardDrive,
  HeartPulse,
  KeyRound,
  ListFilter,
  MemoryStick,
  MessageSquare,
  Pencil,
  Play,
  RotateCw,
  Server,
  Sigma,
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
import { DeploymentStatusBadge } from "@/components/common/StatusBadge";
import { ChatPanel } from "@/components/deployment/ChatPanel";
import { InferenceTestPanel } from "@/components/deployment/InferenceTestPanel";
import { LogViewer } from "@/components/deployment/LogViewer";
import { DeploymentFormDialog } from "./DeploymentFormDialog";
import {
  deleteDeployment,
  getDeployment,
  getDeploymentApiKey,
  getDeploymentMetrics,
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
  truncateMiddle,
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

function ConfigRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 border-b border-border py-2.5 last:border-0">
      <span className="shrink-0 whitespace-nowrap text-xs text-muted-foreground">{label}</span>
      <span className="min-w-0 truncate text-right font-mono text-xs text-foreground">
        {value}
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
  const deployment = deployments.find((item) => item.id === id);
  const [loading, setLoading] = useState(!deployment);
  const [notFound, setNotFound] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [editOpen, setEditOpen] = useState(false);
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
    const refreshMetrics = () => {
      void getDeploymentMetrics(id)
        .then((value) => {
          if (value) useAppStore.getState().setMetrics(value);
        })
        .catch(() => undefined);
    };
    refreshMetrics();
    const timer = window.setInterval(refreshMetrics, 5000);
    return () => window.clearInterval(timer);
  }, [id, deployment?.status]);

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
    const alias = deployment.modelAlias ?? `inferhearth-${deployment.id}`;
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
    } catch (error) {
      toast.error(
        action === "stop" ? t("errors.stopFailed") : t("errors.startFailed"),
        normalizeError(error).message,
      );
    } finally {
      setBusy(null);
    }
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
  const systemMemoryUsed = metric?.systemMemoryUsed;
  const systemMemoryTotal = metric?.systemMemoryTotal;
  const systemMemoryPercent = percentOf(systemMemoryUsed, systemMemoryTotal);
  const instanceMemoryShare = percentOf(instanceMemory, systemMemoryTotal);
  const systemMemoryTone =
    systemMemoryPercent >= 95 ? "danger" : systemMemoryPercent >= 80 ? "warning" : "accent";
  const gpuUtil = metric?.gpuUtilization;
  const vramUsed = metric?.gpuMemoryUsed;
  const vramTotal = metric?.gpuMemoryTotal;
  const unifiedMemory = deployment.runtimeType === "metal";
  const vramLabel = unifiedMemory ? t("overview.unifiedMemory") : t("overview.vram");
  const vramScope =
    metric?.gpuMemoryScope === "process"
      ? t("overview.vramProcess")
      : unifiedMemory
        ? t("overview.unifiedMemory")
        : t("overview.vramDevice");
  const serverContext = deployment.serverContextSize ?? deployment.contextSize;
  const hasTokenUsage =
    running && (metric?.promptTokens != null || metric?.generatedTokens != null);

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
            <span className="text-subtle">·</span>
            <span className="font-mono text-[11px]">{deployment.host}:{deployment.port}</span>
            {deployment.serviceType === "embedding" && deployment.embeddingDimension ? (
              <>
                <span className="text-subtle">·</span>
                <span className="font-mono text-[11px]">
                  {deployment.embeddingDimension} dim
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
                onClick={() => void run("stop")}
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
            <Button
              variant="secondary"
              onClick={() => void run("restart")}
              loading={busy === "restart"}
              disabled={deployment.status === "stopping"}
            >
              <RotateCw className="size-4" />
              {t("deployments.restart")}
            </Button>
            <Button
              variant="ghost"
              size="icon"
              disabled={active}
              onClick={() => setEditOpen(true)}
              title={active ? t("deployments.configLocked") : t("common.edit")}
            >
              <Pencil className="size-4" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              disabled={active}
              onClick={() => setDeleteOpen(true)}
              title={active ? t("deployments.configLocked") : t("common.delete")}
            >
              <Trash2 className="size-4" />
            </Button>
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
            <p className="mt-1 break-words text-xs leading-relaxed text-danger/105">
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
        <div className="grid items-start gap-5 xl:grid-cols-12">
          <Card className="xl:col-span-8">
            <CardHeader>
              <div>
                <CardTitle className="flex items-center gap-2">
                  <Server className="size-4 text-accent" />
                  {t("overview.service")}
                </CardTitle>
                <CardDescription>
                  {deployment.status === "starting"
                    ? t("deployments.startingHint")
                    : running
                      ? t("deployments.runningHint")
                      : t("deployments.subtitle")}
                </CardDescription>
              </div>
              <DeploymentStatusBadge status={deployment.status} />
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 2xl:grid-cols-4">
                <StatTile
                  icon={Cpu}
                  label="CPU"
                  value={formatPercent(cpu)}
                  hint={cpu !== null && cpu !== undefined ? t("overview.cpuTotalShare") : undefined}
                  progress={cpu !== null && cpu !== undefined ? Math.min(100, cpu) : undefined}
                />
                <StatTile
                  icon={MemoryStick}
                  label={t("overview.instanceMemory")}
                  value={formatBytes(instanceMemory)}
                  hint={
                    systemMemoryTotal
                      ? t("overview.memoryShare", {
                          percent: formatPercent(instanceMemoryShare),
                        })
                      : undefined
                  }
                  progress={systemMemoryTotal ? instanceMemoryShare : undefined}
                  tone="info"
                />
                <StatTile
                  icon={Gauge}
                  label={t("overview.gpu")}
                  value={formatPercent(gpuUtil)}
                  hint={metric?.gpuName ?? t("common.na")}
                  progress={gpuUtil !== null && gpuUtil !== undefined ? gpuUtil : undefined}
                />
                <StatTile
                  icon={HardDrive}
                  label={vramLabel}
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
              </div>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 2xl:grid-cols-4">
                <StatTile
                  icon={MemoryStick}
                  label={t("overview.memory")}
                  value={
                    systemMemoryTotal && systemMemoryUsed != null
                      ? `${formatBytes(systemMemoryUsed)} / ${formatBytes(systemMemoryTotal)}`
                      : t("common.na")
                  }
                  hint={
                    systemMemoryTotal && systemMemoryUsed != null
                      ? t("overview.memoryFree", {
                          free: formatBytes(Math.max(0, systemMemoryTotal - systemMemoryUsed)),
                        })
                      : undefined
                  }
                  progress={
                    systemMemoryTotal && systemMemoryUsed != null
                      ? systemMemoryPercent
                      : undefined
                  }
                  tone={systemMemoryTone}
                />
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
                      ? new Date(deployment.lastHealthAt).toLocaleDateString()
                      : running
                        ? t("status.running")
                        : t("status.stopped")
                  }
                />
              </div>
              {hasTokenUsage ? (
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 2xl:grid-cols-4">
                  <StatTile
                    icon={ArrowDownToLine}
                    label={t("deployments.tokenInput")}
                    value={formatTokenCount(metric?.promptTokens)}
                    hint={
                      isChatService
                        ? t("deployments.tokenInputHint")
                        : t("deployments.tokenInputScopeHint")
                    }
                  />
                  {isChatService ? (
                    <>
                      <StatTile
                        icon={ArrowUpFromLine}
                        label={t("deployments.tokenOutput")}
                        value={formatTokenCount(metric?.generatedTokens)}
                        hint={t("deployments.tokenOutputHint")}
                      />
                      <StatTile
                        icon={Sigma}
                        label={t("deployments.tokenTotal")}
                        value={formatTokenCount(
                          (metric?.promptTokens ?? 0) + (metric?.generatedTokens ?? 0),
                        )}
                        hint={t("deployments.tokenUsageScope")}
                      />
                      <StatTile
                        icon={Activity}
                        label={t("deployments.tokenRate")}
                        value={formatTokenRate(metric?.tokensPerSecond)}
                        hint={t("deployments.tokenRateHint")}
                      />
                    </>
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

          <Card className="xl:col-span-4">
            <CardHeader>
              <div>
                <CardTitle className="flex items-center gap-2">
                  <KeyRound className="size-4 text-accent" />
                  {t("deployments.api")}
                </CardTitle>
                <CardDescription>
                  {deployment.serviceType === "embedding"
                    ? t("deployments.endpointEmbeddings")
                    : deployment.serviceType === "rerank"
                      ? t("deployments.endpointRerank")
                      : t("deployments.endpointChat")}
                </CardDescription>
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              <div>
                <p className="mb-1.5 text-[11px] uppercase tracking-wide text-subtle">
                  {t("deployments.apiBase")}
                </p>
                <div className="flex items-center gap-2 rounded-lg border border-border bg-surface-1/60 px-3 py-2">
                  <code className="min-w-0 flex-1 truncate font-mono text-[11px] text-accent">
                    {deployment.apiBaseUrl ?? `http://${deployment.host}:${deployment.port}`}
                  </code>
                  <CopyButton
                    value={deployment.apiBaseUrl ?? `http://${deployment.host}:${deployment.port}`}
                  />
                </div>
              </div>
              <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-surface-1/60 px-3 py-2 text-xs">
                <span className="shrink-0 whitespace-nowrap text-muted-foreground">
                  {t("deployments.serviceType")}
                </span>
                <Badge variant="accent">
                  {deployment.serviceType === "embedding"
                    ? t("service.embedding")
                    : deployment.serviceType === "rerank"
                      ? t("service.rerank")
                      : t("service.chat")}
                </Badge>
              </div>
              <div className="flex items-start justify-between gap-3 rounded-lg border border-border bg-surface-1/60 px-3 py-2 text-xs">
                <span className="shrink-0 whitespace-nowrap pt-0.5 text-muted-foreground">
                  {t("deployments.modelAlias")}
                </span>
                <span className="min-w-0 break-all text-right font-mono text-[11px] leading-relaxed text-foreground">
                  {deployment.modelAlias ?? `inferhearth-${deployment.id}`}
                </span>
              </div>
              <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-surface-1/60 px-3 py-2 text-xs">
                <span className="shrink-0 whitespace-nowrap text-muted-foreground">
                  {t("deployments.apiKey")}
                </span>
                <div className="flex items-center gap-1.5">
                  <Badge variant={deployment.apiKeyEnabled ? "warning" : "muted"}>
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
              {deployment.apiKeyEnabled ? (
                <p className="text-xs leading-relaxed text-subtle">
                  {t("deployments.apiKeyChangeHint")}
                </p>
              ) : null}
              <div className="rounded-lg border border-border bg-[#05080b] p-3">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-[11px] uppercase tracking-wide text-slate-500">
                    curl
                  </span>
                  <CopyButton value={curl} />
                </div>
                <pre className="scrollbar max-h-40 overflow-auto whitespace-pre-wrap break-all font-mono text-[11px] leading-relaxed text-slate-300">
                  {curl}
                </pre>
              </div>
              {running ? (
                <Button
                  variant="secondary"
                  className="w-full"
                  onClick={() => setTab(isChatService ? "chat" : "test")}
                >
                  {isChatService ? (
                    <MessageSquare className="size-4" />
                  ) : (
                    <ListFilter className="size-4" />
                  )}
                  {isChatService ? t("deployments.openChat") : t("deployments.openApiTest")}
                </Button>
              ) : null}
            </CardContent>
          </Card>

          <Card className="xl:col-span-7">
            <CardHeader>
              <div>
                <CardTitle className="flex items-center gap-2">
                  <Boxes className="size-4 text-accent" />
                  {t("deployments.config")}
                </CardTitle>
                <CardDescription>{deployment.modelPath ? truncateMiddle(deployment.modelPath, 72) : undefined}</CardDescription>
              </div>
            </CardHeader>
            <CardContent className="grid gap-x-8 sm:grid-cols-2">
              <div>
                <ConfigRow label={t("deployments.runtime")} value={deployment.runtimeType.toUpperCase()} />
                <ConfigRow
                  label={t("deployments.serviceType")}
                  value={
                    deployment.serviceType === "embedding"
                      ? t("service.embedding")
                      : deployment.serviceType === "rerank"
                        ? t("service.rerank")
                        : t("service.chat")
                  }
                />
                {deployment.serviceType === "embedding" ? (
                  <ConfigRow
                    label={t("deployments.dimensions")}
                    value={deployment.embeddingDimension ?? t("common.na")}
                  />
                ) : null}
                <ConfigRow label={t("deployments.host")} value={deployment.host} />
                <ConfigRow label={t("deployments.port")} value={deployment.port} />
                <ConfigRow label={t("deployments.context")} value={serverContext.toLocaleString()} />
                <ConfigRow label={t("deployments.batch")} value={deployment.batchSize} />
              </div>
              <div>
                <ConfigRow
                  label={t("deployments.gpuLayers")}
                  value={deployment.gpuLayers < 0 ? t("common.auto") : deployment.gpuLayers}
                />
                <ConfigRow
                  label={t("deployments.threads")}
                  value={deployment.threads === 0 ? t("common.auto") : deployment.threads}
                />
                <ConfigRow
                  label={t("deployments.flashAttention")}
                  value={
                    deployment.flashAttention === "auto"
                      ? t("deployments.flashAuto")
                      : deployment.flashAttention === "on"
                        ? t("deployments.flashOn")
                        : t("deployments.flashOff")
                  }
                />
                <ConfigRow
                  label={t("models.status")}
                  value={deployment.modelStatus ? t(`status.${deployment.modelStatus}`) : t("common.na")}
                />
                <ConfigRow label={t("deployments.apiKey")} value={deployment.apiKeyEnabled ? t("common.enabled") : t("common.disabled")} />
              </div>
            </CardContent>
          </Card>

          <Card className="xl:col-span-5">
            <CardHeader>
              <div>
                <CardTitle className="flex items-center gap-2">
                  <Boxes className="size-4 text-accent" />
                  {t("deployments.model")}
                </CardTitle>
                <CardDescription>{deployment.modelName}</CardDescription>
              </div>
              <Link to="/models">
                <Button variant="ghost" size="sm">
                  {t("common.details")}
                  <ArrowUpRight className="size-3.5" />
                </Button>
              </Link>
            </CardHeader>
            <CardContent className="space-y-2.5">
              <div className="flex items-center gap-2 rounded-lg border border-border bg-surface-1/60 p-3">
                <div className="flex size-9 items-center justify-center rounded-lg border border-border bg-surface-2 text-accent">
                  <Boxes className="size-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-medium text-foreground">{deployment.modelName}</p>
                  <p className="truncate font-mono text-[11px] text-subtle">{deployment.modelPath}</p>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="rounded-lg border border-border bg-surface-1/50 p-2.5">
                  <p className="text-[11px] uppercase tracking-wide text-subtle">
                    {t("deployments.runtime")}
                  </p>
                  <p className="mt-1 text-foreground">llama.cpp {deployment.runtimeVersion}</p>
                </div>
                <div className="rounded-lg border border-border bg-surface-1/50 p-2.5">
                  <p className="text-[11px] uppercase tracking-wide text-subtle">
                    {t("models.status")}
                  </p>
                  <p className="mt-1 text-foreground">
                    {deployment.modelStatus ? t(`status.${deployment.modelStatus}`) : t("common.na")}
                  </p>
                </div>
              </div>
              <p className="text-xs leading-relaxed text-subtle">
                {t("models.shardHint")}
              </p>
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
