import { call } from "./api";
import type {
  AppInfo,
  AppPathsInfo,
  AppSettings,
  SettingsPatch,
} from "@/types";

export const getSettings = () => call<AppSettings>("get_settings");
export const updateSettings = (settings: SettingsPatch) =>
  call<AppSettings>("update_settings", { settings });
export const getAppPaths = () => call<AppPathsInfo>("get_app_paths");
export const getAppInfo = () => call<AppInfo>("get_app_info");
