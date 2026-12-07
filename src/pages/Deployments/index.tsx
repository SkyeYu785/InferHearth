import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Boxes,
  Cpu,
  Gauge,
  ListFilter,
  MessageSquare,
  Pencil,
  Play,
  Plus,
  RotateCw,
  Server,
  Square,
  Trash2,
  Zap,
} from "lucide-react";
import type { DeploymentView } from "@/types";
import { useAppStore } from "@/app/store/useAppStore";
import { toast } from "@/app/store/useToastStore";
import { useI18n } from "@/i18n/useI18n";
import { translateBackendText } from "@/i18n/backendText";
import { PageHeader } from "@/components/layout/PageHeader";
import { Card, CardContent } from "@/components/common/Card";
import { Button } from "@/components/common/Button";
import { Badge } from "@/components/common/Badge";
import { EmptyState } from "@/components/common/EmptyState";
import { ConfirmDialog } from "@/components/common/Dialog";
import { CopyButton } from "@/components/common/CopyButton";
import { DeploymentStatusBadge } from "@/components/common/StatusBadge";
import {
  deleteDeployment,
  getDeployments,
  restartDeployment,
  startDeployment,
  stopDeployment,
} from "@/services/deployments";
import { normalizeError } from "@/utils/errors";
import { formatDuration, formatTokenCount, formatTokenRate } from "@/utils/format";
import { DeploymentFormDialog } from "./DeploymentFormDialog";
import { cn } from "@/utils/cn";

