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
  Play,
  Plus,
  Server,
  Square,
  Zap,
} from "lucide-react";
import { useAppStore } from "@/app/store/useAppStore";
import { toast } from "@/app/store/useToastStore";
import { useI18n } from "@/i18n/useI18n";
import { translateBackendText } from "@/i18n/backendText";
import { PageHeader } from "@/components/layout/PageHeader";
import { Card, CardContent } from "@/components/common/Card";
import { Button } from "@/components/common/Button";
import { Badge } from "@/components/common/Badge";
import { ConfirmDialog } from "@/components/common/Dialog";
import { EmptyState } from "@/components/common/EmptyState";
import { CopyButton } from "@/components/common/CopyButton";
import { DeploymentStatusBadge } from "@/components/common/StatusBadge";
import { getDeployments, startDeployment, stopDeployment } from "@/services/deployments";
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
  const [formOpen, setFormOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [stopId, setStopId] = useState<string | null>(null);

  useEffect(() => {
    getDeployments()
      .then((items) => useAppStore.setState({ deployments: items, deploymentsLoaded: true }))
      .catch(() => undefined);
  }, []);

  const run = async (id: string, action: "start" | "stop") => {
    setBusy(`${action}:${id}`);
    try {
      const result =
        action === "start" ? await startDeployment(id) : await stopDeployment(id);
      upsertDeployment(result);
      toast.success(
        action === "start" ? t("deployments.startSuccess") : t("deployments.stopSuccess"),
        result.name,
      );
      return true;
    } catch (error) {
      toast.error(
        action === "stop" ? t("errors.stopFailed") : t("errors.startFailed"),
        normalizeError(error).message,
      );
      return false;
    } finally {
      setBusy(null);
    }
  };

  const confirmStop = async () => {
    if (!stopId) return;
    const ok = await run(stopId, "stop");
    if (ok) setStopId(null);
  };

  return (
    <div>
      <PageHeader
        title={t("deployments.title")}
        description={t("deployments.subtitle")}
        actions={
          <Button variant="primary" onClick={() => setFormOpen(true)}>
            <Plus className="size-4" />
            {t("deployments.new")}
          </Button>
        }
      />

      {!deploymentsLoaded ? (
        <div className="grid items-start gap-4 xl:grid-cols-2">
          {[0, 1].map((index) => (
            <Card key={index} className="h-56 animate-pulse bg-surface-1/40" />
          ))}
        </div>
      ) : deployments.length === 0 ? (
        <EmptyState
          icon={<Server className="size-5" />}
          title={t("deployments.empty")}
          description={t("deployments.emptyBody")}
          action={
            <Button variant="secondary" onClick={() => setFormOpen(true)}>
              <Plus className="size-4" />
              {t("deployments.new")}
            </Button>
          }
        />
      ) : (
        <div className="grid items-start gap-4 xl:grid-cols-2">
          {deployments.map((deployment) => {
            const isRunning = deployment.status === "running";
            const startBusy = busy === `start:${deployment.id}`;
            const stopBusy = busy === `stop:${deployment.id}`;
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
            const generatesTokens = deployment.serviceType === "chat";
            const contextValue =
              deployment.serviceType !== "chat" && deployment.serverContextSize
                ? deployment.serverContextSize
                : deployment.contextSize;
            return (
              <Card
                key={deployment.id}
                className={cn(
                  "flex flex-col",
                  isRunning && "border-success/25",
                  deployment.status === "failed" && "border-danger/25",
                )}
              >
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
                          {deployment.runtimeType === "cpu" ? (
                            <Cpu className="size-3" />
                          ) : (
                            <Zap className="size-3" />
                          )}
                          {deployment.runtimeType.toUpperCase()}
                        </Badge>
                      </div>
                    </div>
                  </div>

                  <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-subtle">
                    <span>
                      {t("deployments.context")}{" "}
                      <span className="font-mono text-foreground">
                        {contextValue.toLocaleString()}
                      </span>
                    </span>
                    <span>
                      {deployment.serviceType === "embedding"
                        ? t("deployments.dimensions")
                        : t("deployments.gpuLayers")}{" "}
                      <span className="font-mono text-foreground">
                        {deployment.serviceType === "embedding"
                          ? deployment.embeddingDimension ?? "—"
                          : deployment.gpuLayers < 0
                            ? t("common.auto")
                            : deployment.gpuLayers}
                      </span>
                    </span>
                    {isRunning ? (
                      <span>
                        {t("deployments.uptime")}{" "}
                        <span className="font-mono text-foreground">
                          {formatDuration(deployment.uptimeSeconds)}
                        </span>
                      </span>
                    ) : deployment.pid ? (
                      <span>
                        {t("deployments.pid")}{" "}
                        <span className="font-mono text-foreground">{deployment.pid}</span>
                      </span>
                    ) : null}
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
                    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-subtle">
                      <span className="flex items-center gap-1.5">
                        <Activity className="size-3" />
                        {t("deployments.tokenUsage")}
                      </span>
                      <span>
                        {t("deployments.tokenInput")}{" "}
                        <span className="font-mono text-foreground tabular-nums">
                          {formatTokenCount(tokenInput, { compact: true })}
                        </span>
                      </span>
                      {generatesTokens ? (
                        <span>
                          {t("deployments.tokenOutput")}{" "}
                          <span className="font-mono text-foreground tabular-nums">
                            {formatTokenCount(tokenOutput, { compact: true })}
                          </span>
                        </span>
                      ) : null}
                      {usage?.tokensPerSecond != null ? (
                        <span className="ml-auto font-mono text-muted-foreground tabular-nums">
                          {formatTokenRate(usage.tokensPerSecond)}
                        </span>
                      ) : null}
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

                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    {isRunning || deployment.status === "starting" ? (
                      <Button
                        variant="danger"
                        size="sm"
                        onClick={() => setStopId(deployment.id)}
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
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      <DeploymentFormDialog open={formOpen} onClose={() => setFormOpen(false)} />

      <ConfirmDialog
        open={stopId !== null}
        onClose={() => setStopId(null)}
        onConfirm={() => void confirmStop()}
        loading={stopId !== null && busy === `stop:${stopId}`}
        title={t("deployments.stopTitle")}
        description={t("deployments.stopBody")}
        confirmLabel={t("confirm.stopDeployment")}
        cancelLabel={t("common.cancel")}
      />
    </div>
  );
}
