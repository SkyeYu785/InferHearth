import { call } from "./api";
import type {
  AppSettings,
  IgnoredModel,
  Model,
  ModelDetail,
} from "@/types";

export const getModels = () => call<Model[]>("get_models");
export const scanModels = () => call<Model[]>("scan_models");
export const importModel = (path: string) => call<Model>("import_model", { path });
export const getModelDetail = (modelId: string) =>
  call<ModelDetail>("get_model_detail", { modelId });
export const getModelDirectory = () => call<string>("get_model_directory");
export const setModelDirectory = (path: string) =>
  call<AppSettings>("set_model_directory", { path });
export const deleteModelRecord = (modelId: string) =>
  call<void>("delete_model_record", { modelId });
export const deleteModelFile = (modelId: string) =>
  call<void>("delete_model_file", { modelId });
export const getIgnoredModels = () => call<IgnoredModel[]>("get_ignored_models");
export const restoreModel = (path: string) =>
  call<Model[]>("restore_model", { path });
export const openModelDirectory = () => call<void>("open_model_directory");
export const revealModel = (modelId: string) => call<void>("reveal_model", { modelId });
export const openDataDirectory = (kind: string) =>
  call<void>("open_data_directory", { kind });