export default function DeploymentsPage() {
  const { t } = useI18n();
  const deployments = useAppStore((state) => state.deployments);
  const deploymentsLoaded = useAppStore((state) => state.deploymentsLoaded);
  const metrics = useAppStore((state) => state.metrics);
  const upsertDeployment = useAppStore((state) => state.upsertDeployment);
  const removeDeployment = useAppStore((state) => state.removeDeployment);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<DeploymentView | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DeploymentView | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    getDeployments()
      .then((items) => useAppStore.setState({ deployments: items, deploymentsLoaded: true }))
      .catch(() => undefined);
  }, []);

  const run = async (
    id: string,
    action: "start" | "stop" | "restart",
  ) => {
    setBusy(`${action}:${id}`);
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
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await deleteDeployment(deleteTarget.id);
      removeDeployment(deleteTarget.id);
      toast.success(t("toast.deploymentDeleted"), deleteTarget.name);
      setDeleteTarget(null);
    } catch (error) {
      toast.error(t("errors.deleteFailed"), normalizeError(error).message);
    } finally {
      setDeleting(false);
    }
  };

  const running = deployments.filter((item) => item.status === "running").length;

  return (
    <div>
      <PageHeader
        title={t("deployments.title")}
        description={t("deployments.subtitle")}
        actions={
          <Button
            variant="primary"
            onClick={() => {
              setEditing(null);
              setFormOpen(true);
            }}
          >
            <Plus className="size-4" />
            {t("deployments.new")}
          </Button>
        }
      />

      <div className="mb-5 flex flex-wrap items-center gap-2.5">
        <Badge variant="accent">
          <Server className="size-3" />
          {t("deployments.configured", { count: deployments.length })}
        </Badge>
        <Badge variant={running ? "success" : "muted"}>
          <span
            className={cn(
              "size-1.5 rounded-full bg-current",
              running && "animate-pulse",
            )}
          />
          {t("deployments.runningCount", { count: running })}
        </Badge>
        <span className="text-[11px] text-subtle">{t("deployments.multipleHint")}</span>
      </div>

      {!deploymentsLoaded ? (
        <div className="grid gap-4 xl:grid-cols-2">
          {[0, 1].map((index) => (
            <Card key={index} className="h-64 animate-pulse bg-surface-1/40" />
          ))}
        </div>
      ) : deployments.length === 0 ? (
        <EmptyState
          icon={<Server className="size-5" />}
          title={t("deployments.empty")}
          description={t("deployments.emptyBody")}
          action={
            <Button
              variant="primary"
              onClick={() => {
                setEditing(null);
                setFormOpen(true);
              }}
            >
              <Plus className="size-4" />
              {t("deployments.new")}
            </Button>
          }
        />
      ) : (
        <div className="grid gap-4 xl:grid-cols-2">
          {deployments.map((deployment) => {
            const isActive =
              deployment.status === "running" ||
              deployment.status === "starting" ||
              deployment.status === "stopping";
            const isRunning = deployment.status === "running";
            const startBusy = busy === `start:${deployment.id}`;
            const stopBusy = busy === `stop:${deployment.id}`;
            const restartBusy = busy === `restart:${deployment.id}`;
            const runtimeIcon =
              deployment.runtimeType === "cpu" ? (
                <Cpu className="size-3" />
              ) : (
                <Zap className="size-3" />
              );
            const ServiceIcon =
              deployment.serviceType === "chat"
                ? MessageSquare
                : deployment.serviceType === "embedding"
                  ? Boxes
                  : ListFilter;
            const serviceLabel =
              deployment.serviceType === "chat"
                ? t("service.chat")
                : deployment.serviceType === "embedding"
                  ? t("service.embedding")
                  : t("service.rerank");
            const endpointPath =
              deployment.serviceType === "embedding"
                ? "/v1/embeddings"
                : deployment.serviceType === "rerank"
                  ? "/rerank"
                  : "/v1/chat/completions";
            const usage = metrics[deployment.id];
            const tokenInput = usage?.promptTokens ?? null;
            const tokenOutput = usage?.generatedTokens ?? null;
            const showTokenUsage =
              isRunning && (tokenInput !== null || tokenOutput !== null);
            const tokenTotal = (tokenInput ?? 0) + (tokenOutput ?? 0);
            const generatesTokens = deployment.serviceType === "chat";
            return (
              <Card
                key={deployment.id}
                className={cn(
                  "relative flex flex-col overflow-hidden transition-colors hover:border-border-bright",
                  isRunning && "border-success/25",
                  deployment.status === "failed" && "border-danger/25",
                )}
              >
                {isRunning ? (
                  <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-success/70 to-transparent" />
                ) : null}
                <CardContent className="flex flex-1 flex-col p-5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-start gap-3">
                      <div className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-border bg-surface-2 text-accent">
                        <Server className="size-5" />
                      </div>
                      <div className="min-w-0">
                        <h3 className="truncate text-sm font-semibold text-foreground">
                          {deployment.name}
                        </h3>
                        <p className="mt-0.5 truncate text-xs text-muted-foreground">
                          {deployment.modelName ?? t("common.unknown")}
                        </p>
                      </div>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1.5">
                      <DeploymentStatusBadge status={deployment.status} />
                      <div className="flex items-center gap-1.5">
                        <Badge variant="accent">
                          <ServiceIcon className="size-3" />
                          {serviceLabel}
                        </Badge>
                        <Badge variant={deployment.runtimeType === "cpu" ? "default" : "info"}>
                          {runtimeIcon}
                          {deployment.runtimeType.toUpperCase()}
                        </Badge>
                      </div>
                    </div>
                  </div>

                  <div className="mt-4 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                    <div className="rounded-lg border border-border bg-surface-1/50 px-2.5 py-2">
                      <p className="text-[11px] uppercase tracking-wide text-subtle">
                        {t("deployments.port")}
                      </p>
                      <p className="mt-1 font-mono text-foreground">{deployment.port}</p>
                    </div>
                    <div className="rounded-lg border border-border bg-surface-1/50 px-2.5 py-2">
                      <p className="text-[11px] uppercase tracking-wide text-subtle">
                        {t("deployments.context")}
                      </p>
                      <p className="mt-1 font-mono text-foreground">
                        {(deployment.serviceType !== "chat" && deployment.serverContextSize
                          ? deployment.serverContextSize
                          : deployment.contextSize
                        ).toLocaleString()}
                      </p>
                    </div>
                    <div className="rounded-lg border border-border bg-surface-1/50 px-2.5 py-2">
                      <p className="text-[11px] uppercase tracking-wide text-subtle">
                        {deployment.serviceType === "embedding"
                          ? t("deployments.dimensions")
                          : t("deployments.gpuLayers")}
                      </p>
                      <p className="mt-1 font-mono text-foreground">
                        {deployment.serviceType === "embedding"
                          ? deployment.embeddingDimension ?? "—"
                          : deployment.gpuLayers < 0
                            ? t("common.auto")
                            : deployment.gpuLayers}
                      </p>
                    </div>
                    <div className="rounded-lg border border-border bg-surface-1/50 px-2.5 py-2">
                      <p className="text-[11px] uppercase tracking-wide text-subtle">
                        {isRunning ? t("deployments.uptime") : t("deployments.pid")}
                      </p>
                      <p className="mt-1 truncate font-mono text-foreground">
                        {isRunning
                          ? formatDuration(deployment.uptimeSeconds)
                          : deployment.pid ?? "—"}
                      </p>
                    </div>
                  </div>

                  <div className="mt-3 flex items-center gap-2 rounded-lg border border-border bg-surface-1/50 px-3 py-2">
                    <Gauge className="size-3.5 shrink-0 text-subtle" />
                    <code className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted-foreground">
                      {deployment.apiBaseUrl ?? `http://${deployment.host}:${deployment.port}`}
                      {endpointPath}
                    </code>
                    <CopyButton
                      value={`${deployment.apiBaseUrl ?? `http://${deployment.host}:${deployment.port}`}${endpointPath}`}
                    />
                    {deployment.apiKeyEnabled ? (
                      <Badge variant="warning">{t("deployments.apiKey")}</Badge>
                    ) : null}
                  </div>

                  {showTokenUsage ? (
                    <div className="mt-3 rounded-lg border border-border bg-surface-1/50 px-3 py-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-subtle">
                          <Activity className="size-3" />
                          {t("deployments.tokenUsage")}
                        </span>
                        <span className="text-[11px] text-subtle">
                          {t("deployments.tokenUsageScope")}
                        </span>
                      </div>
                      <div className="mt-2 flex flex-wrap items-baseline gap-x-5 gap-y-1.5 text-xs">
                        <span className="inline-flex items-baseline gap-1.5">
                          <span className="text-[11px] uppercase tracking-wide text-subtle">
                            {t("deployments.tokenInput")}
                          </span>
                          <span className="font-mono text-foreground tabular-nums">
                            {formatTokenCount(tokenInput, { compact: true })}
                          </span>
                        </span>
                        {generatesTokens ? (
                          <>
                            <span className="inline-flex items-baseline gap-1.5">
                              <span className="text-[11px] uppercase tracking-wide text-subtle">
                                {t("deployments.tokenOutput")}
                              </span>
                              <span className="font-mono text-foreground tabular-nums">
                                {formatTokenCount(tokenOutput, { compact: true })}
                              </span>
                            </span>
                            <span className="inline-flex items-baseline gap-1.5">
                              <span className="text-[11px] uppercase tracking-wide text-subtle">
                                {t("deployments.tokenTotal")}
                              </span>
                              <span className="font-mono text-foreground tabular-nums">
                                {formatTokenCount(tokenTotal, { compact: true })}
                              </span>
                            </span>
                            {usage?.tokensPerSecond != null ? (
                              <span className="ml-auto font-mono text-[11px] text-muted-foreground tabular-nums">
                                {formatTokenRate(usage.tokensPerSecond)}
                              </span>
                            ) : null}
                          </>
                        ) : null}
                      </div>
                    </div>
                  ) : null}

                  {deployment.status === "failed" && deployment.error ? (
                    <div className="mt-3 flex items-start gap-2 rounded-lg border border-danger/25 bg-danger/5 px-3 py-2 text-xs text-danger">
                      <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                      <span className="line-clamp-2">{translateBackendText(deployment.error)}</span>
                    </div>
                  ) : null}

                  {deployment.status === "starting" ? (
                    <p className="mt-3 flex items-center gap-2 text-[11px] text-warning">
                      <span className="size-1.5 animate-pulse rounded-full bg-warning" />
                      {t("deployments.startingHint")}
                    </p>
                  ) : null}

                  <div className="mt-auto flex flex-wrap items-center gap-2 border-t border-border pt-4">
                    {isRunning || deployment.status === "starting" ? (
                      <Button
                        variant="danger"
                        size="sm"
                        onClick={() => void run(deployment.id, "stop")}
                        loading={stopBusy}
                        disabled={deployment.status === "stopping"}
                      >
                        <Square className="size-3.5" />
                        {t("deployments.stop")}
                      </Button>
                    ) : (
                      <Button
                        variant="primary"
                        size="sm"
                        onClick={() => void run(deployment.id, "start")}
                        loading={startBusy}
                        disabled={deployment.status === "stopping"}
                      >
                        <Play className="size-3.5" />
                        {t("deployments.start")}
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => void run(deployment.id, "restart")}
                      loading={restartBusy}
                      disabled={deployment.status === "stopping"}
                      title={t("deployments.restart")}
                    >
                      <RotateCw className="size-3.5" />
                    </Button>
                    {isRunning ? (
                      <Link
                        to={`/deployments/${deployment.id}${
                          deployment.serviceType === "chat" ? "?tab=chat" : "?tab=test"
                        }`}
                      >
                        <Button variant="secondary" size="sm">
                          {deployment.serviceType === "chat" ? (
                            <MessageSquare className="size-3.5" />
                          ) : deployment.serviceType === "embedding" ? (
                            <Boxes className="size-3.5" />
                          ) : (
                            <ListFilter className="size-3.5" />
                          )}
                          {deployment.serviceType === "chat"
                            ? t("deployments.chat")
                            : t("deployments.apiTest")}
                        </Button>
                      </Link>
                    ) : null}
                    <Link to={`/deployments/${deployment.id}`} className="ml-auto">
                      <Button variant="secondary" size="sm">
                        {t("common.details")}
                        <ArrowUpRight className="size-3.5" />
                      </Button>
                    </Link>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      disabled={isActive}
                      onClick={() => {
                        setEditing(deployment);
                        setFormOpen(true);
                      }}
                      title={isActive ? t("deployments.configLocked") : t("common.edit")}
                    >
                      <Pencil className="size-3.5" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      disabled={isActive}
                      onClick={() => setDeleteTarget(deployment)}
                      title={isActive ? t("deployments.configLocked") : t("common.delete")}
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      <DeploymentFormDialog
        open={formOpen}
        onClose={() => setFormOpen(false)}
        deployment={editing}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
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
