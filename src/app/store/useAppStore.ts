import { create } from "zustand";
import type {
  AppInfo,
  AppSettings,
  DeploymentLog,
  DeploymentMetrics,
  DeploymentStatusEvent,
  DeploymentView,
  Model,
  RuntimeInfo,
  ScanProgress,
  SettingsPatch,
  SystemInfo,
  TokenUsage,
} from "@/types";
import * as modelsService from "@/services/models";
import * as deploymentsService from "@/services/deployments";
import * as hardwareService from "@/services/hardware";
import * as runtimeService from "@/services/runtime";
import * as settingsService from "@/services/settings";
import { normalizeError } from "@/utils/errors";
import { setActiveLanguage, translate } from "@/i18n";
import { toast } from "./useToastStore";
import { useChatStore } from "./useChatStore";

export type Language = "en" | "zh";
export type Theme = "system" | "dark" | "light";

interface AppStore {
  bootstrapped: boolean;
  bootstrapping: boolean;
  settings: AppSettings | null;
  lang: Language;
  theme: Theme;
  hardware: SystemInfo | null;
  runtime: RuntimeInfo | null;
  appInfo: AppInfo | null;
  models: Model[];
  modelsLoaded: boolean;
  scanProgress: ScanProgress | null;
  deployments: DeploymentView[];
  deploymentsLoaded: boolean;
  metrics: Record<string, DeploymentMetrics>;
  /** Token totals of the last stopped run, keyed by deployment id. Session state only. */
  lastRunUsage: Record<string, TokenUsage>;
  logs: Record<string, DeploymentLog[]>;
  /** Output cap sent with every chat request. A per-request limit, not the context window. */
  chatMaxTokens: number;
  /** Whether chat requests ask the model to think first; only used by reasoning models. */
  chatReasoning: boolean;
  bootstrap: () => Promise<void>;
  refreshModels: () => Promise<void>;
  scanModels: () => Promise<void>;
  refreshDeployments: () => Promise<void>;
  refreshHardware: () => Promise<void>;
  refreshRuntime: () => Promise<void>;
  setSettings: (settings: AppSettings) => void;
  updateSettings: (patch: SettingsPatch) => Promise<AppSettings>;
  setLanguage: (language: AppSettings["language"]) => Promise<void>;
  setTheme: (theme: Theme) => Promise<void>;
  setScanProgress: (progress: ScanProgress | null) => void;
  setModels: (models: Model[]) => void;
  upsertDeployment: (deployment: DeploymentView) => void;
  removeDeployment: (deploymentId: string) => void;
  applyStatus: (event: DeploymentStatusEvent) => void;
  setMetrics: (metrics: DeploymentMetrics) => void;
  rememberRunUsage: (deploymentId: string, usage: TokenUsage) => void;
  appendLog: (log: DeploymentLog) => void;
  setLogs: (deploymentId: string, logs: DeploymentLog[]) => void;
  clearLogsLocal: (deploymentId: string) => void;
  setChatMaxTokens: (tokens: number) => void;
  setChatReasoning: (enabled: boolean) => void;
}

function resolveLanguage(settings: AppSettings): Language {
  if (settings.language === "zh" || settings.language === "en") return settings.language;
  return navigator.language.toLowerCase().startsWith("zh") ? "zh" : "en";
}

function resolveTheme(theme: Theme): "dark" | "light" {
  if (theme === "system") {
    const media = window.matchMedia?.("(prefers-color-scheme: dark)");
    return media?.matches ? "dark" : "light";
  }
  return theme;
}

/**
 * macOS draws the native title bar on top of the app, so the shell reserves that strip.
 * Only true inside the desktop build; the browser preview keeps the plain layout.
 */
const overlaysTitleBar =
  "__TAURI_INTERNALS__" in window && navigator.userAgent.includes("Macintosh");

/**
 * Keep the window chrome (macOS title bar and its traffic lights) in the app's theme,
 * so a dark app never sits under a light bar, or the reverse.
 */
async function syncWindowTheme(theme: Theme) {
  if (!("__TAURI_INTERNALS__" in window)) return;
  try {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    // "system" hands the window back to the OS appearance.
    await getCurrentWindow().setTheme(theme === "system" ? null : theme);
  } catch {
    // Window chrome is cosmetic; a failed call must not break startup or a theme switch.
  }
}

