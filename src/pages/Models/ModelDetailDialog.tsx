import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import {
  AlertTriangle,
  Boxes,
  FileArchive,
  FileText,
  FolderOpen,
  HardDrive,
  Info,
  Layers,
  ShieldAlert,
} from "lucide-react";
import type { ModelDetail } from "@/types";
import { getModelDetail } from "@/services/models";
import { useI18n } from "@/i18n/useI18n";
import { translateBackendText } from "@/i18n/backendText";
import { normalizeError } from "@/utils/errors";
import { Dialog } from "@/components/common/Dialog";
import { Button } from "@/components/common/Button";
import { Badge } from "@/components/common/Badge";
import { CopyButton } from "@/components/common/CopyButton";
import { ModelStatusBadge } from "@/components/common/StatusBadge";
import { formatBytes, formatDateTime, truncateMiddle } from "@/utils/format";
import { revealModel } from "@/services/models";
import { toast } from "@/app/store/useToastStore";

function InfoTile({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="rounded-lg border border-border bg-surface-1/60 p-3">
      <p className="text-[10px] font-medium uppercase tracking-wide text-subtle">{label}</p>
      <div className="mt-1 truncate text-sm text-foreground" title={typeof value === "string" ? value : undefined}>
        {value}
      </div>
    </div>
  );
}

