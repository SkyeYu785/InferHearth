import { call } from "./api";
import type { AppInfo, AppSettings, LicenseDocument, SettingsPatch } from "@/types";

export const getSettings = () => call<AppSettings>("get_settings");
export const updateSettings = (settings: SettingsPatch) =>
  call<AppSettings>("update_settings", { settings });
export const getAppInfo = () => call<AppInfo>("get_app_info");
export const getLicenseText = (doc: LicenseDocument) =>
  call<string>("get_license_text", { doc });