function applyAppearance(language: Language, theme: Theme) {
  const resolved = resolveTheme(theme);
  setActiveLanguage(language);
  document.documentElement.lang = language;
  document.documentElement.classList.toggle("dark", resolved === "dark");
  document.documentElement.classList.toggle("light", resolved === "light");
  document.documentElement.classList.toggle("titlebar-overlay", overlaysTitleBar);
  void syncWindowTheme(theme);
}

function mergeRuntime(
  deployment: DeploymentView,
  event: DeploymentStatusEvent,
): DeploymentView {
  return {
    ...deployment,
    status: event.status,
    pid: event.pid,
    startedAt: event.startedAt,
    lastHealthAt: event.lastHealthAt,
    exitCode: event.exitCode,
    error: event.error,
    apiBaseUrl: event.apiBaseUrl ?? deployment.apiBaseUrl,
    modelAlias: event.modelAlias ?? deployment.modelAlias,
    uptimeSeconds: event.uptimeSeconds,
    serverContextSize: event.serverContextSize,
  };
}

export const useAppStore = create<AppStore>((set, get) => ({
  bootstrapped: false,
  bootstrapping: false,
  settings: null,
  lang: navigator.language.toLowerCase().startsWith("zh") ? "zh" : "en",
  theme: "system",
  hardware: null,
  runtime: null,
  appInfo: null,
  models: [],
  modelsLoaded: false,
  scanProgress: null,
  deployments: [],
  deploymentsLoaded: false,
  metrics: {},
  lastRunUsage: {},
  logs: {},
  chatMaxTokens: 4096,
  chatReasoning: true,

  bootstrap: async () => {
    if (get().bootstrapping) return;
    set({ bootstrapping: true });
    const [settings, models, deployments, hardware, runtime, appInfo] =
      await Promise.allSettled([
        settingsService.getSettings(),
        modelsService.getModels(),
        deploymentsService.getDeployments(),
        hardwareService.getSystemInfo(),
        runtimeService.getRuntimeInfo(),
        settingsService.getAppInfo(),
      ]);
    const failures: string[] = [];
    if (settings.status === "fulfilled") {
      get().setSettings(settings.value);
    } else {
      failures.push(normalizeError(settings.reason).message);
    }
    if (models.status === "fulfilled") {
      set({ models: models.value, modelsLoaded: true });
    } else {
      failures.push(normalizeError(models.reason).message);
      // Stop the skeleton: a failed load is an empty library, not forever-loading content.
      set({ modelsLoaded: true });
    }
    if (deployments.status === "fulfilled") {
      set({ deployments: deployments.value, deploymentsLoaded: true });
    } else {
      failures.push(normalizeError(deployments.reason).message);
      set({ deploymentsLoaded: true });
    }
    if (hardware.status === "fulfilled") set({ hardware: hardware.value });
    if (runtime.status === "fulfilled") set({ runtime: runtime.value });
    if (appInfo.status === "fulfilled") set({ appInfo: appInfo.value });
    set({ bootstrapped: true, bootstrapping: false });
    if (failures.length > 0) {
      toast.error(translate(get().lang, "errors.loadFailed"), failures[0]);
    }
  },

  refreshModels: async () => {
    const models = await modelsService.getModels();
    set({ models, modelsLoaded: true });
  },

  scanModels: async () => {
    try {
      const models = await modelsService.scanModels();
      set({ models, modelsLoaded: true, scanProgress: null });
      toast.success(
        models.length === 0
          ? translate(get().lang, "toast.scanNoModels")
          : translate(get().lang, "toast.scanDone", { count: models.length }),
      );
    } catch (error) {
      set({ scanProgress: null });
      throw error;
    }
  },

  refreshDeployments: async () => {
    const deployments = await deploymentsService.getDeployments();
    set({ deployments, deploymentsLoaded: true });
  },

  refreshHardware: async () => {
    const hardware = await hardwareService.refreshSystemInfo();
    set({ hardware });
  },

  refreshRuntime: async () => {
    const runtime = await runtimeService.checkRuntime();
    set({ runtime });
  },

  setSettings: (settings) => {
    const language = resolveLanguage(settings);
    const theme = settings.theme;
    applyAppearance(language, theme);
    set({ settings, lang: language, theme });
  },

  updateSettings: async (patch) => {
    const settings = await settingsService.updateSettings(patch);
    get().setSettings(settings);
    return settings;
  },

  setLanguage: async (language) => {
    const settings = await settingsService.updateSettings({ language });
    get().setSettings(settings);
  },

  setTheme: async (theme) => {
    applyAppearance(get().lang, theme);
    set({ theme });
    const settings = await settingsService.updateSettings({ theme });
    get().setSettings(settings);
  },

  setScanProgress: (scanProgress) => set({ scanProgress }),

  setModels: (models) => set({ models, modelsLoaded: true }),

  upsertDeployment: (deployment) =>
    set((state) => {
      const index = state.deployments.findIndex((item) => item.id === deployment.id);
      if (index === -1) {
        return { deployments: [...state.deployments, deployment] };
      }
      const deployments = [...state.deployments];
      deployments[index] = deployment;
      return { deployments };
    }),

  removeDeployment: (deploymentId) => {
    // A deleted deployment has no conversation to return to.
    useChatStore.getState().removeSession(deploymentId);
    set((state) => {
      const metrics = { ...state.metrics };
      const lastRunUsage = { ...state.lastRunUsage };
      const logs = { ...state.logs };
      delete metrics[deploymentId];
      delete lastRunUsage[deploymentId];
      delete logs[deploymentId];
      return {
        deployments: state.deployments.filter((item) => item.id !== deploymentId),
        metrics,
        lastRunUsage,
        logs,
      };
    });
  },

  applyStatus: (event) =>
    set((state) => {
      const index = state.deployments.findIndex((item) => item.id === event.deploymentId);
      if (index === -1) {
        return state;
      }
      const deployments = [...state.deployments];
      deployments[index] = mergeRuntime(deployments[index], event);
      // Metrics belong to one server process. Drop the previous run's samples when a new run
      // starts, and drop the final samples when it stops or fails so a stopped deployment
      // never keeps rendering frozen live values. The final token totals are saved before
      // the stop, so they survive as "last run" until the next run replaces them.
      if (
        event.status !== "starting" &&
        event.status !== "stopped" &&
        event.status !== "failed"
      ) {
        return { deployments };
      }
      const metrics = { ...state.metrics };
      delete metrics[event.deploymentId];
      if (event.status !== "starting") {
        return { deployments, metrics };
      }
      const lastRunUsage = { ...state.lastRunUsage };
      delete lastRunUsage[event.deploymentId];
      return { deployments, metrics, lastRunUsage };
    }),

  setMetrics: (metrics) =>
    set((state) => {
      const deployment = state.deployments.find(
        (item) => item.id === metrics.deploymentId,
      );
      // A poll or a queued event can resolve after the stop notification. Never let a late
      // sample resurrect metrics, uptime, or a PID for a process that has already stopped.
      if (deployment?.status === "stopped" || deployment?.status === "failed") {
        return state;
      }
      return {
        metrics: { ...state.metrics, [metrics.deploymentId]: metrics },
        deployments: state.deployments.map((item) =>
          item.id === metrics.deploymentId
            ? {
                ...item,
                uptimeSeconds: metrics.uptimeSeconds ?? item.uptimeSeconds,
                pid: metrics.pid ?? item.pid,
              }
            : item,
        ),
      };
    }),

  rememberRunUsage: (deploymentId, usage) => {
    // Only the cumulative token counters stay meaningful once the process is gone;
    // CPU, memory, and GPU samples describe a live process and are not kept.
    if (usage.promptTokens == null && usage.generatedTokens == null) return;
    set((state) => ({
      lastRunUsage: {
        ...state.lastRunUsage,
        [deploymentId]: {
          promptTokens: usage.promptTokens,
          promptCachedTokens: usage.promptCachedTokens,
          generatedTokens: usage.generatedTokens,
          tokensPerSecond: usage.tokensPerSecond,
        },
      },
    }));
  },

  appendLog: (log) =>
    set((state) => {
      const current = state.logs[log.deploymentId] ?? [];
      const next = [...current, log];
      if (next.length > 4000) next.splice(0, next.length - 4000);
      return { logs: { ...state.logs, [log.deploymentId]: next } };
    }),

  setLogs: (deploymentId, logs) =>
    set((state) => ({ logs: { ...state.logs, [deploymentId]: logs } })),

  clearLogsLocal: (deploymentId) =>
    set((state) => ({ logs: { ...state.logs, [deploymentId]: [] } })),

  setChatMaxTokens: (tokens) => set({ chatMaxTokens: tokens }),

  setChatReasoning: (enabled) => set({ chatReasoning: enabled }),
}));

applyAppearance(useAppStore.getState().lang, useAppStore.getState().theme);

if (typeof window !== "undefined" && window.matchMedia) {
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  media.addEventListener?.("change", () => {
    const { lang, theme } = useAppStore.getState();
    if (theme === "system") applyAppearance(lang, theme);
  });
}
