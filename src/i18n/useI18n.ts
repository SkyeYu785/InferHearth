import { useCallback } from "react";
import { useAppStore } from "@/app/store/useAppStore";
import { translate, type TranslationKey } from "./index";

export function useI18n() {
  const language = useAppStore((state) => state.lang);
  const t = useCallback(
    (key: TranslationKey, vars?: Record<string, string | number>) =>
      translate(language, key, vars),
    [language],
  );
  return { t, language };
}
