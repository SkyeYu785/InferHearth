import { useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { useAppStore } from "@/app/store/useAppStore";
import { toast } from "@/app/store/useToastStore";
import { useI18n } from "@/i18n/useI18n";
import { normalizeError } from "@/utils/errors";

export function useModelImport() {
  const { t } = useI18n();
  const importModel = useAppStore((state) => state.importModel);
  const [busy, setBusy] = useState(false);

  const pickAndImport = async () => {
    if (busy) return;
    try {
      const selected = await open({
        multiple: false,
        directory: false,
        title: t("models.import"),
        filters: [{ name: "GGUF model", extensions: ["gguf"] }],
      });
      if (typeof selected !== "string") return;
      setBusy(true);
      toast.info(t("toast.importStarted"));
      await importModel(selected);
    } catch (error) {
      const normalized = normalizeError(error);
      toast.error(t("errors.importFailed"), normalized.message);
    } finally {
      setBusy(false);
    }
  };

  return { pickAndImport, busy };
}
