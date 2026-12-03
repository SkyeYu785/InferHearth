import { Badge } from "./Badge";
import type { DeploymentStatus, ModelStatus } from "@/types";
import { useI18n } from "@/i18n/useI18n";

const deploymentVariant: Record<
  DeploymentStatus,
  "default" | "accent" | "success" | "warning" | "danger"
> = {
  stopped: "default",
  starting: "warning",
  running: "success",
  stopping: "warning",
  failed: "danger",
};

const modelVariant: Record<ModelStatus, "success" | "warning" | "danger"> = {
  valid: "success",
  incomplete: "warning",
  invalid: "danger",
};

export function DeploymentStatusBadge({ status }: { status: DeploymentStatus }) {
  const { t } = useI18n();
  return (
    <Badge variant={deploymentVariant[status]}>
      <span
        className={
          status === "running"
            ? "size-1.5 rounded-full bg-current shadow-[0_0_8px_currentColor]"
            : status === "starting" || status === "stopping"
              ? "size-1.5 animate-pulse rounded-full bg-current"
              : "size-1.5 rounded-full bg-current opacity-60"
        }
      />
      {t(`status.${status}`)}
    </Badge>
  );
}

export function ModelStatusBadge({ status }: { status: ModelStatus }) {
  const { t } = useI18n();
  return <Badge variant={modelVariant[status]}>{t(`status.${status}`)}</Badge>;
}
