import { create } from "zustand";
import type {
  AppInfo,
  AppPathsInfo,
  AppSettings,
  DeploymentLog,
  DeploymentMetrics,
  DeploymentStatusEvent,
  DeploymentView,
  ImportProgress,
  Model,
  RuntimeInfo,
  ScanProgress,
  SettingsPatch,
  SystemInfo,
} from "@/types";
import * as modelsService from "@/services/models";
import * as deploymentsService from "@/services/deployments";
import * as hardwareService from "@/services/hardware";
import * as runtimeService from "@/services/runtime";
import * as settingsService from "@/services/settings";
import { normalizeError } from "@/utils/errors";
import { setActiveLanguage, translate } from "@/i18n";
import { toast } from "./useToastStore";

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
  paths: AppPathsInfo | null;
  models: Model[];
  modelsLoaded: boolean;
  scanProgress: ScanProgress | null;
  importProgress: ImportProgress | null;
  deployments: DeploymentView[];
  deploymentsLoaded: boolean;
  metrics: Record<string, DeploymentMetrics>;
  logs: Record<string, DeploymentLog[]>;
  bootstrap: () => Promise<void>;
  refreshModels: () => Promise<void>;
  scanModels: () => Promise<void>;
  importModel: (path: string) => Promise<Model>;
  refreshDeployments: () => Promise<void>;
  refreshHardware: () => Promise<void>;
  refreshRuntime: () => Promise<void>;
  setSettings: (settings: AppSettings) => void;
  updateSettings: (patch: SettingsPatch) => Promise<AppSettings>;
  setLanguage: (language: AppSettings["language"]) => Promise<void>;
  setTheme: (theme: Theme) => Promise<void>;
  setScanProgress: (progress: ScanProgress | null) => void;
  setImportProgress: (progress: ImportProgress | null) => void;
  setModels: (models: Model[]) => void;
  upsertDeployment: (deployment: DeploymentView) => void;
  removeDeployment: (deploymentId: string) => void;
  applyStatus: (event: DeploymentStatusEvent) => void;
  setMetrics: (metrics: DeploymentMetrics) => void;
  appendLog: (log: DeploymentLog) => void;
  setLogs: (deploymentId: string, logs: DeploymentLog[]) => void;
  clearLogsLocal: (deploymentId: string) => void;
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

function applyAppearance(language: Language, theme: Theme) {
  const resolved = resolveTheme(theme);
  setActiveLanguage(language);
  document.documentElement.lang = language;
  document.documentElement.classList.toggle("dark", resolved === "dark");
  document.documentElement.classList.toggle("light", resolved === "light");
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
  paths: null,
  models: [],
  modelsLoaded: false,
  scanProgress: null,
  importProgress: null,
  deployments: [],
  deploymentsLoaded: false,
  metrics: {},
  logs: {},

  bootstrap: async () => {
    if (get().bootstrapping) return;
    set({ bootstrapping: true });
    const [settings, models, deployments, hardware, runtime, appInfo, paths] =
      await Promise.allSettled([
        settingsService.getSettings(),
        modelsService.getModels(),
        deploymentsService.getDeployments(),
        hardwareService.getSystemInfo(),
        runtimeService.getRuntimeInfo(),
        settingsService.getAppInfo(),
        settingsService.getAppPaths(),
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
    }
    if (deployments.status === "fulfilled") {
      set({ deployments: deployments.value, deploymentsLoaded: true });
    } else {
      failures.push(normalizeError(deployments.reason).message);
    }
    if (hardware.status === "fulfilled") set({ hardware: hardware.value });
    if (runtime.status === "fulfilled") set({ runtime: runtime.value });
    if (appInfo.status === "fulfilled") set({ appInfo: appInfo.value });
    if (paths.status === "fulfilled") set({ paths: paths.value });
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

  importModel: async (path) => {
    try {
      const model = await modelsService.importModel(path);
      set({ importProgress: null });
      const models = await modelsService.getModels();
      set({ models, modelsLoaded: true });
      toast.success(
        translate(get().lang, "toast.imported", { name: model.name }),
        model.path,
      );
      return model;
    } catch (error) {
      set({ importProgress: null });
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
  setImportProgress: (importProgress) => set({ importProgress }),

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

  removeDeployment: (deploymentId) =>
    set((state) => {
      const metrics = { ...state.metrics };
      const logs = { ...state.logs };
      delete metrics[deploymentId];
      delete logs[deploymentId];
      return {
        deployments: state.deployments.filter((item) => item.id !== deploymentId),
        metrics,
        logs,
      };
    }),

  applyStatus: (event) =>
    set((state) => {
      const index = state.deployments.findIndex((item) => item.id === event.deploymentId);
      if (index === -1) {
        return state;
      }
      const deployments = [...state.deployments];
      deployments[index] = mergeRuntime(deployments[index], event);
      // Token counters belong to one server process. Drop the previous run's metrics as
      // soon as a new run starts so "this run" can never show stale totals.
      if (event.status !== "starting") {
        return { deployments };
      }
      const metrics = { ...state.metrics };
      delete metrics[event.deploymentId];
      return { deployments, metrics };
    }),

  setMetrics: (metrics) =>
    set((state) => ({
      metrics: { ...state.metrics, [metrics.deploymentId]: metrics },
      deployments: state.deployments.map((deployment) =>
        deployment.id === metrics.deploymentId
          ? {
              ...deployment,
              uptimeSeconds: metrics.uptimeSeconds ?? deployment.uptimeSeconds,
              pid: metrics.pid ?? deployment.pid,
            }
          : deployment,
      ),
    })),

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
}));

applyAppearance(useAppStore.getState().lang, useAppStore.getState().theme);

if (typeof window !== "undefined" && window.matchMedia) {
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  media.addEventListener?.("change", () => {
    const { lang, theme } = useAppStore.getState();
    if (theme === "system") applyAppearance(lang, theme);
  });
}
