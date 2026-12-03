import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { LogOut, Minimize2, ShieldAlert } from "lucide-react";
import type { CloseRequest } from "@/types";
import { useI18n } from "@/i18n/useI18n";
import { toast } from "@/app/store/useToastStore";
import { normalizeError } from "@/utils/errors";
import { resolveClose } from "@/services/window";
import { Dialog } from "@/components/common/Dialog";
import { Button } from "@/components/common/Button";

export function CloseRequestDialog() {
  const { t } = useI18n();
  const [request, setRequest] = useState<CloseRequest | null>(null);
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState<"tray" | "quit" | "cancel" | null>(null);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let disposed = false;
    void listen<CloseRequest>("close-requested", (event) => {
      setRemember(false);
      setRequest(event.payload);
    }).then((fn) => {
      if (disposed) fn();
      else unlisten = fn;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  const finish = async (action: "tray" | "quit" | "cancel") => {
    setBusy(action);
    try {
      await resolveClose(action, action !== "cancel" && remember);
      setRequest(null);
    } catch (error) {
      toast.error(t("errors.actionFailed"), normalizeError(error).message);
    } finally {
      setBusy(null);
    }
  };

  const running = request?.runningServices ?? 0;
  const quitMode = request?.mode === "quit";

  return (
    <Dialog
      open={Boolean(request)}
      onClose={() => void finish("cancel")}
      title={t("close.title")}
      description={
        quitMode
          ? t("close.descriptionQuit")
          : t("close.description")
      }
      size="sm"
      footer={
        <>
          <Button
            variant="ghost"
            onClick={() => void finish("cancel")}
            disabled={busy !== null}
          >
            {t("common.cancel")}
          </Button>
          <Button
            variant="secondary"
            onClick={() => void finish("tray")}
            loading={busy === "tray"}
            disabled={busy !== null}
          >
            <Minimize2 className="size-4" />
            {t("close.minimize")}
          </Button>
          <Button
            variant="danger"
            onClick={() => void finish("quit")}
            loading={busy === "quit"}
            disabled={busy !== null}
          >
            <LogOut className="size-4" />
            {running > 0 ? t("close.quit") : t("close.quitNoServices")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {running > 0 ? (
          <div className="flex gap-2.5 rounded-lg border border-warning/30 bg-warning/5 p-3 text-xs leading-relaxed text-warning">
            <ShieldAlert className="mt-0.5 size-4 shrink-0" />
            <div>
              <p className="font-medium">
                {t("close.servicesRunning", { count: running })}
              </p>
              <p className="mt-1 text-[11px] opacity-90">
                {quitMode ? t("close.descriptionQuit") : t("close.minimizeHint")}
              </p>
            </div>
          </div>
        ) : (
          <p className="text-xs leading-relaxed text-muted-foreground">
            {t("close.trayNote")}
          </p>
        )}

        {!quitMode ? (
          <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-border bg-surface-1/50 px-3 py-2.5 text-xs text-muted-foreground">
            <input
              type="checkbox"
              checked={remember}
              onChange={(event) => setRemember(event.target.checked)}
              className="size-3.5 accent-[var(--accent)]"
            />
            {t("close.remember")}
          </label>
        ) : null}
      </div>
    </Dialog>
  );
}
