import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  Boxes,
  ChevronDown,
  ChevronRight,
  FolderOpen,
  HardDrive,
  Layers,
  Plus,
  RefreshCw,
  RotateCcw,
  ScanLine,
  Search,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
import type { Model, ModelDetail, IgnoredModel } from "@/types";
import { useAppStore } from "@/app/store/useAppStore";
import { toast } from "@/app/store/useToastStore";
import { useI18n } from "@/i18n/useI18n";
import { scanProgressLabel } from "@/i18n/backendText";
import { PageHeader } from "@/components/layout/PageHeader";
import { Card, CardContent } from "@/components/common/Card";
import { Button } from "@/components/common/Button";
import { Badge } from "@/components/common/Badge";
import { Input } from "@/components/common/Input";
import { Select } from "@/components/common/Select";
import { Progress } from "@/components/common/Switch";
import { EmptyState } from "@/components/common/EmptyState";
import { ConfirmDialog } from "@/components/common/Dialog";
import { CopyButton } from "@/components/common/CopyButton";
import { ModelStatusBadge } from "@/components/common/StatusBadge";
import { useModelImport } from "@/hooks/useModelImport";
import { ModelDetailDialog } from "./ModelDetailDialog";
import {
  deleteModelFile,
  deleteModelRecord,
  getIgnoredModels,
  openModelDirectory,
  restoreModel,
  revealModel,
} from "@/services/models";
import { normalizeError } from "@/utils/errors";
import { formatBytes, formatDateTime } from "@/utils/format";
import { cn } from "@/utils/cn";

type ConfirmAction =
  | { kind: "record"; detail: ModelDetail }
  | { kind: "file"; detail: ModelDetail }
  | null;

