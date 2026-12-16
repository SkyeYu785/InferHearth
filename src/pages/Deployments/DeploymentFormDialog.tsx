import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Boxes,
  CheckCircle2,
  ChevronDown,
  Cpu,
  Gauge,
  ListFilter,
  Loader2,
  LockKeyhole,
  MemoryStick,
  MessageSquareText,
  RefreshCw,
  Sparkles,
  Zap,
} from "lucide-react";
import type {
  DeploymentInput,
  DeploymentView,
  GgufInfo,
  GpuLayerRecommendation,
  Model,
  RuntimeType,
  ServiceType,
} from "@/types";
import { useAppStore } from "@/app/store/useAppStore";
import { toast } from "@/app/store/useToastStore";
import { useI18n } from "@/i18n/useI18n";
import type { TranslationKey } from "@/i18n";
import { normalizeError } from "@/utils/errors";
import { formatBytes, formatTokenCount, percentOf } from "@/utils/format";
import {
  estimateDeploymentMemory,
  type MemoryPoolEstimate,
  type MemorySeverity,
} from "@/utils/memoryEstimate";
import {
  gpuRuntimeTypes,
  preferredRuntimeType,
  runtimeHardwareAvailable,
} from "@/utils/runtime";
import { createDeployment, getAvailablePort, updateDeployment } from "@/services/deployments";
import { getModelDetail } from "@/services/models";
import { getGpuLayerRecommendation } from "@/services/runtime";
import { Dialog } from "@/components/common/Dialog";
import { Button } from "@/components/common/Button";
import { Field, Input } from "@/components/common/Input";
import { Select } from "@/components/common/Select";
import { Progress, Switch } from "@/components/common/Switch";
import { Badge } from "@/components/common/Badge";
import { cn } from "@/utils/cn";

const emptyForm: DeploymentInput = {
  name: "",
  modelId: "",
  runtimeType: "cpu",
  serviceType: "chat",
  host: "127.0.0.1",
  port: 8080,
  contextSize: 8192,
  gpuLayers: 0,
  threads: 0,
  batchSize: 512,
  flashAttention: "auto",
  kvCacheType: "f16",
  kvCacheOffload: true,
  apiKeyEnabled: false,
};

const MIN_CONTEXT = 256;
/** Upper bound only when the model's GGUF does not report a trained context length. */
const MAX_CONTEXT_FALLBACK = 1_048_576;

const GPU_NOTE_KEYS: Record<string, TranslationKey> = {
  no_gpu: "deployments.noteNoGpu",
  no_layer_count: "deployments.noteNoLayerCount",
  unified_memory: "deployments.noteUnifiedMemory",
  estimate_basis: "deployments.noteEstimateBasis",
  may_not_fit: "deployments.noteMayNotFit",
  vram_in_use: "deployments.noteVramInUse",
  moe_all_on_gpu: "deployments.noteMoeAllOnGpu",
  moe_cpu_experts: "deployments.noteMoeCpuExperts",
  moe_partial_offload: "deployments.noteMoePartialOffload",
  moe_estimate_unknown: "deployments.noteMoeEstimateUnknown",
  kv_cache_host: "deployments.noteKvCacheHost",
};

const POOL_LABEL_KEYS: Record<MemoryPoolEstimate["kind"], TranslationKey> = {
  vram: "deployments.resourceVram",
  ram: "deployments.resourceRam",
  unified: "deployments.resourceUnified",
};

const SERVICE_LABEL_KEYS: Record<ServiceType, TranslationKey> = {
  chat: "service.chat",
  embedding: "service.embedding",
  rerank: "service.rerank",
};

// GGUF has no reliable capability flag, so classify from architecture and name.
const RERANK_PATTERN = /rerank/i;
const EMBEDDING_ARCHITECTURE = /bert|t5/i;
const EMBEDDING_SIGNATURE =
  /(embed|bge|gte|instructor|nomic|mxbai|snowflake-arctic|jina|(^|[-_. ])e5([-_. ]|$))/i;

function modelServiceFit(model: Model): ServiceType {
  const fileName = model.path.split(/[\\/]/).pop() ?? "";
  const signature = `${model.name} ${fileName}`.toLowerCase();
  const architecture = (model.architecture ?? "").toLowerCase();
  if (RERANK_PATTERN.test(signature) || RERANK_PATTERN.test(architecture)) {
    return "rerank";
  }
  if (
    (architecture && EMBEDDING_ARCHITECTURE.test(architecture)) ||
    EMBEDDING_SIGNATURE.test(signature)
  ) {
    return "embedding";
  }
  return "chat";
}

/** Progress color encodes pressure, not domain (DESIGN §4.9). */
function poolTone(severity: MemorySeverity) {
  if (severity === "danger") return "bg-danger";
  if (severity === "warning") return "bg-warning";
  return undefined;
}

