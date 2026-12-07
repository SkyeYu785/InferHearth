import { call } from "./api";
import type { AppInfo, AppSettings, SettingsPatch } from "@/types";

export const getSettings = () => call<AppSettings>("get_settings");
export const updateSettings = (settings: SettingsPatch) =>
  call<AppSettings>("update_settings", { settings });
export const getAppInfo = () => call<AppInfo>("get_app_info");
