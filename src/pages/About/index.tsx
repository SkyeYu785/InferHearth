import {
  Boxes,
  Copy,
  Cpu,
  GitBranch,
  Heart,
  ScrollText,
  ShieldCheck,
  Sparkles,
  Terminal,
  Zap,
} from "lucide-react";
import logoUrl from "@/assets/logo.svg";
import { useAppStore } from "@/app/store/useAppStore";
import { useI18n } from "@/i18n/useI18n";
import { translateBackendText } from "@/i18n/backendText";
import { PageHeader } from "@/components/layout/PageHeader";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/common/Card";
import { Badge } from "@/components/common/Badge";
import { Button } from "@/components/common/Button";
import { CopyButton } from "@/components/common/CopyButton";
import { openDataDirectory } from "@/services/models";
import { toast } from "@/app/store/useToastStore";
import { copyText } from "@/utils/format";
import { normalizeError } from "@/utils/errors";
import { gpuRuntimeBuild, platformLabel } from "@/utils/runtime";
import { cn } from "@/utils/cn";

const LLAMA_CPP_URL = "https://github.com/ggml-org/llama.cpp";

export default function AboutPage() {
  const { t } = useI18n();
  const appInfo = useAppStore((state) => state.appInfo);
  const runtime = useAppStore((state) => state.runtime);
  const hardware = useAppStore((state) => state.hardware);
  const isMac = appInfo?.platform?.startsWith("macos") ?? false;
  const gpuBuild = gpuRuntimeBuild(runtime);
  const gpuHardware = hardware?.metal ?? hardware?.cuda ?? null;
  const features = [
    t("about.feature1"),
    t("about.feature2"),
    t("about.feature3"),
    t("about.feature4"),
  ];

  return (
    <div>
      <PageHeader title={t("about.title")} description={t("app.tagline")} />

      <div className="grid gap-5 xl:grid-cols-12">
        <Card className="relative overflow-hidden xl:col-span-8">
          <div className="hero-grid absolute inset-0 opacity-40" />
          <div className="absolute -right-16 -top-16 size-64 rounded-full bg-accent/10 blur-3xl" />
          <CardContent className="relative p-7">
            <div className="flex flex-col gap-5 sm:flex-row sm:items-start">
              <img
                src={logoUrl}
                alt=""
                className="size-16 shrink-0 rounded-2xl shadow-[0_0_40px_-12px_var(--accent)]"
              />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-2xl font-semibold tracking-tight text-foreground">
                    {t("app.name")}
                  </h2>
                  <Badge variant="accent">V{appInfo?.version ?? "1.0.0"}</Badge>
                  <Badge variant="outline">
                    {isMac ? t("about.madeForMac") : t("about.madeFor")}
                  </Badge>
                </div>
                <p className="mt-3 max-w-2xl text-sm leading-relaxed text-muted-foreground">
                  {isMac ? t("about.descriptionMac") : t("about.description")}
                </p>
                <div className="mt-5 flex flex-wrap gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() =>
                      copyText(LLAMA_CPP_URL)
                        .then(() => toast.success(t("toast.copyOk")))
                        .catch(() => toast.error(t("errors.copyFailed")))
                    }
                  >
                    <GitBranch className="size-3.5" />
                    {t("about.copyLink")}
                    <Copy className="size-3" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      openDataDirectory("data").catch((err) =>
                        toast.error(t("errors.actionFailed"), normalizeError(err).message),
                      )
                    }
                  >
                    <Boxes className="size-3.5" />
                    {t("settings.openData")}
                  </Button>
                </div>
              </div>
            </div>

            <div className="mt-7 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              {[
                { label: t("about.version"), value: appInfo?.version ?? "1.0.0" },
                { label: t("about.tauri"), value: appInfo?.tauriVersion ?? "2" },
                {
                  label: t("about.platform"),
                  value: platformLabel(appInfo?.platform) || appInfo?.platform || "Unknown",
                },
                {
                  label: t("about.runtime"),
                  value: runtime?.pinnedVersion ?? "b12921",
                },
              ].map((item) => (
                <div
                  key={item.label}
                  className="rounded-lg border border-border bg-surface-1/50 p-3"
                >
                  <p className="text-[10px] uppercase tracking-wide text-subtle">
                    {item.label}
                  </p>
                  <p className="mt-1 truncate font-mono text-xs text-foreground">
                    {item.value}
                  </p>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        <Card className="xl:col-span-4">
          <CardHeader>
            <div>
              <CardTitle className="flex items-center gap-2">
                <Sparkles className="size-4 text-accent" />
                {t("about.features")}
              </CardTitle>
              <CardDescription>{t("about.techBody")}</CardDescription>
            </div>
          </CardHeader>
          <CardContent>
            <ul className="space-y-3">
              {features.map((feature) => (
                <li key={feature} className="flex items-start gap-2.5 text-xs leading-relaxed">
                  <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-success" />
                  <span className="text-muted-foreground">{feature}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>

        <Card className="xl:col-span-6">
          <CardHeader>
            <div>
              <CardTitle className="flex items-center gap-2">
                <Terminal className="size-4 text-accent" />
                {t("about.bundledRuntime")}
              </CardTitle>
              <CardDescription>{t("about.runtimeVersion", { version: runtime?.manifestVersion ?? "llama.cpp b12921" })}</CardDescription>
            </div>
            <Badge variant="success">{runtime?.pinnedVersion ?? "b12921"}</Badge>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid grid-cols-2 gap-2.5">
              {[
                { type: "CPU", build: runtime?.cpu, icon: Cpu },
                ...(gpuBuild
                  ? [{ type: gpuBuild.displayName, build: gpuBuild, icon: Zap }]
                  : []),
              ].map((item) => {
                const Icon = item.icon;
                return (
                  <div
                    key={item.type}
                    className="rounded-lg border border-border bg-surface-1/50 p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                        <Icon className="size-3.5 text-accent" />
                        {item.type}
                      </span>
                      <Badge variant={item.build?.available ? "success" : "warning"}>
                        {item.build?.available
                          ? t("settings.available")
                          : t("settings.unavailable")}
                      </Badge>
                    </div>
                    <p className="mt-2 truncate font-mono text-[10px] text-subtle" title={item.build?.path}>
                      {item.build?.path ?? t("common.na")}
                    </p>
                    <p className="mt-1 truncate text-[10px] text-muted-foreground">
                      {item.build?.version ?? t("common.na")}
                    </p>
                  </div>
                );
              })}
            </div>
            <div className="flex items-center gap-2 rounded-lg border border-border bg-surface-1/50 px-3 py-2">
              <span className="min-w-0 flex-1 truncate font-mono text-[10px] text-muted-foreground">
                {LLAMA_CPP_URL}
              </span>
              <CopyButton value={LLAMA_CPP_URL} />
            </div>
            {hardware?.metal?.available ? (
              <p className="text-[10px] text-success">
                {hardware.metal.deviceName ?? "Apple Silicon"}
                {hardware.metal.metalFamily ? ` · ${hardware.metal.metalFamily}` : ""}
                {hardware.metal.gpuCores
                  ? ` · ${t("overview.gpuCores", { count: hardware.metal.gpuCores })}`
                  : ""}
              </p>
            ) : hardware?.cuda.available ? (
              <p className="text-[10px] text-success">
                NVIDIA {hardware.cuda.deviceName} · CUDA {hardware.cuda.driverCudaVersion}
                {hardware.cuda.driverVersion
                  ? ` · driver ${hardware.cuda.driverVersion}`
                  : ""}
              </p>
            ) : null}
            {gpuHardware?.warning ? (
              <p
                className={cn(
                  "text-[10px] leading-relaxed",
                  hardware?.metal ? "text-muted-foreground" : "text-warning",
                )}
              >
                {translateBackendText(gpuHardware.warning)}
              </p>
            ) : null}
            {gpuHardware && !gpuHardware.available && gpuHardware.error ? (
              <p
                className={cn(
                  "text-[10px] leading-relaxed",
                  !hardware?.metal && hardware?.cuda.driverCompatible === false
                    ? "text-warning"
                    : "text-muted-foreground",
                )}
              >
                {translateBackendText(gpuHardware.error)}
              </p>
            ) : null}
          </CardContent>
        </Card>

        <Card className="xl:col-span-6">
          <CardHeader>
            <div>
              <CardTitle className="flex items-center gap-2">
                <ScrollText className="size-4 text-accent" />
                {t("about.license")}
              </CardTitle>
              <CardDescription>MIT · llama.cpp b12921 · Tauri 2</CardDescription>
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="rounded-lg border border-border bg-surface-1/50 p-3.5">
              <p className="text-[10px] uppercase tracking-wide text-subtle">
                {t("about.thirdParty")}
              </p>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                llama.cpp (MIT), LLVM OpenMP runtime (Apache-2.0 with LLVM exceptions),
                Rust crates and npm packages. GPU display drivers are never bundled.
              </p>
            </div>
            <div className="rounded-lg border border-warning/20 bg-warning/5 p-3.5 text-[11px] leading-relaxed text-warning">
              {t("about.modelDisclaimer")}
            </div>
            <div className="flex flex-wrap items-center gap-2 text-[10px] text-subtle">
              <span className="inline-flex items-center gap-1">
                <Heart className="size-3 text-danger" />
                Built for local AI
              </span>
              <span>·</span>
              <span>{t("about.techBody")}</span>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