function ModelCard({
  model,
  duplicate,
  onDetails,
  onReveal,
}: {
  model: Model;
  duplicate: boolean;
  onDetails: () => void;
  onReveal: () => void;
}) {
  const { t } = useI18n();
  const segments = model.path.split(/[\\/]/).filter(Boolean);
  const fileName = segments[segments.length - 1] ?? model.path;
  const folder = segments[segments.length - 2];
  const fileLabel = duplicate && folder ? `${folder} / ${fileName}` : fileName;
  return (
    <Card className="group flex flex-col transition-colors hover:border-border-bright">
      <CardContent className="flex flex-1 flex-col p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="relative flex size-10 items-center justify-center rounded-xl border border-border bg-gradient-to-br from-surface-2 to-surface-1 text-accent">
            <Boxes className="size-5" />
            {model.shardCount > 1 ? (
              <span className="absolute -bottom-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded border border-border bg-background px-1 text-[11px] font-semibold leading-none text-muted-foreground">
                {model.shardCount}
              </span>
            ) : null}
          </div>
          <ModelStatusBadge status={model.status} />
        </div>

        <button
          type="button"
          onClick={onDetails}
          className="mt-3.5 text-left"
        >
          <h3 className="line-clamp-2 text-sm font-semibold leading-snug text-foreground group-hover:text-accent">
            {model.name}
            {duplicate && model.quantization ? ` · ${model.quantization}` : ""}
          </h3>
        </button>
        <p className="mt-1 truncate font-mono text-[11px] text-subtle" title={model.path}>
          {fileLabel}
        </p>

        <div className="mt-3 flex flex-wrap gap-1.5">
          {model.quantization ? <Badge variant="accent">{model.quantization}</Badge> : null}
          {model.parameterSize ? <Badge variant="default">{model.parameterSize}</Badge> : null}
          {model.architecture ? <Badge variant="outline">{model.architecture}</Badge> : null}
        </div>

        <div className="mt-3.5 grid grid-cols-2 gap-2 text-xs">
          <div className="rounded-md border border-border bg-surface-1/50 px-2 py-1.5">
            <span className="text-subtle">{t("models.totalSize")}</span>
            <p className="mt-0.5 font-medium text-foreground">{formatBytes(model.size)}</p>
          </div>
          <div className="rounded-md border border-border bg-surface-1/50 px-2 py-1.5">
            <span className="text-subtle">{t("models.shards")}</span>
            <p className="mt-0.5 font-medium text-foreground">
              {model.shardCount > 1
                ? t("models.shardCount", { count: model.shardCount })
                : t("models.singleFile")}
            </p>
          </div>
        </div>

        {model.status !== "valid" ? (
          <p className="mt-3 flex items-start gap-1.5 rounded-md border border-warning/20 bg-warning/5 px-2 py-1.5 text-xs leading-relaxed text-warning">
            <ShieldAlert className="mt-0.5 size-3 shrink-0" />
            {t("models.invalidHint")}
          </p>
        ) : null}

        <div className="mt-3 flex items-center justify-between gap-2 border-t border-border pt-3">
          <span className="text-[11px] text-subtle">{formatDateTime(model.createdAt)}</span>
          <div className="flex items-center gap-1">
            <Button variant="ghost" size="icon-sm" onClick={onReveal} title={t("models.revealFile")}>
              <FolderOpen className="size-3.5" />
            </Button>
            <Button variant="secondary" size="sm" onClick={onDetails}>
              {t("common.details")}
              <ChevronRight className="size-3.5" />
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

export default function ModelsPage() {
  const { t } = useI18n();
  const models = useAppStore((state) => state.models);
  const modelsLoaded = useAppStore((state) => state.modelsLoaded);
  const settings = useAppStore((state) => state.settings);
  const scanProgress = useAppStore((state) => state.scanProgress);
  const importProgress = useAppStore((state) => state.importProgress);
  const scanModels = useAppStore((state) => state.scanModels);
  const refreshModels = useAppStore((state) => state.refreshModels);
  const { pickAndImport, busy } = useModelImport();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | "valid" | "incomplete" | "invalid">("all");
  const [sort, setSort] = useState<"name" | "size" | "recent">("name");
  const [scanning, setScanning] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<ConfirmAction>(null);
  const [deleting, setDeleting] = useState(false);
  const [ignored, setIgnored] = useState<IgnoredModel[]>([]);
  const [showIgnored, setShowIgnored] = useState(false);

  const loadIgnored = () => {
    getIgnoredModels()
      .then(setIgnored)
      .catch(() => undefined);
  };

  useEffect(() => {
    loadIgnored();
  }, []);

  const duplicateNames = useMemo(() => {
    const counts = new Map<string, number>();
    for (const model of models) {
      counts.set(model.name, (counts.get(model.name) ?? 0) + 1);
    }
    return new Set(
      [...counts.entries()].filter(([, count]) => count > 1).map(([name]) => name),
    );
  }, [models]);

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    const result = models.filter((model) => {
      if (filter !== "all" && model.status !== filter) return false;
      if (!term) return true;
      return (
        model.name.toLowerCase().includes(term) ||
        model.path.toLowerCase().includes(term) ||
        (model.quantization ?? "").toLowerCase().includes(term) ||
        (model.architecture ?? "").toLowerCase().includes(term)
      );
    });
    return result.sort((a, b) => {
      if (sort === "size") return b.size - a.size;
      if (sort === "recent") {
        const aTime = Date.parse(a.createdAt);
        const bTime = Date.parse(b.createdAt);
        return (Number.isNaN(bTime) ? 0 : bTime) - (Number.isNaN(aTime) ? 0 : aTime);
      }
      return a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true });
    });
  }, [models, query, filter, sort]);

  const onScan = async () => {
    setScanning(true);
    try {
      await scanModels();
      loadIgnored();
    } catch (error) {
      toast.error(t("errors.scanFailed"), normalizeError(error).message);
    } finally {
      setScanning(false);
    }
  };

  const onDelete = async () => {
    if (!confirm) return;
    setDeleting(true);
    try {
      if (confirm.kind === "record") {
        await deleteModelRecord(confirm.detail.model.id);
        toast.success(t("toast.modelDeleted"));
      } else {
        await deleteModelFile(confirm.detail.model.id);
        toast.success(t("toast.modelFileDeleted"));
      }
      setConfirm(null);
      setDetailId(null);
      await refreshModels();
      loadIgnored();
    } catch (error) {
      toast.error(t("errors.deleteFailed"), normalizeError(error).message);
    } finally {
      setDeleting(false);
    }
  };

  const onRestore = async (path: string) => {
    try {
      await restoreModel(path);
      loadIgnored();
      await refreshModels();
      toast.success(t("models.restore"));
    } catch (error) {
      toast.error(t("errors.actionFailed"), normalizeError(error).message);
    }
  };

  return (
    <div>
      <PageHeader
        title={t("models.title")}
        description={t("models.subtitle")}
        actions={
          <>
            <Button variant="secondary" onClick={onScan} loading={scanning}>
              <ScanLine className="size-4" />
              {t("common.scan")}
            </Button>
            <Button variant="primary" onClick={pickAndImport} loading={busy}>
              <Plus className="size-4" />
              {t("models.import")}
            </Button>
          </>
        }
      />

      <Card className="mb-5">
        <CardContent className="flex flex-col gap-3 p-3.5 sm:flex-row sm:items-center">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <div className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-border bg-surface-2 text-accent">
              <HardDrive className="size-4" />
            </div>
            <div className="min-w-0">
              <p className="text-[11px] uppercase tracking-wide text-subtle">
                {t("models.dirLabel")}
              </p>
              <p className="truncate font-mono text-xs text-muted-foreground">
                {settings?.modelDirectory ?? t("common.loading")}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {settings?.modelDirectory ? <CopyButton value={settings.modelDirectory} /> : null}
            <Button
              variant="ghost"
              size="sm"
              onClick={() =>
                openModelDirectory().catch((error) =>
                  toast.error(t("errors.actionFailed"), normalizeError(error).message),
                )
              }
            >
              <FolderOpen className="size-3.5" />
              {t("common.openFolder")}
            </Button>
            <Link to="/settings">
              <Button variant="ghost" size="sm">
                {t("common.edit")}
              </Button>
            </Link>
          </div>
        </CardContent>
      </Card>

      {scanProgress ? (
        <div className="mb-5 rounded-xl border border-accent/20 bg-accent/5 px-4 py-3">
          <div className="flex items-center gap-2 text-xs">
            <RefreshCw className="size-3.5 animate-spin text-accent" />
            <span className="font-medium text-foreground">{t("models.scanProgress")}</span>
            <span className="ml-auto font-mono text-[11px] text-muted-foreground">
              {scanProgress.current}/{scanProgress.total || "?"}
            </span>
          </div>
          <Progress
            className="mt-2"
            value={
              scanProgress.total > 0
                ? (scanProgress.current / scanProgress.total) * 100
                : 25
            }
          />
          <p className="mt-1.5 truncate text-[11px] text-muted-foreground">
            {scanProgressLabel(scanProgress)}
          </p>
        </div>
      ) : null}

      {importProgress ? (
        <div className="mb-5 rounded-xl border border-info/25 bg-info/5 px-4 py-3">
          <div className="flex items-center justify-between gap-3 text-xs">
            <span className="font-medium text-foreground">{t("models.importing")}</span>
            <span className="font-mono text-[11px] text-muted-foreground">
              {t("models.importProgress", {
                fileName: importProgress.fileName,
                percent: importProgress.percent.toFixed(0),
              })}
            </span>
          </div>
          <Progress className="mt-2" value={importProgress.percent} indicatorClassName="bg-info" />
          <p className="mt-1.5 text-[11px] text-subtle">{t("models.importHint")}</p>
        </div>
      ) : null}

      <div className="mb-4 flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-subtle" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("models.searchPlaceholder")}
            className="pl-9"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-2">
            <span className="text-[11px] text-subtle">{t("models.sort")}</span>
            <Select
              value={sort}
              onChange={(event) => setSort(event.target.value as typeof sort)}
              className="w-40"
              aria-label={t("models.sort")}
            >
              <option value="name">{t("models.sortName")}</option>
              <option value="size">{t("models.sortSize")}</option>
              <option value="recent">{t("models.sortRecent")}</option>
            </Select>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-[11px] text-subtle">{t("models.filter")}</span>
            <Select
              value={filter}
              onChange={(event) => setFilter(event.target.value as typeof filter)}
              className="w-40"
              aria-label={t("models.filter")}
            >
              <option value="all">{t("common.all")}</option>
              <option value="valid">{t("status.valid")}</option>
              <option value="incomplete">{t("status.incomplete")}</option>
              <option value="invalid">{t("status.invalid")}</option>
            </Select>
          </div>
          <div className="whitespace-nowrap rounded-lg border border-border bg-surface-1 px-3 py-2 text-[11px] text-muted-foreground">
            {t("models.found", { count: filtered.length })}
          </div>
        </div>
      </div>

      {!modelsLoaded ? (
        <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
          {[0, 1, 2].map((index) => (
            <Card key={index} className="h-64 animate-pulse bg-surface-1/40" />
          ))}
        </div>
      ) : models.length === 0 ? (
        <EmptyState
          icon={<HardDrive className="size-5" />}
          title={t("models.emptyTitle")}
          description={t("models.emptyBody")}
          hint={t("models.emptyHint")}
          action={
            <>
              <Button variant="primary" onClick={pickAndImport} loading={busy}>
                <Plus className="size-4" />
                {t("models.addFromDisk")}
              </Button>
              <Button
                variant="secondary"
                onClick={() => openModelDirectory().catch(() => undefined)}
              >
                <FolderOpen className="size-4" />
                {t("models.emptyAction")}
              </Button>
            </>
          }
        />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<Search className="size-5" />}
          title={t("models.queryEmpty")}
          action={
            <Button
              variant="secondary"
              onClick={() => {
                setQuery("");
                setFilter("all");
              }}
            >
              {t("common.clear")}
            </Button>
          }
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
          {filtered.map((model) => (
            <ModelCard
              key={model.id}
              model={model}
              duplicate={duplicateNames.has(model.name)}
              onDetails={() => setDetailId(model.id)}
              onReveal={() =>
                revealModel(model.id).catch((error) =>
                  toast.error(t("errors.actionFailed"), normalizeError(error).message),
                )
              }
            />
          ))}
        </div>
      )}

      {ignored.length > 0 ? (
        <Card className="mt-6">
          <button
            type="button"
            onClick={() => setShowIgnored((value) => !value)}
            className="flex w-full items-center gap-3 px-5 py-4 text-left"
          >
            <div className="flex size-8 items-center justify-center rounded-lg border border-border bg-surface-2 text-subtle">
              <Layers className="size-4" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-foreground">
                {t("models.ignored")} ({ignored.length})
              </p>
              <p className="text-[11px] text-muted-foreground">{t("models.ignoredBody")}</p>
            </div>
            <ChevronDown
              className={cn(
                "size-4 text-subtle transition-transform",
                showIgnored && "rotate-180",
              )}
            />
          </button>
          {showIgnored ? (
            <CardContent className="space-y-2 border-t border-border pt-4">
              {ignored.map((item) => (
                <div
                  key={item.path}
                  className="flex items-center gap-3 rounded-lg border border-border bg-surface-1/50 px-3 py-2"
                >
                  <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted-foreground">
                    {item.path}
                  </span>
                  <span className="hidden shrink-0 text-[11px] text-subtle sm:block">
                    {formatDateTime(item.createdAt)}
                  </span>
                  <Button variant="ghost" size="sm" onClick={() => onRestore(item.path)}>
                    <RotateCcw className="size-3.5" />
                    {t("models.restore")}
                  </Button>
                </div>
              ))}
            </CardContent>
          ) : null}
        </Card>
      ) : null}

      <div className="mt-6 flex items-center justify-center gap-2 text-[11px] text-subtle">
        <Sparkles className="size-3 text-accent/60" />
        {t("models.shardHint")}
      </div>

      <ModelDetailDialog
        modelId={detailId}
        onClose={() => setDetailId(null)}
        onDeleteRecord={(detail) => setConfirm({ kind: "record", detail })}
        onDeleteFile={(detail) => setConfirm({ kind: "file", detail })}
      />

      <ConfirmDialog
        open={Boolean(confirm)}
        onClose={() => setConfirm(null)}
        onConfirm={onDelete}
        loading={deleting}
        title={
          confirm?.kind === "file" ? t("models.deleteFileTitle") : t("models.deleteRecordTitle")
        }
        description={
          confirm?.kind === "file"
            ? t("models.deleteFileBody", {
                count: confirm.detail.shards.length,
              })
            : t("models.deleteRecordBody")
        }
        confirmLabel={
          confirm?.kind === "file"
            ? t("confirm.deleteFile")
            : t("confirm.deleteRecord")
        }
        cancelLabel={t("common.cancel")}
      />
    </div>
  );
}