function poolUsage(pool: MemoryPoolEstimate) {
  if (pool.availableBytes !== null && pool.availableBytes > 0) {
    return percentOf(pool.requiredBytes, pool.availableBytes);
  }
  return pool.requiredBytes > 0 ? 100 : 0;
}

export function DeploymentFormDialog({
  open,
  onClose,
  deployment,
}: {
  open: boolean;
  onClose: () => void;
  deployment?: DeploymentView | null;
}) {
  const { t } = useI18n();
  const models = useAppStore((state) => state.models);
  const settings = useAppStore((state) => state.settings);
  const runtime = useAppStore((state) => state.runtime);
  const hardware = useAppStore((state) => state.hardware);
  const upsertDeployment = useAppStore((state) => state.upsertDeployment);
  const refreshHardware = useAppStore((state) => state.refreshHardware);
  const [form, setForm] = useState<DeploymentInput>(emptyForm);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recommendation, setRecommendation] = useState<GpuLayerRecommendation | null>(null);
  const [recommending, setRecommending] = useState(false);
  const [findingPort, setFindingPort] = useState(false);
  const [nativeContext, setNativeContext] = useState<number | null>(null);
  const [nativeDimension, setNativeDimension] = useState<number | null>(null);
  const [nativeGguf, setNativeGguf] = useState<GgufInfo | null>(null);
  const [advanced, setAdvanced] = useState(false);
  const [showAllModels, setShowAllModels] = useState(false);
  const editing = Boolean(deployment);

  const deployableModels = useMemo(
    () => models.filter((model) => model.status === "valid" || model.id === deployment?.modelId),
    [models, deployment?.modelId],
  );
  const defaultModel = useMemo(
    () =>
      deployableModels.find((model) => modelServiceFit(model) === "chat") ??
      deployableModels[0],
    [deployableModels],
  );
  const compatibleModels = useMemo(
    () => deployableModels.filter((model) => modelServiceFit(model) === form.serviceType),
    [deployableModels, form.serviceType],
  );
  const showAllActive = showAllModels || compatibleModels.length === 0;
  const selectableModels = showAllActive ? deployableModels : compatibleModels;
  const gpuTypes = gpuRuntimeTypes(runtime);
  const preferredRuntime = preferredRuntimeType(runtime, hardware);
  const gpuUnavailableHint = runtime?.metal
    ? t("deployments.runtimeMetalUnavailable")
    : gpuTypes.includes("vulkan")
      ? t("deployments.runtimeGpuUnavailable")
      : t("deployments.runtimeCudaUnavailable");
  const selectedModel = models.find((model) => model.id === form.modelId);
  const looksLikeReranker = /rerank/i.test(
    `${selectedModel?.name ?? ""} ${selectedModel?.path ?? ""}`,
  );
  // The GGUF trained context is the hard ceiling; llama.cpp cannot serve a longer window.
  const maxContextSize = nativeContext ?? MAX_CONTEXT_FALLBACK;

  useEffect(() => {
    if (!open) return;
    setError(null);
    setRecommendation(null);
    setAdvanced(Boolean(deployment));
    setShowAllModels(false);
    if (deployment) {
      const matchedModel =
        models.find(
          (model) =>
            model.id === deployment.modelId &&
            modelServiceFit(model) === deployment.serviceType,
        ) ?? deployableModels.find((model) => modelServiceFit(model) === deployment.serviceType);
      setForm({
        name: deployment.name,
        modelId: matchedModel?.id ?? deployment.modelId,
        runtimeType: deployment.runtimeType,
        serviceType: deployment.serviceType,
        host: deployment.host,
        port: deployment.port,
        contextSize: deployment.contextSize,
        gpuLayers: deployment.gpuLayers,
        threads: deployment.threads,
        batchSize: deployment.batchSize,
        flashAttention: deployment.flashAttention,
        kvCacheType: deployment.kvCacheType,
        kvCacheOffload: deployment.kvCacheOffload,
        apiKeyEnabled: deployment.apiKeyEnabled,
      });
    } else {
      const useGpu = preferredRuntime !== "cpu";
      setForm({
        ...emptyForm,
        host: settings?.defaultHost ?? "127.0.0.1",
        port: settings?.defaultPort ?? 8080,
        contextSize: settings?.defaultContextSize ?? 8192,
        modelId: defaultModel?.id ?? "",
        name: defaultModel?.name ?? "",
        gpuLayers: useGpu ? -1 : 0,
        runtimeType: preferredRuntime,
        serviceType: "chat",
        apiKeyEnabled: false,
      });
    }
  }, [
    open,
    deployment,
    settings,
    models,
    deployableModels,
    defaultModel,
    preferredRuntime,
  ]);

  useEffect(() => {
    if (!open || deployment) return;
    let cancelled = false;
    const host = settings?.defaultHost ?? "127.0.0.1";
    const preferred = settings?.defaultPort ?? 8080;
    getAvailablePort(host, preferred)
      .then((port) => {
        if (cancelled) return;
        setForm((current) =>
          current.port === preferred ? { ...current, port } : current,
        );
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [open, deployment, settings?.defaultHost, settings?.defaultPort]);

  useEffect(() => {
    if (!open || !form.modelId) {
      setNativeContext(null);
      setNativeDimension(null);
      setNativeGguf(null);
      return;
    }
    let cancelled = false;
    getModelDetail(form.modelId)
      .then((detail) => {
        if (cancelled) return;
        const context = detail.gguf?.contextLength
          ? Number(detail.gguf.contextLength)
          : null;
        const dimension = detail.gguf?.embeddingLength
          ? Number(detail.gguf.embeddingLength)
          : null;
        setNativeContext(context);
        setNativeDimension(dimension);
        setNativeGguf(detail.gguf ?? null);
        if (context) {
          setForm((current) => {
            if (current.modelId !== form.modelId) return current;
            const nextContext =
              current.serviceType !== "chat"
                ? context
                : Math.min(current.contextSize, context);
            return nextContext === current.contextSize
              ? current
              : { ...current, contextSize: nextContext };
          });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setNativeContext(null);
          setNativeDimension(null);
          setNativeGguf(null);
        }
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, form.modelId]);

  // Refresh live VRAM / memory usage so the estimate starts from current pressure.
  useEffect(() => {
    if (!open) return;
    void refreshHardware().catch(() => undefined);
  }, [open, refreshHardware]);

  useEffect(() => {
    if (!open || form.runtimeType === "cpu" || !form.modelId) return;
    let cancelled = false;
    setRecommendation(null);
    setRecommending(true);
    getGpuLayerRecommendation(
      form.modelId,
      form.runtimeType,
      form.contextSize,
      form.kvCacheType,
      form.kvCacheOffload,
      form.batchSize,
      form.flashAttention,
    )
      .then((result) => {
        if (cancelled) return;
        setRecommendation(result);
        if (!editing && result.recommendedLayers >= 0) {
          setForm((current) =>
            current.modelId === form.modelId
              ? { ...current, gpuLayers: result.recommendedLayers }
              : current,
          );
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setRecommending(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    open,
    form.runtimeType,
    form.modelId,
    form.contextSize,
    form.kvCacheType,
    form.kvCacheOffload,
    form.batchSize,
    form.flashAttention,
    editing,
  ]);

  const estimate = useMemo(() => {
    if (!open || !selectedModel) return null;
    return estimateDeploymentMemory({
      modelSizeBytes: selectedModel.size,
      gguf: nativeGguf,
      contextSize: form.contextSize,
      gpuLayers: form.gpuLayers,
      runtimeType: form.runtimeType,
      hardware,
      kvCacheType: form.kvCacheType,
      kvCacheOffload: form.kvCacheOffload,
      batchSize: form.batchSize,
      flashAttention: form.flashAttention,
    });
  }, [
    open,
    selectedModel,
    nativeGguf,
    form.contextSize,
    form.gpuLayers,
    form.runtimeType,
    form.kvCacheType,
    form.kvCacheOffload,
    form.batchSize,
    form.flashAttention,
    hardware,
  ]);

  const estimateHints = useMemo(() => {
    if (!estimate) return [];
    const hints: { tone: "warning" | "danger"; text: string }[] = [];
    for (const pool of estimate.pools) {
      if (pool.severity !== "danger" || pool.availableBytes === null) continue;
      hints.push({
        tone: "danger",
        text: t("deployments.resourceOver", {
          pool: t(POOL_LABEL_KEYS[pool.kind]),
          size: formatBytes(pool.requiredBytes - pool.availableBytes),
        }),
      });
    }
    if (
      form.serviceType === "chat" &&
      estimate.maxContextTokens !== null &&
      form.contextSize > estimate.maxContextTokens
    ) {
      hints.push({
        tone: "warning",
        text: t("deployments.resourceContextCap", {
          tokens: formatTokenCount(estimate.maxContextTokens),
        }),
      });
    }
    return hints;
  }, [estimate, t, form.contextSize, form.serviceType]);

  // "Fits" is a positive state, so only claim it when every pool is comfortably
  // inside its limit. A merely tight pool keeps the pressure-colored bar alone.
  const estimateFits =
    estimate?.pools.every((pool) => pool.severity === "ok") ?? false;

  const update = <K extends keyof DeploymentInput>(key: K, value: DeploymentInput[K]) => {
    setForm((current) => ({ ...current, [key]: value }));
  };

  const findPort = async () => {
    setFindingPort(true);
    try {
      const port = await getAvailablePort(form.host, form.port);
      update("port", port);
    } catch (err) {
      toast.error(t("errors.actionFailed"), normalizeError(err).message);
    } finally {
      setFindingPort(false);
    }
  };

  const changeServiceType = (serviceType: ServiceType) => {
    setForm((current) => {
      const currentModel = models.find((model) => model.id === current.modelId);
      const keepsModel = Boolean(
        currentModel && modelServiceFit(currentModel) === serviceType,
      );
      const nextModel = keepsModel
        ? currentModel
        : deployableModels.find((model) => modelServiceFit(model) === serviceType);
      return {
        ...current,
        serviceType,
        modelId: nextModel?.id ?? current.modelId,
        name:
          !keepsModel &&
          nextModel &&
          !editing &&
          (!current.name.trim() ||
            deployableModels.some((item) => item.name === current.name))
            ? nextModel.name
            : current.name,
        contextSize:
          serviceType !== "chat" && nativeContext ? nativeContext : current.contextSize,
      };
    });
  };

  const toggleShowAllModels = (checked: boolean) => {
    setShowAllModels(checked);
    if (checked) return;
    setForm((current) => {
      const currentModel = models.find((model) => model.id === current.modelId);
      if (currentModel && modelServiceFit(currentModel) === current.serviceType) {
        return current;
      }
      const nextModel = deployableModels.find(
        (model) => modelServiceFit(model) === current.serviceType,
      );
      if (!nextModel) return current;
      return {
        ...current,
        modelId: nextModel.id,
        name:
          !editing &&
          (!current.name.trim() ||
            deployableModels.some((item) => item.name === current.name))
            ? nextModel.name
            : current.name,
      };
    });
  };

  const loadRecommendation = async (runtimeType: RuntimeType = form.runtimeType) => {
    if (runtimeType === "cpu" || !form.modelId) {
      setRecommendation(null);
      return;
    }
    setRecommending(true);
    try {
      // Re-read live VRAM usage first: the recommendation is only as accurate as the
      // host's current memory pressure, which changes while the dialog stays open.
      await refreshHardware().catch(() => undefined);
      const result = await getGpuLayerRecommendation(
        form.modelId,
        runtimeType,
        form.contextSize,
        form.kvCacheType,
        form.kvCacheOffload,
        form.batchSize,
        form.flashAttention,
      );
      setRecommendation(result);
      if (result.recommendedLayers >= 0) {
        setForm((current) => ({ ...current, gpuLayers: result.recommendedLayers }));
      }
    } catch (err) {
      toast.error(t("deployments.recommendFailed"), normalizeError(err).message);
    } finally {
      setRecommending(false);
    }
  };

  const onRuntimeChange = (runtimeType: RuntimeType) => {
    setForm((current) => ({
      ...current,
      runtimeType,
      gpuLayers: runtimeType === "cpu" ? 0 : -1,
    }));
    if (runtimeType === "cpu") {
      setRecommendation(null);
    }
  };

  const onModelChange = (modelId: string) => {
    const model = models.find((item) => item.id === modelId);
    setForm((current) => ({
      ...current,
      modelId,
      name:
        !editing && (!current.name.trim() || deployableModels.some((item) => item.name === current.name))
          ? model?.name ?? current.name
          : current.name,
    }));
    setRecommendation(null);
  };

  const save = async () => {
    setError(null);
    if (!form.modelId) {
      setError(t("deployments.modelRequired"));
      return;
    }
    if (!form.name.trim()) {
      setError(t("errors.actionFailed"));
      return;
    }
    if (form.port < 1024 || form.port > 65535) {
      setError(t("deployments.portHint"));
      return;
    }
    if (form.serviceType === "chat" && form.contextSize < MIN_CONTEXT) {
      setError(t("deployments.contextHint"));
      return;
    }
    if (
      form.serviceType === "chat" &&
      nativeContext &&
      form.contextSize > nativeContext
    ) {
      setError(
        t("deployments.contextExceedsModel", {
          max: formatTokenCount(nativeContext),
        }),
      );
      return;
    }
    if (form.kvCacheType !== "f16" && form.flashAttention === "off") {
      setError(t("deployments.kvRequiresFlash"));
      return;
    }

    setSaving(true);
    try {
      const payload: DeploymentInput = {
        ...form,
        name: form.name.trim(),
      };
      const saved = deployment
        ? await updateDeployment(deployment.id, payload)
        : await createDeployment(payload);
      upsertDeployment(saved);
      toast.success(
        editing ? t("deployments.updated") : t("toast.deploymentCreated"),
        saved.name,
      );
      if (form.apiKeyEnabled && !deployment?.apiKeySet) {
        toast.info(
          t("deployments.apiKeyGeneratedToast"),
          t("deployments.apiKeyGeneratedHint"),
        );
      }
      onClose();
    } catch (err) {
      setError(normalizeError(err).message);
    } finally {
      setSaving(false);
    }
  };

  const gpuNotes = recommendation
    ? recommendation.notes.flatMap((note) => {
        const key = GPU_NOTE_KEYS[note.code];
        return key ? [t(key, { size: note.value ?? 0, count: note.value ?? 0 })] : [];
      })
    : [];

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={editing ? t("deployments.editTitle") : t("deployments.newTitle")}
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            {t("common.cancel")}
          </Button>
          <Button
            variant="primary"
            onClick={save}
            loading={saving}
            disabled={deployableModels.length === 0}
          >
            {editing ? t("common.save") : t("common.create")}
          </Button>
        </>
      }
    >
      {deployableModels.length === 0 ? (
        <div className="rounded-lg border border-warning/25 bg-warning/5 p-4 text-sm text-warning">
          {t("deployments.noModel")}
        </div>
      ) : (
        <div className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label={t("deployments.name")}
              hint={t("deployments.nameHint")}
              className="sm:col-span-2"
            >
              <Input
                value={form.name}
                onChange={(event) => update("name", event.target.value)}
                placeholder={selectedModel?.name ?? t("deployments.namePlaceholder")}
                aria-label={t("deployments.name")}
              />
            </Field>

            <Field
              label={t("deployments.model")}
              hint={t("deployments.modelHint")}
              className="sm:col-span-2"
            >
              <Select
                aria-label={t("deployments.model")}
                value={form.modelId}
                onChange={(event) => onModelChange(event.target.value)}
              >
                {selectableModels.map((model) => (
                  <option key={model.id} value={model.id}>
                    {model.name} · {model.quantization ?? model.format} · {formatBytes(model.size)}
                  </option>
                ))}
              </Select>
              {selectedModel ? (
                <p className="mt-1.5 truncate font-mono text-[11px] text-subtle" title={selectedModel.path}>
                  {selectedModel.path}
                </p>
              ) : null}
              <div className="mt-2.5 flex items-start justify-between gap-3">
                <p className="text-[11px] leading-relaxed text-subtle">
                  {compatibleModels.length === 0
                    ? t("deployments.noCompatibleModels", {
                        type: t(SERVICE_LABEL_KEYS[form.serviceType]),
                      })
                    : showAllModels
                      ? t("deployments.showAllModelsHint")
                      : t("deployments.compatibleModelsHint", {
                          type: t(SERVICE_LABEL_KEYS[form.serviceType]),
                        })}
                </p>
                <div className="flex shrink-0 items-center gap-2">
                  <span className="text-xs text-muted-foreground">
                    {t("deployments.showAllModels")}
                  </span>
                  <Switch
                    checked={showAllActive}
                    onCheckedChange={toggleShowAllModels}
                    disabled={compatibleModels.length === 0}
                    label={t("deployments.showAllModels")}
                  />
                </div>
              </div>
            </Field>

            <Field
              label={t("deployments.serviceType")}
              hint={t("deployments.serviceTypeHint")}
              className="sm:col-span-2"
            >
              <div className="grid gap-2 sm:grid-cols-3">
                {(
                  [
                    {
                      value: "chat" as ServiceType,
                      label: t("service.chat"),
                      description: t("service.chatDesc"),
                      icon: MessageSquareText,
                    },
                    {
                      value: "embedding" as ServiceType,
                      label: t("service.embedding"),
                      description: t("service.embeddingDesc"),
                      icon: Boxes,
                    },
                    {
                      value: "rerank" as ServiceType,
                      label: t("service.rerank"),
                      description: t("service.rerankDesc"),
                      icon: ListFilter,
                    },
                  ] as const
                ).map((option) => {
                  const Icon = option.icon;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      onClick={() => changeServiceType(option.value)}
                      className={`flex flex-col gap-1.5 rounded-lg border p-3 text-left transition-colors ${
                        form.serviceType === option.value
                          ? "border-accent/50 bg-accent/10"
                          : "border-border bg-surface-1 hover:border-border-bright"
                      }`}
                    >
                      <span className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                        <Icon className="size-3.5 text-accent" />
                        {option.label}
                      </span>
                      <span className="text-xs leading-relaxed text-muted-foreground">
                        {option.description}
                      </span>
                    </button>
                  );
                })}
              </div>
            </Field>

            {form.serviceType === "embedding" && looksLikeReranker ? (
              <div className="sm:col-span-2 flex gap-2.5 rounded-lg border border-warning/30 bg-warning/5 p-3 text-xs leading-relaxed text-warning">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                {t("deployments.rerankerEmbeddingWarning")}
              </div>
            ) : null}

            <Field
              label={t("deployments.runtime")}
              hint={t("deployments.runtimeHint")}
            >
              <div
                className={cn(
                  "grid gap-2",
                  gpuTypes.length > 1 ? "grid-cols-2 sm:grid-cols-3" : "grid-cols-2",
                )}
              >
                <button
                  type="button"
                  onClick={() => onRuntimeChange("cpu")}
                  className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs transition-colors ${
                    form.runtimeType === "cpu"
                      ? "border-accent/50 bg-accent/10 text-foreground"
                      : "border-border bg-surface-1 text-muted-foreground hover:border-border-bright"
                  }`}
                >
                  <Cpu className="size-3.5" />
                  CPU
                </button>
                {gpuTypes.map((type) => {
                  const available = runtimeHardwareAvailable(runtime, hardware, type);
                  const selected = form.runtimeType === type;
                  const label =
                    type === "metal" ? "Metal" : type === "vulkan" ? "Vulkan" : "CUDA";
                  return (
                    <button
                      key={type}
                      type="button"
                      onClick={() => available && onRuntimeChange(type)}
                      disabled={!available}
                      className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                        selected
                          ? "border-accent/50 bg-accent/10 text-foreground"
                          : "border-border bg-surface-1 text-muted-foreground hover:border-border-bright"
                      }`}
                    >
                      <Zap className="size-3.5" />
                      {label}
                    </button>
                  );
                })}
              </div>
              {gpuTypes.every((type) => !runtimeHardwareAvailable(runtime, hardware, type)) ? (
                <p className="mt-1.5 text-xs leading-relaxed text-warning">
                  {gpuUnavailableHint}
                </p>
              ) : null}
            </Field>

            <Field label={t("deployments.port")} hint={t("deployments.portHint")}>
              <div className="flex gap-2">
                <Input
                  type="number"
                  min={1024}
                  max={65535}
                  value={form.port}
                  onChange={(event) => update("port", Number(event.target.value))}
                  aria-label={t("deployments.port")}
                />
                <Button
                  type="button"
                  variant="secondary"
                  size="icon"
                  onClick={() => void findPort()}
                  loading={findingPort}
                  title={t("deployments.findPort")}
                  aria-label={t("deployments.findPort")}
                >
                  {findingPort ? null : <RefreshCw className="size-4" />}
                </Button>
              </div>
            </Field>

            <Field
              label={t("deployments.context")}
              hint={
                form.serviceType === "chat"
                  ? nativeContext
                    ? t("deployments.contextHintModel", {
                        max: formatTokenCount(nativeContext),
                      })
                    : t("deployments.contextHint")
                  : t("deployments.contextFixedHint")
              }
            >
              {form.serviceType === "chat" ? (
                <Input
                  type="number"
                  min={MIN_CONTEXT}
                  max={maxContextSize}
                  value={form.contextSize}
                  onChange={(event) => {
                    const value = Number(event.target.value);
                    update(
                      "contextSize",
                      value > maxContextSize ? maxContextSize : value,
                    );
                  }}
                  aria-label={t("deployments.context")}
                />
              ) : (
                <div className="flex h-9.5 items-center justify-between rounded-lg border border-border bg-surface-2 px-3 text-sm">
                  <span className="text-foreground">
                    {nativeContext
                      ? t("deployments.contextModelValue", {
                          tokens: nativeContext.toLocaleString(),
                        })
                      : t("deployments.contextModelUnknown")}
                  </span>
                  <Badge variant="muted">{t("deployments.contextFixed")}</Badge>
                </div>
              )}
            </Field>

            {form.serviceType === "embedding" ? (
              <Field
                label={t("deployments.dimensions")}
                hint={t("deployments.dimensionsHint")}
              >
                <div className="flex h-9.5 items-center justify-between rounded-lg border border-border bg-surface-2 px-3 text-sm">
                  <span className="font-mono text-foreground">
                    {nativeDimension ?? t("common.na")}
                  </span>
                  <Badge variant="muted">{t("deployments.contextFixed")}</Badge>
                </div>
              </Field>
            ) : null}

            <Field
              label={t("deployments.gpuLayers")}
              hint={t("deployments.gpuHint")}
            >
              <div className="flex gap-2">
                <Input
                  type="number"
                  min={-1}
                  max={512}
                  disabled={form.runtimeType === "cpu"}
                  value={form.gpuLayers}
                  onChange={(event) => update("gpuLayers", Number(event.target.value))}
                />
                <Button
                  type="button"
                  variant="secondary"
                  size="icon"
                  disabled={form.runtimeType === "cpu" || !form.modelId || recommending}
                  onClick={() => void loadRecommendation()}
                  title={t("deployments.gpuRecommend")}
                  aria-label={t("deployments.gpuRecommend")}
                >
                  {recommending ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <Gauge className="size-4" />
                  )}
                </Button>
              </div>
            </Field>

            {estimate ? (
              <div className="sm:col-span-2 rounded-lg border border-border bg-surface-1/50 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 text-xs font-medium text-foreground">
                    <MemoryStick className="size-3.5 text-info" />
                    {t("deployments.resourceEstimate")}
                  </span>
                  <Badge variant="muted">{t("deployments.estimate")}</Badge>
                </div>
                <div className="mt-3 space-y-3">
                  {estimate.pools.map((pool) => (
                    <div key={pool.kind}>
                      <div className="flex items-baseline justify-between gap-3 text-xs">
                        <span className="text-muted-foreground">
                          {t(POOL_LABEL_KEYS[pool.kind])}
                        </span>
                        <span className="shrink-0 tabular-nums text-foreground">
                          {t("deployments.resourceNeed", {
                            need: formatBytes(pool.requiredBytes),
                            available:
                              pool.availableBytes === null
                                ? t("common.na")
                                : formatBytes(pool.availableBytes),
                          })}
                        </span>
                      </div>
                      <Progress
                        className="mt-1.5"
                        value={poolUsage(pool)}
                        indicatorClassName={poolTone(pool.severity)}
                      />
                      <p className="mt-1.5 text-[11px] tabular-nums text-subtle">
                        {pool.totalBytes === null || pool.usedBytes === null
                          ? null
                          : `${t("deployments.resourceTotal", {
                              total: formatBytes(pool.totalBytes),
                              used: formatBytes(pool.usedBytes),
                            })} · `}
                        {t("deployments.resourceBreakdown", {
                          weights: formatBytes(pool.weightsBytes),
                          kv: formatBytes(pool.kvCacheBytes),
                          buffer: formatBytes(pool.bufferBytes),
                        })}
                      </p>
                    </div>
                  ))}
                </div>
                {estimate.moe && estimate.expertBytes > 0 ? (
                  <p className="mt-2 text-[11px] leading-relaxed text-subtle">
                    {t("deployments.moeSplit", {
                      experts: formatBytes(estimate.expertBytes),
                      dense: formatBytes(estimate.denseBytes),
                    })}
                  </p>
                ) : null}
                {estimateHints.length ? (
                  <ul className="mt-2.5 space-y-1 text-xs leading-relaxed">
                    {estimateHints.map((hint, index) => (
                      <li
                        key={index}
                        className={hint.tone === "danger" ? "text-danger" : "text-warning"}
                      >
                        · {hint.text}
                      </li>
                    ))}
                  </ul>
                ) : estimateFits ? (
                  <p className="mt-2.5 flex items-center gap-1.5 text-xs text-success">
                    <CheckCircle2 className="size-3.5 shrink-0" />
                    {t("deployments.resourceFits")}
                  </p>
                ) : null}
              </div>
            ) : null}

          </div>

          <div className="rounded-lg border border-border bg-surface-1/40">
            <button
              type="button"
              aria-expanded={advanced}
              onClick={() => setAdvanced((value) => !value)}
              className="flex w-full items-center justify-between gap-3 px-3.5 py-3 text-left"
            >
              <span>
                <span className="text-xs font-medium text-foreground">
                  {t("deployments.advanced")}
                </span>
                <span className="mt-0.5 block text-[11px] text-subtle">
                  {t("deployments.advancedHint")}
                </span>
              </span>
              <ChevronDown
                className={cn(
                  "size-4 shrink-0 text-subtle transition-transform",
                  advanced && "rotate-180",
                )}
              />
            </button>
            {advanced ? (
              <div className="grid gap-4 border-t border-border p-3.5 sm:grid-cols-2">
                <Field label={t("deployments.host")} hint={t("deployments.hostHint")}>
                  <Input
                    value={form.host}
                    onChange={(event) => update("host", event.target.value)}
                    placeholder="127.0.0.1"
                    aria-label={t("deployments.host")}
                  />
                </Field>
                <Field label={t("deployments.threads")} hint={t("deployments.threadsHint")}>
                  <Input
                    type="number"
                    min={0}
                    max={256}
                    value={form.threads}
                    onChange={(event) => update("threads", Number(event.target.value))}
                    aria-label={t("deployments.threads")}
                  />
                </Field>
                <Field label={t("deployments.batch")} hint={t("deployments.batchHint")}>
                  <Input
                    type="number"
                    min={1}
                    max={65536}
                    value={form.batchSize}
                    onChange={(event) => update("batchSize", Number(event.target.value))}
                    aria-label={t("deployments.batch")}
                  />
                </Field>
                <Field
                  label={t("deployments.flashAttention")}
                  hint={t("deployments.flashHint")}
                >
                  <Select
                    aria-label={t("deployments.flashAttention")}
                    value={form.flashAttention}
                    onChange={(event) =>
                      update(
                        "flashAttention",
                        event.target.value as DeploymentInput["flashAttention"],
                      )
                    }
                  >
                    <option value="auto">{t("deployments.flashAuto")}</option>
                    <option value="on">{t("deployments.flashOn")}</option>
                    <option value="off">{t("deployments.flashOff")}</option>
                  </Select>
                </Field>
                <Field
                  label={t("deployments.kvCacheType")}
                  hint={t("deployments.kvCacheTypeHint")}
                >
                  <Select
                    aria-label={t("deployments.kvCacheType")}
                    value={form.kvCacheType}
                    onChange={(event) => {
                      const kvCacheType = event.target
                        .value as DeploymentInput["kvCacheType"];
                      setForm((current) => ({
                        ...current,
                        kvCacheType,
                        flashAttention:
                          kvCacheType !== "f16" && current.flashAttention === "off"
                            ? "auto"
                            : current.flashAttention,
                      }));
                    }}
                  >
                    <option value="f16">{t("deployments.kvF16")}</option>
                    <option value="q8_0">{t("deployments.kvQ8_0")}</option>
                    <option value="q4_0">{t("deployments.kvQ4_0")}</option>
                  </Select>
                </Field>
                <Field
                  label={t("deployments.kvCacheOffload")}
                  hint={
                    form.runtimeType === "cpu"
                      ? t("deployments.kvCacheOffloadCpu")
                      : t("deployments.kvCacheOffloadHint")
                  }
                >
                  <div className="flex h-9.5 items-center justify-between rounded-lg border border-border bg-surface-1 px-3">
                    <span className="text-sm text-foreground">
                      {form.runtimeType !== "cpu" && form.kvCacheOffload
                        ? t("common.enabled")
                        : t("common.disabled")}
                    </span>
                    <Switch
                      checked={form.runtimeType !== "cpu" && form.kvCacheOffload}
                      disabled={form.runtimeType === "cpu"}
                      label={t("deployments.kvCacheOffload")}
                      onCheckedChange={(checked) =>
                        update("kvCacheOffload", checked)
                      }
                    />
                  </div>
                </Field>
              </div>
            ) : null}
          </div>

          {form.host === "0.0.0.0" ? (
            <div className="flex gap-2.5 rounded-lg border border-warning/30 bg-warning/5 p-3 text-xs leading-relaxed text-warning">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" />
              {t("deployments.hostWarning")}
            </div>
          ) : null}

          {recommendation ? (
            <div className="rounded-lg border border-accent/20 bg-accent/5 p-3.5">
              <div className="flex flex-wrap items-center gap-2">
                <Sparkles className="size-3.5 text-accent" />
                <span className="text-xs font-medium text-foreground">
                  {t("deployments.recommendedLayers", {
                    layers: recommendation.recommendedLayers === -1 ? t("common.auto") : recommendation.recommendedLayers,
                  })}
                </span>
                {recommendation.totalLayers ? (
                  <Badge variant="default">
                    {t("deployments.totalLayers", { count: recommendation.totalLayers })}
                  </Badge>
                ) : null}
                <Badge variant="info">
                  {t("deployments.vramBudget", {
                    size: formatBytes(recommendation.vramBudgetBytes),
                  })}
                </Badge>
                {recommendation.moe ? (
                  <Badge variant="info">{t("deployments.moeBadge")}</Badge>
                ) : null}
                {recommendation.estimated ? (
                  <Badge variant="muted">{t("deployments.estimate")}</Badge>
                ) : null}
              </div>
              {gpuNotes.length ? (
                <ul className="mt-2 space-y-1 text-xs leading-relaxed text-muted-foreground">
                  {gpuNotes.map((note, index) => (
                    <li key={index}>· {note}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}

          <div className="rounded-lg border border-border bg-surface-1/50 p-4">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-start gap-2.5">
                <LockKeyhole className="mt-0.5 size-4 text-subtle" />
                <div>
                  <p className="text-xs font-medium text-foreground">
                    {t("deployments.apiKeyEnable")}
                  </p>
                  <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                    {deployment?.apiKeySet
                      ? t("deployments.apiKeyExisting")
                      : t("deployments.apiKeyAutoGenerate")}
                  </p>
                </div>
              </div>
              <Switch
                checked={form.apiKeyEnabled}
                onCheckedChange={(checked) => update("apiKeyEnabled", checked)}
                label={t("deployments.apiKeyEnable")}
              />
            </div>
          </div>

          {error ? (
            <div className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2.5 text-xs text-danger">
              {error}
            </div>
          ) : null}
        </div>
      )}
    </Dialog>
  );
}
