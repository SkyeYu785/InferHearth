import { Github, ShieldAlert } from "lucide-react";
import logoUrl from "@/assets/logo.svg";
import { useAppStore } from "@/app/store/useAppStore";
import { useI18n } from "@/i18n/useI18n";
import { PageHeader } from "@/components/layout/PageHeader";
import {
  Card,
  CardContent,
  CardFooter,
} from "@/components/common/Card";
import { Badge } from "@/components/common/Badge";
import { CopyButton } from "@/components/common/CopyButton";
import { platformLabel } from "@/utils/runtime";

const PROJECT_URL = "https://github.com/SkyeYu785/InferHearth";

export default function AboutPage() {
  const { t } = useI18n();
  const appInfo = useAppStore((state) => state.appInfo);
  const runtime = useAppStore((state) => state.runtime);
  const isMac = appInfo?.platform?.startsWith("macos") ?? false;

  const platform =
    platformLabel(appInfo?.platform) || appInfo?.platform || t("common.unknown");
  const runtimeVersion = runtime?.pinnedVersion
    ? t("about.runtimeVersion", { version: runtime.pinnedVersion })
    : t("common.na");

  const facts = [
    { label: t("about.platform"), value: platform },
    { label: t("about.tauri"), value: appInfo?.tauriVersion ?? t("common.na") },
    { label: t("about.runtime"), value: runtimeVersion },
  ];

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader title={t("about.title")} description={t("app.tagline")} />

      <Card>
        <CardContent className="p-6">
          <div className="grid gap-8 xl:grid-cols-[minmax(0,1.3fr)_minmax(0,0.7fr)] xl:gap-10">
            <div className="min-w-0">
              <div className="flex items-start gap-4">
                <img
                  src={logoUrl}
                  alt=""
                  className="size-16 shrink-0 rounded-2xl shadow-[0_0_40px_-12px_var(--accent)]"
                />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-xl font-semibold tracking-tight text-foreground">
                      {t("app.name")}
                    </h2>
                    <Badge variant="accent">v{appInfo?.version ?? "1.0.0"}</Badge>
                  </div>
                  <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground">
                    {isMac ? t("about.descriptionMac") : t("about.description")}
                  </p>
                </div>
              </div>
            </div>

            <dl className="divide-y divide-border border-t border-border xl:border-t-0">
              {facts.map((item) => (
                <div
                  key={item.label}
                  className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0"
                >
                  <dt className="shrink-0 text-xs text-muted-foreground">{item.label}</dt>
                  <dd
                    className="min-w-0 truncate font-mono text-xs text-foreground"
                    title={item.value}
                  >
                    {item.value}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        </CardContent>
        <CardFooter className="flex-wrap gap-x-4 gap-y-2">
          <span className="flex shrink-0 items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-subtle">
            <Github className="size-3.5" />
            {t("about.project")}
          </span>
          <div className="flex min-w-0 flex-1 items-center justify-end gap-2">
            <span
              className="min-w-0 truncate font-mono text-xs text-muted-foreground"
              title={PROJECT_URL}
            >
              {PROJECT_URL}
            </span>
            <CopyButton
              value={PROJECT_URL}
              label={t("about.copyLink")}
              variant="secondary"
              size="sm"
            />
          </div>
        </CardFooter>
      </Card>

      <p className="mt-5 flex items-start gap-2 text-[11px] leading-relaxed text-warning">
        <ShieldAlert className="mt-0.5 size-3.5 shrink-0" />
        {t("about.modelDisclaimer")}
      </p>
    </div>
  );
}
