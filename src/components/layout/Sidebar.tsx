import { NavLink } from "react-router-dom";
import {
  Boxes,
  Cpu,
  Info,
  LayoutDashboard,
  Rocket,
  Settings,
} from "lucide-react";
import logoUrl from "@/assets/logo.svg";
import { useAppStore } from "@/app/store/useAppStore";
import { useI18n } from "@/i18n/useI18n";
import { cn } from "@/utils/cn";
import { activeRuntimeBuild, platformLabel } from "@/utils/runtime";
import type { TranslationKey } from "@/i18n";

const mainNav: Array<{ to: string; label: TranslationKey; icon: typeof LayoutDashboard }> = [
  { to: "/", label: "nav.overview", icon: LayoutDashboard },
  { to: "/models", label: "nav.models", icon: Boxes },
  { to: "/deployments", label: "nav.deployments", icon: Rocket },
];

const systemNav: Array<{ to: string; label: TranslationKey; icon: typeof Settings }> = [
  { to: "/settings", label: "nav.settings", icon: Settings },
  { to: "/about", label: "nav.about", icon: Info },
];

function NavItem({
  to,
  labelKey,
  icon: Icon,
}: {
  to: string;
  labelKey: TranslationKey;
  icon: typeof LayoutDashboard;
}) {
  const { t } = useI18n();
  return (
    <NavLink
      to={to}
      end={to === "/"}
      className={({ isActive }) =>
        cn(
          "group relative flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors",
          isActive
            ? "bg-surface-2 text-foreground"
            : "text-muted-foreground hover:bg-surface-1 hover:text-foreground",
        )
      }
    >
      {({ isActive }) => (
        <>
          <span
            className={cn(
              "absolute left-0 top-1/2 h-5 w-0.5 -translate-y-1/2 rounded-full bg-accent transition-opacity",
              isActive ? "opacity-100" : "opacity-0",
            )}
          />
          <Icon
            className={cn(
              "size-4.5 transition-colors",
              isActive ? "text-accent" : "text-subtle group-hover:text-muted-foreground",
            )}
          />
          <span>{t(labelKey)}</span>
        </>
      )}
    </NavLink>
  );
}

export function Sidebar() {
  const { t } = useI18n();
  const runtime = useAppStore((state) => state.runtime);
  const hardware = useAppStore((state) => state.hardware);
  const deployments = useAppStore((state) => state.deployments);
  const appInfo = useAppStore((state) => state.appInfo);
  const runningDeployments = deployments.filter(
    (deployment) => deployment.status === "running" || deployment.status === "starting",
  );
  const running = runningDeployments[0];
  const runtimeBuild = activeRuntimeBuild(runtime, hardware);
  const runtimeReady = Boolean(runtimeBuild?.available);

  return (
    <aside className="flex w-60 shrink-0 flex-col border-r border-border bg-background-elevated/55 backdrop-blur-xl">
      <div className="flex items-center gap-3 px-5 pb-5 pt-6">
        <img
          src={logoUrl}
          alt=""
          className="size-9 shrink-0 rounded-xl shadow-[0_0_24px_-8px_var(--accent)]"
        />
        <div className="min-w-0">
          <div className="text-[15px] font-semibold tracking-tight">{t("app.name")}</div>
          <div className="truncate text-[11px] text-subtle">{t("app.tagline")}</div>
        </div>
      </div>

      <nav className="flex flex-1 flex-col gap-6 px-3 py-2">
        <div className="space-y-1">
          {mainNav.map((item) => (
            <NavItem
              key={item.to}
              to={item.to}
              labelKey={item.label}
              icon={item.icon}
            />
          ))}
        </div>
        <div className="space-y-1">
          <div className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-subtle">
            {t("nav.system")}
          </div>
          {systemNav.map((item) => (
            <NavItem
              key={item.to}
              to={item.to}
              labelKey={item.label}
              icon={item.icon}
            />
          ))}
        </div>
      </nav>

      <div className="p-3">
        <div className="rounded-xl border border-border bg-surface-1/70 p-3.5">
          <div className="mb-2.5 flex items-center justify-between">
            <span className="text-[11px] font-medium text-muted-foreground">
              {t("sidebar.localRuntime")}
            </span>
            <span
              className={cn(
                "size-1.5 rounded-full",
                runtimeReady
                  ? "bg-success shadow-[0_0_8px_var(--success)]"
                  : "bg-warning shadow-[0_0_8px_var(--warning)]",
              )}
            />
          </div>
          <div className="flex items-center gap-2 text-xs">
            <Cpu className="size-3.5 text-subtle" />
            <span className="font-medium text-foreground">
              {runtimeBuild?.displayName ?? "llama.cpp"}
            </span>
            <span className="truncate text-subtle">
              {runtime?.pinnedVersion ?? ""}
            </span>
          </div>
          <div className="mt-2.5 flex items-center gap-2 text-[11px] text-muted-foreground">
            <span
              className={cn(
                "size-1.5 rounded-full",
                running ? "animate-pulse bg-accent" : "bg-subtle/50",
              )}
            />
            <span className="truncate">
              {runningDeployments.length > 1
                ? t("sidebar.services", { count: runningDeployments.length })
                : running
                  ? running.modelName ?? running.name
                  : t("sidebar.idle")}
            </span>
          </div>
        </div>
        <div className="px-2 pt-3 text-center text-[10px] tracking-wide text-subtle">
          {t("sidebar.version", { version: appInfo?.version ?? "1.0.0" })}
          {platformLabel(appInfo?.platform) ? ` · ${platformLabel(appInfo?.platform)}` : ""}
        </div>
      </div>
    </aside>
  );
}