export function ModelDetailDialog({
  modelId,
  onClose,
  onDeleteRecord,
  onDeleteFile,
}: {
  modelId: string | null;
  onClose: () => void;
  onDeleteRecord: (detail: ModelDetail) => void;
  onDeleteFile: (detail: ModelDetail) => void;
}) {
  const { t } = useI18n();
  const [detail, setDetail] = useState<ModelDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!modelId) {
      setDetail(null);
      setError(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    getModelDetail(modelId)
      .then((value) => {
        if (!cancelled) setDetail(value);
      })
      .catch((err) => {
        if (!cancelled) setError(normalizeError(err).message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [modelId]);

  const gguf = detail?.gguf;
  const missingShards = detail?.shards.filter((shard) => !shard.exists) ?? [];

  return (
    <Dialog
      open={Boolean(modelId)}
      onClose={onClose}
      title={detail?.model.name ?? t("models.detailTitle")}
      description={detail ? truncateMiddle(detail.model.path, 82) : undefined}
      size="lg"
      footer={
        detail ? (
          <>
            <Button
              variant="ghost"
              onClick={() =>
                revealModel(detail.model.id).catch((err) =>
                  toast.error(t("errors.actionFailed"), normalizeError(err).message),
                )
              }
            >
              <FolderOpen className="size-4" />
              {t("models.revealFile")}
            </Button>
            <Button variant="danger" onClick={() => onDeleteFile(detail)}>
              <ShieldAlert className="size-4" />
              {t("models.deleteFile")}
            </Button>
            <Button variant="secondary" onClick={() => onDeleteRecord(detail)}>
              {t("models.deleteRecord")}
            </Button>
          </>
        ) : null
      }
    >
      {loading ? (
        <div className="py-16 text-center text-sm text-muted-foreground">
          {t("common.loading")}
        </div>
      ) : error ? (
        <div className="rounded-lg border border-danger/30 bg-danger/10 p-4 text-sm text-danger">
          {error}
        </div>
      ) : detail ? (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center gap-2">
            <ModelStatusBadge status={detail.model.status} />
            <Badge variant="default">{detail.model.format}</Badge>
            {detail.model.quantization ? (
              <Badge variant="accent">{detail.model.quantization}</Badge>
            ) : null}
            {detail.model.architecture ? (
              <Badge variant="outline">{detail.model.architecture}</Badge>
            ) : null}
            {detail.model.shardCount > 1 ? (
              <Badge variant="info">
                {t("models.shardCount", { count: detail.model.shardCount })}
              </Badge>
            ) : null}
            {!detail.fileExists ? <Badge variant="danger">{t("status.invalid")}</Badge> : null}
          </div>

          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            <InfoTile label={t("models.parameters")} value={detail.model.parameterSize ?? t("common.na")} />
            <InfoTile label={t("models.file")} value={detail.model.path.split(/[\\/]/).pop() ?? ""} />
            <InfoTile label={t("models.totalSize")} value={formatBytes(detail.model.size)} />
            <InfoTile label={t("models.imported")} value={formatDateTime(detail.model.createdAt)} />
          </div>

          <div className="flex items-center gap-2 rounded-lg border border-border bg-surface-1/60 px-3 py-2.5">
            <FileText className="size-4 shrink-0 text-subtle" />
            <code className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground">
              {detail.model.path}
            </code>
            <CopyButton value={detail.model.path} />
          </div>

          {detail.parseError ? (
            <div className="flex gap-3 rounded-lg border border-danger/30 bg-danger/10 p-3.5">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-danger" />
              <div>
                <p className="text-xs font-semibold text-danger">{t("models.parseError")}</p>
                <p className="mt-1 break-words font-mono text-[11px] leading-relaxed text-danger/100">
                  {translateBackendText(detail.parseError)}
                </p>
              </div>
            </div>
          ) : null}

          {gguf?.warnings.length ? (
            <div className="flex gap-3 rounded-lg border border-warning/30 bg-warning/10 p-3.5">
              <Info className="mt-0.5 size-4 shrink-0 text-warning" />
              <div>
                <p className="text-xs font-semibold text-warning">{t("models.parseWarning")}</p>
                <ul className="mt-1 space-y-1 text-[11px] leading-relaxed text-warning/105">
                  {gguf.warnings.map((warning, index) => (
                    <li key={index}>{translateBackendText(warning)}</li>
                  ))}
                </ul>
              </div>
            </div>
          ) : null}

          {gguf ? (
            <div>
              <div className="mb-2.5 flex items-center gap-2 text-xs font-semibold text-foreground">
                <Layers className="size-3.5 text-accent" />
                GGUF
              </div>
              <div className="grid gap-2.5 sm:grid-cols-3 lg:grid-cols-4">
                <InfoTile label={t("models.ggufVersion")} value={gguf.version} />
                <InfoTile label={t("models.tensors")} value={gguf.tensorCount.toLocaleString()} />
                <InfoTile label={t("models.metadata")} value={gguf.metadataCount.toLocaleString()} />
                <InfoTile
                  label={t("models.contextWindow")}
                  value={gguf.contextLength?.toLocaleString() ?? t("common.na")}
                />
                <InfoTile label={t("models.layers")} value={gguf.blockCount ?? t("common.na")} />
                <InfoTile
                  label={t("models.embedding")}
                  value={gguf.embeddingLength ?? t("common.na")}
                />
                <InfoTile
                  label={t("models.attentionHeads")}
                  value={
                    gguf.headCount
                      ? `${gguf.headCount}${gguf.headCountKv ? ` / ${gguf.headCountKv} KV` : ""}`
                      : t("common.na")
                  }
                />
                <InfoTile
                  label={t("models.parameters")}
                  value={gguf.parameterCount?.toLocaleString() ?? detail.model.parameterSize ?? t("common.na")}
                />
              </div>
            </div>
          ) : null}

          <div>
            <div className="mb-2.5 flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
                <FileArchive className="size-3.5 text-accent" />
                {t("models.shards")}
              </div>
              <span className="text-[11px] text-subtle">
                {detail.model.shardCount > 1
                  ? t("models.shardCount", { count: detail.model.shardCount })
                  : t("models.singleFile")}
              </span>
            </div>
            <div className="scrollbar max-h-44 space-y-1.5 overflow-y-auto rounded-lg border border-border bg-surface-1/40 p-2">
              {detail.shards.map((shard) => (
                <div
                  key={shard.path}
                  className="flex items-center gap-2.5 rounded-md px-2 py-1.5 text-xs"
                >
                  <HardDrive
                    className={shard.exists ? "size-3.5 text-subtle" : "size-3.5 text-danger"}
                  />
                  <span className="w-14 shrink-0 font-mono text-[10px] text-subtle">
                    {shard.index}/{shard.total}
                  </span>
                  <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted-foreground">
                    {shard.fileName}
                  </span>
                  <span className="shrink-0 text-[10px] text-subtle">
                    {shard.exists ? formatBytes(shard.size) : t("models.shardMissing", { index: shard.index })}
                  </span>
                </div>
              ))}
            </div>
            {missingShards.length > 0 ? (
              <p className="mt-2 flex items-center gap-1.5 text-[11px] text-danger">
                <AlertTriangle className="size-3.5" />
                {t("models.invalidHint")}
              </p>
            ) : (
              <p className="mt-2 flex items-center gap-1.5 text-[11px] text-subtle">
                <Boxes className="size-3.5" />
                {t("models.shardHint")}
              </p>
            )}
          </div>
        </div>
      ) : null}
    </Dialog>
  );
}
