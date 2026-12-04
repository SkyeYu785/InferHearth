import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";
import { useToastStore } from "@/app/store/useToastStore";
import { useI18n } from "@/i18n/useI18n";
import { cn } from "@/utils/cn";

export function Toaster() {
  const { t } = useI18n();
  const toasts = useToastStore((state) => state.toasts);
  const dismiss = useToastStore((state) => state.dismiss);
  return (
    <div className="pointer-events-none fixed bottom-5 right-5 z-[60] flex w-full max-w-sm flex-col gap-2">
      {toasts.map((item) => {
        const Icon =
          item.kind === "success" ? CheckCircle2 : item.kind === "error" ? AlertCircle : Info;
        return (
          <div
            key={item.id}
            role={item.kind === "error" ? "alert" : "status"}
            aria-live={item.kind === "error" ? "assertive" : "polite"}
            aria-atomic="true"
            className={cn(
              "pointer-events-auto flex items-start gap-3 rounded-xl border bg-background-elevated/95 p-3.5 shadow-2xl backdrop-blur animate-toast",
              item.kind === "success" && "border-success/30",
              item.kind === "error" && "border-danger/35",
              item.kind === "info" && "border-border-strong",
            )}
          >
            <Icon
              className={cn(
                "mt-0.5 size-4.5 shrink-0",
                item.kind === "success" && "text-success",
                item.kind === "error" && "text-danger",
                item.kind === "info" && "text-info",
              )}
            />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-foreground">{item.title}</p>
              {item.message ? (
                <p className="mt-0.5 break-words text-xs leading-relaxed text-muted-foreground">
                  {item.message}
                </p>
              ) : null}
            </div>
            <button
              className="rounded p-0.5 text-subtle transition-colors hover:text-foreground"
              onClick={() => dismiss(item.id)}
              aria-label={t("common.dismiss")}
            >
              <X className="size-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
