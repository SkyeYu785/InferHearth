import { Link, NavLink } from "react-router-dom";
import { Boxes, LayoutDashboard, Rocket, Settings } from "lucide-react";
import logoUrl from "@/assets/logo.svg";
import { useAppStore } from "@/app/store/useAppStore";
import { useI18n } from "@/i18n/useI18n";
import { cn } from "@/utils/cn";
import type { TranslationKey } from "@/i18n";

const mainNav: Array<{ to: string; label: TranslationKey; icon: typeof LayoutDashboard }> = [
  { to: "/", label: "nav.overview", icon: LayoutDashboard },
  { to: "/models", label: "nav.models", icon: Boxes },
  { to: "/deployments", label: "nav.deployments", icon: Rocket },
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
            ? "nav-active text-foreground"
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
  const appInfo = useAppStore((state) => state.appInfo);
  const deployments = useAppStore((state) => state.deployments);
  const running = deployments.filter(
    (deployment) => deployment.status === "running" || deployment.status === "starting",
  );
  const primary = running[0];

  return (
    <aside className="flex w-60 shrink-0 flex-col border-r border-border bg-background-elevated/55 backdrop-blur-xl">
      <div className="flex items-center gap-2.5 px-4 pb-5 pt-6">
        <img
          src={logoUrl}
          alt=""
          className="size-9 shrink-0 rounded-xl shadow-[0_0_24px_-8px_var(--accent)]"
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2">
            <span className="text-[15px] font-semibold tracking-tight">{t("app.name")}</span>
            <span className="shrink-0 font-mono text-[11px] text-subtle">
              {t("sidebar.version", { version: appInfo?.version ?? "1.0.0" })}
            </span>
          </div>
          <div className="whitespace-nowrap text-[11px] text-subtle">{t("app.tagline")}</div>
        </div>
      </div>

      <nav className="flex flex-1 flex-col gap-1 px-3 py-2">
        {mainNav.map((item) => (
          <NavItem key={item.to} to={item.to} labelKey={item.label} icon={item.icon} />
        ))}
        <div className="mt-auto pt-4">
          <NavItem to="/settings" labelKey="nav.settings" icon={Settings} />
        </div>
      </nav>

      <div className="border-t border-border px-3 py-3">
        {running.length > 0 && primary ? (
          <Link
            to={running.length > 1 ? "/deployments" : `/deployments/${primary.id}`}
            className="flex items-center gap-2 rounded-lg border border-accent/25 bg-accent/10 px-2.5 py-2 text-[11px] font-medium text-accent transition-colors hover:bg-accent/15"
          >
            <span className="size-1.5 shrink-0 animate-pulse rounded-full bg-accent shadow-[0_0_10px_var(--accent)]" />
            <span className="truncate">
              {running.length > 1
                ? t("shell.servicesRunning", { count: running.length })
                : primary.modelName ?? primary.name}
            </span>
          </Link>
        ) : (
          <div className="flex items-center gap-2 px-2.5 py-2 text-[11px] text-subtle">
            <span className="size-1.5 rounded-full bg-subtle/50" />
            {t("shell.idle")}
          </div>
        )}
      </div>
    </aside>
  );
}
