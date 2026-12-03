import { useState } from "react";
import {
  AlertCircle,
  Boxes,
  Gauge,
  ListFilter,
  Play,
  Sparkles,
  Timer,
} from "lucide-react";
import type { DeploymentView, EmbeddingResult, RerankResult } from "@/types";
import { useAppStore } from "@/app/store/useAppStore";
import { toast } from "@/app/store/useToastStore";
import { useI18n } from "@/i18n/useI18n";
import { startDeployment } from "@/services/deployments";
import { testEmbeddings, testRerank } from "@/services/inference";
import { normalizeError } from "@/utils/errors";
import { Button } from "@/components/common/Button";
import { Input, Textarea } from "@/components/common/Input";
import { Badge } from "@/components/common/Badge";
import { CopyButton } from "@/components/common/CopyButton";
import { formatBytes } from "@/utils/format";

export function InferenceTestPanel({ deployment }: { deployment: DeploymentView }) {
  const { t } = useI18n();
  const upsertDeployment = useAppStore((state) => state.upsertDeployment);
  const [starting, setStarting] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [embeddingInput, setEmbeddingInput] = useState("");
  const [embeddingResult, setEmbeddingResult] = useState<EmbeddingResult | null>(null);
  const [query, setQuery] = useState("");
  const [documents, setDocuments] = useState("");
  const [topN, setTopN] = useState(0);
  const [rerankResult, setRerankResult] = useState<RerankResult | null>(null);
  const running = deployment.status === "running";
  const isEmbedding = deployment.serviceType === "embedding";
  const Icon = isEmbedding ? Boxes : ListFilter;

  const start = async () => {
    setStarting(true);
    try {
      const updated = await startDeployment(deployment.id);
      upsertDeployment(updated);
      toast.success(t("deployments.startSuccess"), deployment.name);
    } catch (err) {
      toast.error(t("errors.startFailed"), normalizeError(err).message);
    } finally {
      setStarting(false);
    }
  };

  const runEmbedding = async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await testEmbeddings(deployment.id, embeddingInput);
      setEmbeddingResult(result);
    } catch (err) {
      setError(normalizeError(err).message);
    } finally {
      setLoading(false);
    }
  };

  const runRerank = async () => {
    setLoading(true);
    setError(null);
    try {
      const items = documents
        .split(/\r?\n/)
        .map((document) => document.trim())
        .filter(Boolean);
      const result = await testRerank(
        deployment.id,
        query,
        items,
        topN > 0 ? topN : undefined,
      );
      setRerankResult(result);
    } catch (err) {
      setError(normalizeError(err).message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-[560px] flex-col overflow-hidden rounded-xl border border-border bg-background-elevated/60">
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
        <div className="flex size-8 items-center justify-center rounded-lg border border-border bg-surface-2 text-accent">
          <Icon className="size-4" />
        </div>
        <div className="min-w-0">
          <p className="truncate text-xs font-semibold text-foreground">
            {deployment.modelName ?? deployment.name}
          </p>
          <p className="text-[10px] text-subtle">
            {isEmbedding ? "/v1/embeddings" : "/rerank"} ·{" "}
            {deployment.modelAlias ?? `inferhearth-${deployment.id}`}
          </p>
        </div>
        <div className="ml-auto flex items-center gap-2">
          {isEmbedding && deployment.embeddingDimension ? (
            <Badge variant="info">
              {deployment.embeddingDimension} {t("deployments.dimensions")}
            </Badge>
          ) : null}
          <Badge variant="accent">
            {isEmbedding ? t("service.embedding") : t("service.rerank")}
          </Badge>
        </div>
      </div>

      {!running ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
          <div className="flex size-12 items-center justify-center rounded-xl border border-border bg-surface-2 text-subtle">
            <AlertCircle className="size-5" />
          </div>
          <p className="text-sm text-muted-foreground">{t("chat.notRunning")}</p>
          <Button variant="primary" onClick={start} loading={starting}>
            <Play className="size-4" />
            {t("chat.startFirst")}
          </Button>
        </div>
      ) : (
        <div className="grid min-h-0 flex-1 gap-5 p-5 lg:grid-cols-2">
          <div className="flex flex-col gap-3">
            <div>
              <h3 className="text-sm font-semibold text-foreground">
                {isEmbedding ? t("embedding.title") : t("rerank.title")}
              </h3>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                {isEmbedding ? t("embedding.description") : t("rerank.description")}
              </p>
            </div>

            {isEmbedding ? (
              <>
                <label className="text-xs font-medium text-muted-foreground">
                  {t("embedding.input")}
                </label>
                <Textarea
                  value={embeddingInput}
                  onChange={(event) => setEmbeddingInput(event.target.value)}
                  placeholder={t("embedding.placeholder")}
                  className="min-h-40"
                />
                <Button
                  variant="primary"
                  onClick={() => void runEmbedding()}
                  loading={loading}
                  disabled={!embeddingInput.trim()}
                >
                  <Sparkles className="size-4" />
                  {t("embedding.run")}
                </Button>
              </>
            ) : (
              <>
                <label className="text-xs font-medium text-muted-foreground">
                  {t("rerank.query")}
                </label>
                <Input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={t("rerank.queryPlaceholder")}
                />
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-medium text-muted-foreground">
                    {t("rerank.documents")}
                  </label>
                  <span className="text-[10px] text-subtle">{t("rerank.documentsHint")}</span>
                </div>
                <Textarea
                  value={documents}
                  onChange={(event) => setDocuments(event.target.value)}
                  placeholder={t("rerank.documentsPlaceholder")}
                  className="min-h-44"
                />
                <div className="flex items-end gap-2">
                  <div className="w-28">
                    <label className="mb-1 block text-[10px] uppercase tracking-wide text-subtle">
                      {t("rerank.topN")}
                    </label>
                    <Input
                      type="number"
                      min={0}
                      max={100}
                      value={topN}
                      onChange={(event) => setTopN(Number(event.target.value))}
                    />
                  </div>
                  <Button
                    variant="primary"
                    onClick={() => void runRerank()}
                    loading={loading}
                    disabled={!query.trim() || !documents.trim()}
                  >
                    <ListFilter className="size-4" />
                    {t("rerank.run")}
                  </Button>
                </div>
              </>
            )}
          </div>

          <div className="flex min-h-0 flex-col rounded-xl border border-border bg-surface-1/50 p-4">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-foreground">
                {isEmbedding ? t("embedding.result") : t("rerank.results")}
              </h3>
              {isEmbedding && embeddingResult ? (
                <div className="flex items-center gap-1.5">
                  <Badge variant="default">
                    <Gauge className="size-3" />
                    {t("embedding.dimension")} {embeddingResult.dimension}
                  </Badge>
                  <Badge variant="info">
                    <Timer className="size-3" />
                    {embeddingResult.totalMs} ms
                  </Badge>
                  <CopyButton
                    value={JSON.stringify(embeddingResult.data[0]?.embedding ?? [])}
                  />
                </div>
              ) : null}
              {!isEmbedding && rerankResult ? (
                <Badge variant="info">
                  <Timer className="size-3" />
                  {rerankResult.totalMs} ms
                </Badge>
              ) : null}
            </div>

            {error ? (
              <div className="mb-3 flex items-start gap-2 rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-[11px] text-danger">
                <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
                <span className="break-words">{error}</span>
              </div>
            ) : null}

            <div className="scrollbar min-h-0 flex-1 overflow-y-auto">
              {isEmbedding ? (
                embeddingResult ? (
                  <div className="space-y-3">
                    <div className="grid grid-cols-2 gap-2">
                      <div className="rounded-lg border border-border bg-surface-2/50 p-2.5">
                        <p className="text-[10px] uppercase tracking-wide text-subtle">
                          {t("embedding.dimension")}
                        </p>
                        <p className="mt-1 font-mono text-sm text-foreground">
                          {embeddingResult.dimension}
                        </p>
                      </div>
                      <div className="rounded-lg border border-border bg-surface-2/50 p-2.5">
                        <p className="text-[10px] uppercase tracking-wide text-subtle">
                          {t("embedding.tokens")}
                        </p>
                        <p className="mt-1 font-mono text-sm text-foreground">
                          {embeddingResult.totalTokens ?? t("common.na")}
                        </p>
                      </div>
                    </div>
                    <div>
                      <p className="mb-1.5 text-[10px] uppercase tracking-wide text-subtle">
                        {t("embedding.preview")}
                      </p>
                      <div className="scrollbar max-h-52 overflow-auto rounded-lg border border-border bg-[#05080b] p-3 font-mono text-[10px] leading-relaxed text-slate-300">
                        {(embeddingResult.data[0]?.embedding ?? [])
                          .slice(0, 16)
                          .map((value, index) => (
                            <div key={index} className="flex justify-between gap-4">
                              <span className="text-slate-600">[{index}]</span>
                              <span>{value.toFixed(6)}</span>
                            </div>
                          ))}
                      </div>
                    </div>
                    <p className="text-[10px] text-subtle">
                      {formatBytes(embeddingResult.dimension * 4)} per vector (f32)
                    </p>
                  </div>
                ) : (
                  <EmptyResult text={t("embedding.empty")} />
                )
              ) : rerankResult ? (
                <div className="space-y-2">
                  {rerankResult.results.map((item, rank) => (
                    <div
                      key={`${item.index}-${rank}`}
                      className="rounded-lg border border-border bg-surface-2/50 p-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex items-center gap-2 text-xs">
                          <span className="flex size-5 items-center justify-center rounded bg-surface-3 font-mono text-[10px] text-muted-foreground">
                            {rank + 1}
                          </span>
                          <span className="text-subtle">#{item.index}</span>
                        </span>
                        <Badge variant={rank === 0 ? "success" : "default"}>
                          {t("rerank.score")} {item.relevanceScore.toFixed(4)}
                        </Badge>
                      </div>
                      <p className="mt-2 line-clamp-3 text-[11px] leading-relaxed text-muted-foreground">
                        {item.document ?? ""}
                      </p>
                    </div>
                  ))}
                </div>
              ) : (
                <EmptyResult text={t("rerank.empty")} />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function EmptyResult({ text }: { text: string }) {
  return (
    <div className="flex h-full min-h-40 flex-col items-center justify-center gap-2 text-center text-muted-foreground">
      <Sparkles className="size-5 opacity-30" />
      <p className="max-w-xs text-xs leading-relaxed">{text}</p>
    </div>
  );
}
