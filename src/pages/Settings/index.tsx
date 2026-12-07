import { useState } from "react";
import { Link } from "react-router-dom";
import { open } from "@tauri-apps/plugin-dialog";
import {
  ChevronRight,
  Cpu,
  FolderCog,
  FolderOpen,
  HardDrive,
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
import { Field } from "@/components/common/Input";
import { Select } from "@/components/common/Select";
import { Switch } from "@/components/common/Switch";
import { CopyButton } from "@/components/common/CopyButton";
import { openDataDirectory, setModelDirectory } from "@/services/models";
import { validateRuntime } from "@/services/runtime";
import { normalizeError } from "@/utils/errors";
import { formatBytes } from "@/utils/format";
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
  const theme = useAppStore((state) => state.theme);
  const updateSettings = useAppStore((state) => state.updateSettings);
  const setLanguage = useAppStore((state) => state.setLanguage);
  const setTheme = useAppStore((state) => state.setTheme);
  const refreshRuntime = useAppStore((state) => state.refreshRuntime);
  const refreshModels = useAppStore((state) => state.refreshModels);

  const [checking, setChecking] = useState(false);
  const [validating, setValidating] = useState<RuntimeType | null>(null);
  const gpuType = gpuRuntimeType(runtime);
  const gpuHardware = hardware?.metal ?? hardware?.cuda ?? null;
  const [dirBusy, setDirBusy] = useState(false);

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

  const runtimeRow = (type: RuntimeType) => {
    const build = runtimeBuildFor(runtime, type);
    const Icon = type === "cpu" ? Cpu : Zap;
    const label =
      type === "cpu"
        ? t("settings.runtimeCpu")
        : type === "metal"
          ? t("settings.runtimeMetal")
          : t("settings.runtimeCuda");
    return (
      <div className="px-3.5 py-3">
        <div className="flex flex-wrap items-center gap-3">
          <div
            className={cn(
              "flex size-8 shrink-0 items-center justify-center rounded-lg border",
              type !== "cpu"
                ? "border-info/20 bg-info/10 text-info"
                : "border-accent/20 bg-accent/10 text-accent",
            )}
          >
            <Icon className="size-4" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-xs font-medium text-foreground">{label}</p>
              <Badge variant={build?.available ? "success" : "warning"}>
                {build?.available ? t("settings.available") : t("settings.unavailable")}
              </Badge>
            </div>
            <p
              className="mt-0.5 truncate font-mono text-[11px] text-subtle"
              title={build?.version ?? undefined}
            >
              {build?.version ?? t("common.na")}
            </p>
          </div>
          <span className="shrink-0 font-mono text-[11px] text-subtle">
            {build ? formatBytes(build.sizeBytes) : t("common.na")}
          </span>
          <Button
            variant="secondary"
            size="sm"
            className="shrink-0"
            onClick={() => void validate(type)}
            loading={validating === type}
            disabled={validating !== null}
          >
            <ShieldCheck className="size-3.5" />
            {validating === type ? t("settings.validating") : t("settings.validate")}
          </Button>
        </div>
        {build && !build.available && (build.missingFiles.length || build.missingDependencies.length) ? (
          <div className="mt-2 rounded-md border border-warning/20 bg-warning/5 px-2.5 py-2 text-[11px] leading-relaxed text-warning">
            {build.missingFiles.length ? (
              <p>
                {t("settings.missingFiles")}: {build.missingFiles.join(", ")}
              </p>
            ) : null}
            {build.missingDependencies.length ? (
              <p>
                {t("settings.missingDependencies")}: {build.missingDependencies.join(", ")}
              </p>
            ) : null}
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <div>
      <PageHeader title={t("settings.title")} description={t("settings.subtitle")} />

      <Card>
        <CardHeader>
          <div>
            <CardTitle className="flex items-center gap-2">
              <Settings2 className="size-4 text-accent" />
              {t("settings.application")}
            </CardTitle>
            <CardDescription>{t("settings.applicationSubtitle")}</CardDescription>
          </div>
          <Button
            variant="ghost"
            size="sm"
            className="shrink-0"
            onClick={() =>
              openDataDirectory("data").catch((err) =>
                toast.error(t("errors.actionFailed"), normalizeError(err).message),
              )
            }
          >
            <FolderOpen className="size-3.5" />
            {t("settings.openData")}
          </Button>
        </CardHeader>
        <CardContent className="grid gap-6 xl:grid-cols-2 xl:gap-8">
          <section className="min-w-0">
            <div className="flex items-center gap-2">
              <FolderCog className="size-4 text-accent" />
              <h3 className="text-sm font-semibold tracking-tight text-foreground">
                {t("settings.modelLibrary")}
              </h3>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              {t("settings.dirHint")}
            </p>
            <div className="mt-3 rounded-lg border border-border bg-surface-1/60 p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-[11px] uppercase tracking-wide text-subtle">
                  <HardDrive className="size-3" />
                  {t("settings.modelDir")}
                </span>
                <div className="flex items-center gap-1">
                  <CopyButton value={settings?.modelDirectory ?? ""} />
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    title={t("common.openFolder")}
                    aria-label={t("common.openFolder")}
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
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Button variant="secondary" size="sm" onClick={changeDirectory} loading={dirBusy}>
                <FolderOpen className="size-3.5" />
                {t("settings.changeDir")}
              </Button>
              <Link
                to="/models"
                className="inline-flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
              >
                {t("settings.manageModels")}
                <ChevronRight className="size-3.5" />
              </Link>
            </div>
            <p className="mt-2 text-[11px] leading-relaxed text-subtle">
              {t("settings.librarySupport")}
            </p>
          </section>

          <div className="space-y-3 border-t border-border pt-6 xl:border-l xl:border-t-0 xl:pl-8 xl:pt-0">
            <div className="flex items-center justify-between gap-4 rounded-lg border border-border bg-surface-1/50 p-3">
              <div>
                <p className="text-xs font-medium text-foreground">{t("settings.stopOnExit")}</p>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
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

            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={t("settings.language")}>
                <Select
                  aria-label={t("settings.language")}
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
                      "flex h-9.5 items-center gap-2 rounded-lg border px-3 text-xs transition-colors",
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
                      "flex h-9.5 items-center gap-2 rounded-lg border px-3 text-xs transition-colors",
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
            </div>

            <Field label={t("settings.closeBehavior")}>
              <Select
                title={t("settings.closeBehaviorHint")}
                aria-label={t("settings.closeBehavior")}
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
          </div>
        </CardContent>
      </Card>

      <Card className="mt-5">
        <CardHeader>
          <div>
            <CardTitle className="flex items-center gap-2">
              <Cpu className="size-4 text-accent" />
              {t("settings.runtimeSection")}
            </CardTitle>
            <CardDescription>{t("settings.runtimeSubtitle")}</CardDescription>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Badge variant="outline">{runtime?.pinnedVersion ?? t("common.na")}</Badge>
            <Button variant="ghost" size="sm" onClick={check} loading={checking}>
              <RefreshCw className="size-3.5" />
              {t("settings.refreshRuntime")}
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="divide-y divide-border rounded-lg border border-border bg-surface-1/40">
            {runtimeRow("cpu")}
            {gpuType ? runtimeRow(gpuType) : null}
          </div>
          {gpuHardware?.warning ? (
            <div className="rounded-lg border border-warning/20 bg-warning/5 px-3 py-2 text-xs leading-relaxed text-warning">
              {translateBackendText(gpuHardware.warning)}
            </div>
          ) : null}
          {!gpuHardware?.available && gpuHardware?.error ? (
            <div
              className={cn(
                "rounded-lg border px-3 py-2 text-[11px] leading-relaxed",
                !hardware?.metal && hardware?.cuda.driverCompatible === false
                  ? "border-warning/20 bg-warning/5 text-warning"
                  : "border-border bg-surface-1/40 text-muted-foreground",
              )}
            >
              {translateBackendText(gpuHardware.error)}
            </div>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}
