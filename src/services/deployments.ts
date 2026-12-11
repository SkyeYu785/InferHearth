import { call } from "./api";
import type {
  DeploymentApiInfo,
  DeploymentInput,
  DeploymentLog,
  DeploymentMetrics,
  DeploymentView,
  TokenUsage,
} from "@/types";

export const getDeployments = () => call<DeploymentView[]>("get_deployments");
export const getAvailablePort = (host: string, preferred: number) =>
  call<number>("get_available_port", { host, preferred });
export const getDeployment = (deploymentId: string) =>
  call<DeploymentView>("get_deployment", { deploymentId });
export const getDeploymentStatus = (deploymentId: string) =>
  call<DeploymentView>("get_deployment_status", { deploymentId });
export const createDeployment = (input: DeploymentInput) =>
  call<DeploymentView>("create_deployment", { input });
export const updateDeployment = (deploymentId: string, input: DeploymentInput) =>
  call<DeploymentView>("update_deployment", { deploymentId, input });
export const deleteDeployment = (deploymentId: string) =>
  call<void>("delete_deployment", { deploymentId });
export const startDeployment = (deploymentId: string) =>
  call<DeploymentView>("start_deployment", { deploymentId });
export const stopDeployment = (deploymentId: string) =>
  call<DeploymentView>("stop_deployment", { deploymentId });
export const restartDeployment = (deploymentId: string) =>
  call<DeploymentView>("restart_deployment", { deploymentId });
export const getDeploymentLogs = (deploymentId: string, limit = 500) =>
  call<DeploymentLog[]>("get_deployment_logs", { deploymentId, limit });
export const clearDeploymentLogs = (deploymentId: string) =>
  call<void>("clear_deployment_logs", { deploymentId });
export const getDeploymentApiInfo = (deploymentId: string) =>
  call<DeploymentApiInfo>("get_deployment_api_info", { deploymentId });
export const getDeploymentApiKey = (deploymentId: string) =>
  call<string>("get_deployment_api_key", { deploymentId });
export const getDeploymentMetrics = (deploymentId: string) =>
  call<DeploymentMetrics | null>("get_deployment_metrics", { deploymentId });
export const getDeploymentTokenUsage = (deploymentId: string) =>
  call<TokenUsage | null>("get_deployment_token_usage", { deploymentId });
