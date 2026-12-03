import { useEffect } from "react";
import { listen } from "@tauri-apps/api/event";
import { useAppStore } from "@/app/store/useAppStore";
import type {
  AppSettings,
  DeploymentLog,
  DeploymentMetrics,
  DeploymentStatusEvent,
  DeploymentView,
  ImportProgress,
  Model,
  RuntimeInfo,
  ScanProgress,
  SystemInfo,
} from "@/types";

export function useBackendEvents() {
  useEffect(() => {
    let disposed = false;
    const unlisteners: Array<() => void> = [];

    const register = async <T,>(
      event: string,
      handler: (payload: T) => void,
    ) => {
      const unlisten = await listen<T>(event, (message) => handler(message.payload));
      if (disposed) unlisten();
      else unlisteners.push(unlisten);
    };

    void Promise.all([
      register<DeploymentStatusEvent>("deployment-status-changed", (event) => {
        const store = useAppStore.getState();
        if (store.deployments.some((deployment) => deployment.id === event.deploymentId)) {
          store.applyStatus(event);
        } else if (store.deploymentsLoaded) {
          void store.refreshDeployments().catch(() => undefined);
        }
      }),
      register<DeploymentMetrics>("deployment-metrics", (metrics) => {
        useAppStore.getState().setMetrics(metrics);
      }),
      register<DeploymentLog>("deployment-log", (log) => {
        useAppStore.getState().appendLog(log);
      }),
      register<DeploymentView>("deployment-config-changed", (deployment) => {
        useAppStore.getState().upsertDeployment(deployment);
      }),
      register<string>("deployment-deleted", (deploymentId) => {
        useAppStore.getState().removeDeployment(deploymentId);
      }),
      register<Model[]>("models-changed", (models) => {
        useAppStore.getState().setModels(models);
      }),
      register<ScanProgress>("model-scan-progress", (progress) => {
        useAppStore.getState().setScanProgress(progress.phase === "done" ? null : progress);
      }),
      register<ImportProgress>("model-import-progress", (progress) => {
        useAppStore.getState().setImportProgress(progress);
      }),
      register<SystemInfo>("hardware-info-updated", (hardware) => {
        useAppStore.setState({ hardware });
      }),
      register<RuntimeInfo>("runtime-info-updated", (runtime) => {
        useAppStore.setState({ runtime });
      }),
      register<AppSettings>("settings-changed", (settings) => {
        useAppStore.getState().setSettings(settings);
      }),
      register<string>("app-ready", () => {
        const store = useAppStore.getState();
        if (store.models.length === 0) {
          void store.refreshModels().catch(() => undefined);
        }
      }),
    ]).catch(() => undefined);

    return () => {
      disposed = true;
      unlisteners.forEach((unlisten) => unlisten());
    };
  }, []);
}
