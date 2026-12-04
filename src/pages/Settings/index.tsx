import { useEffect, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import {
  CheckCircle2,
  Cpu,
  Database,
  FolderCog,
  FolderOpen,
  HardDrive,
  Languages,
  Loader2,
  Moon,
  RefreshCw,
  Settings2,
  ShieldCheck,
  Sun,
  Zap,
} from "lucide-react";
import type { RuntimeType } from "@/types";
import { useAppStore } from "@/app/store/useAppStore";
import { toast } from "@/app/store/useToastStore";
import { useI18n } from "@/i18n/useI18n";
import { translateBackendText } from "@/i18n/backendText";
import { PageHeader } from "@/components/layout/PageHeader";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/common/Card";
import { Button } from "@/components/common/Button";
import { Badge } from "@/components/common/Badge";
import { Field, Input, Select } from "@/components/common/Input";
import { Switch } from "@/components/common/Switch";
import { CopyButton } from "@/components/common/CopyButton";
import { openDataDirectory, setModelDirectory } from "@/services/models";
import { validateRuntime } from "@/services/runtime";
import { normalizeError } from "@/utils/errors";
import { formatBytes, truncateMiddle } from "@/utils/format";
import {
  gpuRuntimeType,
  runtimeBuildFor,
} from "@/utils/runtime";
import { cn } from "@/utils/cn";

export default function SettingsPage() {
  const { t } = useI18n();
  const settings = useAppStore((state) => state.settings);
  const runtime = useAppStore((state) => state.runtime);
  const hardware = useAppStore((state) => state.hardware);
  const paths = useAppStore((state) => state.paths);
  const lang = useAppStore((state) => state.lang);
  const theme = useAppStore((state) => state.theme);
  const updateSettings = useAppStore((state) => state.updateSettings);
  const setLanguage = useAppStore((state) => state.setLanguage);
  const setTheme = useAppStore((state) => state.setTheme);
  const refreshRuntime = useAppStore((state) => state.refreshRuntime);
  const refreshModels = useAppStore((state) => state.refreshModels);

  const [host, setHost] = useState(settings?.defaultHost ?? "127.0.0.1");
  const [port, setPort] = useState(settings?.defaultPort ?? 8080);
  const [context, setContext] = useState(settings?.defaultContextSize ?? 8192);
  const [policy, setPolicy] = useState<"auto" | "manual">(
    settings?.defaultGpuLayersPolicy ?? "auto",
  );
  const [savingDefaults, setSavingDefaults] = useState(false);
  const [checking, setChecking] = useState(false);
  const [validating, setValidating] = useState<RuntimeType | null>(null);
  const gpuType = gpuRuntimeType(runtime);
  const gpuHardware = hardware?.metal ?? hardware?.cuda ?? null;
  const [dirBusy, setDirBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!settings) return;
    setHost(settings.defaultHost);
    setPort(settings.defaultPort);
    setContext(settings.defaultContextSize);
    setPolicy(settings.defaultGpuLayersPolicy);
  }, [settings]);

  const saveDefaults = async () => {
    setError(null);
    if (port < 1024 || port > 65535) {
      setError(t("deployments.portHint"));
      return;
    }
    if (context < 256 || context > 1048576) {
      setError(t("deployments.contextHint"));
      return;
    }
    setSavingDefaults(true);
    try {
      await updateSettings({
        defaultHost: host.trim(),
        defaultPort: port,
        defaultContextSize: context,
        defaultGpuLayersPolicy: policy,
      });
      toast.success(t("settings.defaultsSaved"));
    } catch (err) {
      setError(normalizeError(err).message);
    } finally {
      setSavingDefaults(false);
    }
  };

  const changeDirectory = async () => {
    setDirBusy(true);
    try {
      const selected = await open({
        directory: true,
        multiple: false,
        title: t("settings.browseDir"),
        defaultPath: settings?.modelDirectory,
      });
      if (typeof selected !== "string") return;
      const updated = await setModelDirectory(selected);
      useAppStore.getState().setSettings(updated);
      await refreshModels();
      toast.success(t("settings.dirChanged"), selected);
    } catch (err) {
      toast.error(t("errors.actionFailed"), normalizeError(err).message);
    } finally {
      setDirBusy(false);
    }
  };

  const check = async () => {
    setChecking(true);
    try {
      await refreshRuntime();
      toast.success(t("settings.runtimeRefreshDone"));
    } catch (err) {
      toast.error(t("errors.runtimeFailed"), normalizeError(err).message);
    } finally {
      setChecking(false);
    }
  };

  const validate = async (runtimeType: RuntimeType) => {
    setValidating(runtimeType);
    try {
      const build = await validateRuntime(runtimeType);
      const current = useAppStore.getState().runtime;
      if (current) {
        useAppStore.setState({
          runtime:
            runtimeType === "cpu"
              ? { ...current, cpu: build }
              : runtimeType === "metal"
                ? { ...current, metal: build }
                : { ...current, cuda: build },
        });
      }
      if (build.available) {
        toast.success(t("settings.validateOk"), `${build.displayName} ${build.version ?? ""}`);
      } else {
        toast.error(
          t("settings.validateFailed"),
          [...build.missingFiles, ...build.missingDependencies].join(", ") ||
            translateBackendText(build.error) ||
            undefined,
        );
      }
    } catch (err) {
      toast.error(t("settings.validateFailed"), normalizeError(err).message);
    } finally {
      setValidating(null);
    }
  };

  const runtimeCard = (type: RuntimeType) => {
    const build = runtimeBuildFor(runtime, type);
    const Icon = type === "cpu" ? Cpu : Zap;
    const label =
      type === "cpu"
        ? t("settings.runtimeCpu")
        : type === "metal"
          ? t("settings.runtimeMetal")
          : t("settings.runtimeCuda");
    return (
      <div className="rounded-xl border border-border bg-surface-1/50 p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <div
              className={cn(
                "flex size-9 items-center justify-center rounded-lg border",
                type !== "cpu"
                  ? "border-info/20 bg-info/10 text-info"
                  : "border-accent/20 bg-accent/10 text-accent",
              )}
            >
              <Icon className="size-4.5" />
            </div>
            <div>
              <p className="text-sm font-semibold text-foreground">{label}</p>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                {build?.version ?? t("common.na")}
              </p>
            </div>
          </div>
          <Badge variant={build?.available ? "success" : "warning"}>
            {build?.available ? t("settings.available") : t("settings.unavailable")}
          </Badge>
        </div>
        <div className="mt-3 space-y-2 text-[11px]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-subtle">{t("settings.runtimeLocation")}</span>
            <span className="min-w-0 truncate font-mono text-muted-foreground" title={build?.path}>
              {build?.path ? truncateMiddle(build.path, 46) : t("common.na")}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-subtle">{t("models.totalSize")}</span>
            <span className="font-mono text-muted-foreground">
              {build ? t("settings.runtimeSize", { size: formatBytes(build.sizeBytes) }) : t("common.na")}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-subtle">{t("settings.runtimePinned")}</span>
            <span className="font-mono text-muted-foreground">{runtime?.pinnedVersion ?? "—"}</span>
          </div>
        </div>
        {build && !build.available && (build.missingFiles.length || build.missingDependencies.length) ? (
          <div className="mt-2.5 rounded-md border border-warning/20 bg-warning/5 p-2 text-[10px] leading-relaxed text-warning">
            {build.missingFiles.length ? (
              <p>{t("settings.missingFiles")}: {build.missingFiles.join(", ")}</p>
            ) : null}
            {build.missingDependencies.length ? (
              <p>{t("settings.missingDependencies")}: {build.missingDependencies.join(", ")}</p>
            ) : null}
          </div>
        ) : null}
        <Button
          variant="secondary"
          size="sm"
          className="mt-3 w-full"
          onClick={() => void validate(type)}
          loading={validating === type}
          disabled={validating !== null}
        >
          <ShieldCheck className="size-3.5" />
          {validating === type ? t("settings.validating") : t("settings.validate")}
        </Button>
      </div>
    );
  };

  return (
    <div>
      <PageHeader
        title={t("settings.title")}
        description={t("settings.subtitle")}
        actions={
          <Button variant="secondary" onClick={check} loading={checking}>
            <RefreshCw className="size-4" />
            {t("settings.refreshRuntime")}
          </Button>
        }
      />

      <div className="grid gap-5 xl:grid-cols-12">
        <Card className="xl:col-span-7">
          <CardHeader>
            <div>
              <CardTitle className="flex items-center gap-2">
                <FolderCog className="size-4 text-accent" />
                {t("settings.modelLibrary")}
              </CardTitle>
              <CardDescription>{t("settings.dirHint")}</CardDescription>
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="rounded-lg border border-border bg-surface-1/60 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-[10px] uppercase tracking-wide text-subtle">
                  <HardDrive className="size-3" />
                  {t("settings.modelDir")}
                </span>
                <div className="flex items-center gap-1">
                  <CopyButton value={settings?.modelDirectory ?? ""} />
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    onClick={() =>
                      openDataDirectory("models").catch((err) =>
                        toast.error(t("errors.actionFailed"), normalizeError(err).message),
                      )
                    }
                  >
                    <FolderOpen className="size-3.5" />
                  </Button>
                </div>
              </div>
              <p className="mt-1.5 break-all font-mono text-xs text-foreground">
                {settings?.modelDirectory ?? t("common.loading")}
              </p>
            </div>
            <Button variant="secondary" onClick={changeDirectory} loading={dirBusy}>
              <FolderOpen className="size-4" />
              {t("settings.changeDir")}
            </Button>
          </CardContent>
        </Card>

        <Card className="xl:col-span-5">
          <CardHeader>
            <div>
              <CardTitle className="flex items-center gap-2">
                <Settings2 className="size-4 text-accent" />
                {t("settings.application")}
              </CardTitle>
              <CardDescription>{t("settings.stopOnExitHint")}</CardDescription>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-center justify-between gap-4 rounded-lg border border-border bg-surface-1/50 p-3">
              <div>
                <p className="text-xs font-medium text-foreground">{t("settings.stopOnExit")}</p>
                <p className="mt-0.5 text-[10px] text-muted-foreground">
                  {t("settings.stopOnExitHint")}
                </p>
              </div>
              <Switch
                checked={settings?.stopServicesOnExit ?? true}
                onCheckedChange={(checked) => {
                  void updateSettings({ stopServicesOnExit: checked }).catch((err) =>
                    toast.error(t("errors.saveFailed"), normalizeError(err).message),
                  );
                }}
              />
            </div>

            <Field label={t("settings.language")}>
              <Select
                value={settings?.language ?? "auto"}
                onChange={(event) => {
                  void setLanguage(event.target.value as "auto" | "en" | "zh")
                    .then(() => toast.success(t("toast.languageChanged")))
                    .catch((err) =>
                      toast.error(t("errors.saveFailed"), normalizeError(err).message),
                    );
                }}
              >
                <option value="auto">{t("settings.languageAuto")}</option>
                <option value="en">{t("settings.languageEn")}</option>
                <option value="zh">{t("settings.languageZh")}</option>
              </Select>
            </Field>

            <Field label={t("settings.theme")}>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() =>
                    void setTheme("dark").catch((err) =>
                      toast.error(t("errors.saveFailed"), normalizeError(err).message),
                    )
                  }
                  className={cn(
                    "flex items-center gap-2 rounded-lg border px-3 py-2 text-xs transition-colors",
                    theme === "dark"
                      ? "border-accent/50 bg-accent/10 text-foreground"
                      : "border-border bg-surface-1 text-muted-foreground hover:border-border-bright",
                  )}
                >
                  <Moon className="size-3.5" />
                  {t("settings.themeDark")}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void setTheme("light").catch((err) =>
                      toast.error(t("errors.saveFailed"), normalizeError(err).message),
                    )
                  }
                  className={cn(
                    "flex items-center gap-2 rounded-lg border px-3 py-2 text-xs transition-colors",
                    theme === "light"
                      ? "border-accent/50 bg-accent/10 text-foreground"
                      : "border-border bg-surface-1 text-muted-foreground hover:border-border-bright",
                  )}
                >
                  <Sun className="size-3.5" />
                  {t("settings.themeLight")}
                </button>
              </div>
            </Field>

            <Field
              label={t("settings.closeBehavior")}
              hint={t("settings.closeBehaviorHint")}
            >
              <Select
                value={settings?.closeBehavior ?? "ask"}
                onChange={(event) => {
                  void updateSettings({
                    closeBehavior: event.target.value as "ask" | "tray" | "quit",
                  })
                    .then(() => toast.success(t("settings.saved")))
                    .catch((err) =>
                      toast.error(t("errors.saveFailed"), normalizeError(err).message),
                    );
                }}
              >
                <option value="ask">{t("settings.closeAsk")}</option>
                <option value="tray">{t("settings.closeTray")}</option>
                <option value="quit">{t("settings.closeQuit")}</option>
              </Select>
            </Field>

            <div className="rounded-lg border border-border bg-surface-1/50 p-3 text-[10px] leading-relaxed text-muted-foreground">
              <p className="flex items-center gap-1.5">
                <Languages className="size-3.5 text-accent" />
                {lang === "zh" ? "简体中文" : "English"}
              </p>
            </div>
          </CardContent>
        </Card>

        <Card className="xl:col-span-12">
          <CardHeader>
            <div>
              <CardTitle className="flex items-center gap-2">
                <Cpu className="size-4 text-accent" />
                {t("settings.runtimeSection")}
              </CardTitle>
              <CardDescription>{t("settings.runtimeSubtitle")}</CardDescription>
            </div>
            <Badge variant="accent">
              <CheckCircle2 className="size-3" />
              {runtime?.pinnedVersion ?? "b12921"}
            </Badge>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className={cn("grid gap-3", gpuType ? "md:grid-cols-2" : "")}>
              {runtimeCard("cpu")}
              {gpuType ? runtimeCard(gpuType) : null}
            </div>
            {gpuHardware?.warning ? (
              <div className="rounded-lg border border-warning/20 bg-warning/5 px-3 py-2 text-[10px] leading-relaxed text-warning">
                {translateBackendText(gpuHardware.warning)}
              </div>
            ) : null}
            {!gpuHardware?.available && gpuHardware?.error ? (
              <div
                className={cn(
                  "rounded-lg border px-3 py-2 text-[10px] leading-relaxed",
                  !hardware?.metal && hardware?.cuda.driverCompatible === false
                    ? "border-warning/20 bg-warning/5 text-warning"
                    : "border-border bg-surface-1/40 text-muted-foreground",
                )}
              >
                {translateBackendText(gpuHardware.error)}
              </div>
            ) : null}
            <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-surface-1/40 px-3 py-2 text-[10px] text-subtle">
              <span className="min-w-0 truncate">{runtime?.source}</span>
              {runtime?.source ? <CopyButton value={runtime.source} /> : null}
            </div>
          </CardContent>
        </Card>

        <Card className="xl:col-span-7">
          <CardHeader>
            <div>
              <CardTitle className="flex items-center gap-2">
                <Settings2 className="size-4 text-accent" />
                {t("settings.defaults")}
              </CardTitle>
              <CardDescription>{t("settings.defaultsSubtitle")}</CardDescription>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t("settings.defaultHost")}>
                <Input value={host} onChange={(event) => setHost(event.target.value)} />
              </Field>
              <Field label={t("settings.defaultPort")}>
                <Input
                  type="number"
                  min={1024}
                  max={65535}
                  value={port}
                  onChange={(event) => setPort(Number(event.target.value))}
                />
              </Field>
              <Field label={t("settings.defaultContext")}>
                <Input
                  type="number"
                  min={256}
                  max={1048576}
                  value={context}
                  onChange={(event) => setContext(Number(event.target.value))}
                />
              </Field>
              <Field label={t("settings.gpuPolicy")}>
                <Select
                  value={policy}
                  onChange={(event) => setPolicy(event.target.value as "auto" | "manual")}
                >
                  <option value="auto">{t("settings.gpuPolicyAuto")}</option>
                  <option value="manual">{t("settings.gpuPolicyManual")}</option>
                </Select>
              </Field>
            </div>
            {error ? (
              <div className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger">
                {error}
              </div>
            ) : null}
            <div className="flex items-center gap-2">
              <Button variant="primary" onClick={saveDefaults} loading={savingDefaults}>
                {t("common.save")}
              </Button>
              <span className="text-[10px] text-subtle">{t("settings.restartRequired")}</span>
            </div>
          </CardContent>
        </Card>

        <Card className="xl:col-span-5">
          <CardHeader>
            <div>
              <CardTitle className="flex items-center gap-2">
                <Database className="size-4 text-accent" />
                {t("settings.paths")}
              </CardTitle>
              <CardDescription>{paths?.dataDir}</CardDescription>
            </div>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {[
              { label: t("settings.dataDir"), value: paths?.dataDir, kind: "data" },
              { label: t("settings.logsDir"), value: paths?.logsDir, kind: "logs" },
              { label: t("settings.dbPath"), value: paths?.databasePath, kind: "database" },
            ].map((item) => (
              <div
                key={item.kind}
                className="flex items-center gap-2 rounded-lg border border-border bg-surface-1/50 px-3 py-2"
              >
                <div className="min-w-0 flex-1">
                  <p className="text-[10px] uppercase tracking-wide text-subtle">{item.label}</p>
                  <p className="truncate font-mono text-[10px] text-muted-foreground" title={item.value}>
                    {item.value ?? "—"}
                  </p>
                </div>
                <CopyButton value={item.value ?? ""} />
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={() =>
                    openDataDirectory(item.kind).catch((err) =>
                      toast.error(t("errors.actionFailed"), normalizeError(err).message),
                    )
                  }
                >
                  <FolderOpen className="size-3.5" />
                </Button>
              </div>
            ))}
            <Button
              variant="secondary"
              size="sm"
              className="w-full"
              onClick={() =>
                openDataDirectory("data").catch((err) =>
                  toast.error(t("errors.actionFailed"), normalizeError(err).message),
                )
              }
            >
              <FolderOpen className="size-3.5" />
              {t("settings.openData")}
            </Button>
          </CardContent>
        </Card>
      </div>

      {validating ? (
        <div className="fixed bottom-5 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-full border border-border-strong bg-background-elevated px-4 py-2 text-xs text-muted-foreground shadow-xl">
          <Loader2 className="size-3.5 animate-spin text-accent" />
          {t("settings.validating")}
        </div>
      ) : null}
    </div>
  );
}
