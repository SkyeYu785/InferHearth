import { Link, useLocation } from "react-router-dom";
import { Activity, Cpu, Sparkles } from "lucide-react";
import { useAppStore } from "@/app/store/useAppStore";
import { useI18n } from "@/i18n/useI18n";
import { cn } from "@/utils/cn";
import { activeRuntimeBuild } from "@/utils/runtime";
import type { TranslationKey } from "@/i18n";

const titles: Record<string, TranslationKey> = {
  "/": "overview.title",
  "/models": "models.title",
  "/deployments": "deployments.title",
  "/settings": "settings.title",
  "/about": "about.title",
};

export function TopBar() {
  const { t } = useI18n();
  const location = useLocation();
  const runtime = useAppStore((state) => state.runtime);
  const hardware = useAppStore((state) => state.hardware);
  const deployments = useAppStore((state) => state.deployments);
  const runningDeployments = deployments.filter(
    (deployment) => deployment.status === "running" || deployment.status === "starting",
  );
  const running = runningDeployments[0];
  const pageKey = `/${location.pathname.split("/")[1] ?? ""}`.replace("//", "/");
  const titleKey =
    titles[location.pathname] ??
    (location.pathname.startsWith("/deployments/")
      ? "deployments.title"
      : titles[pageKey] ?? "overview.title");
  const runtimeBuild = activeRuntimeBuild(runtime, hardware);

  return (
    <header className="flex h-14 shrink-0 items-center justify-between gap-6 border-b border-border bg-background/55 px-8 backdrop-blur-xl">
      <div className="flex min-w-0 items-center gap-2 text-xs">
        <span className="font-semibold tracking-tight text-foreground">{t("app.name")}</span>
        <span className="text-subtle">/</span>
        <span className="truncate text-muted-foreground">{t(titleKey)}</span>
      </div>
      <div className="flex shrink-0 items-center gap-2.5">
        {runtimeBuild ? (
          <div
            className={cn(
              "hidden items-center gap-2 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium sm:flex",
              runtimeBuild.available
                ? "border-border-strong bg-surface-1 text-muted-foreground"
                : "border-warning/30 bg-warning/10 text-warning",
            )}
          >
            <Cpu className="size-3.5" />
            <span>
              {runtimeBuild.displayName} · {runtime?.pinnedVersion}
            </span>
          </div>
        ) : null}
        {running ? (
          <Link
            to={runningDeployments.length > 1 ? "/deployments" : `/deployments/${running.id}`}
            className="flex items-center gap-2 rounded-lg border border-accent/30 bg-accent/10 px-3 py-1.5 text-[11px] font-semibold text-accent transition-colors hover:bg-accent/15"
          >
            <Activity className="size-3.5" />
            <span className="max-w-40 truncate">
              {runningDeployments.length > 1
                ? t("topbar.servicesRunning", { count: runningDeployments.length })
                : running.modelName ?? running.name}
            </span>
            <span className="size-1.5 animate-pulse rounded-full bg-accent shadow-[0_0_8px_var(--accent)]" />
          </Link>
        ) : (
          <div className="flex items-center gap-2 rounded-lg border border-border bg-surface-1 px-3 py-1.5 text-[11px] text-muted-foreground">
            <span className="size-1.5 rounded-full bg-subtle/50" />
            {t("topbar.idle")}
          </div>
        )}
        <div className="flex size-8 items-center justify-center rounded-lg border border-border bg-surface-1 text-subtle">
          <Sparkles className="size-3.5" />
        </div>
      </div>
    </header>
  );
}
