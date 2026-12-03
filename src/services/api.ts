import { invoke } from "@tauri-apps/api/core";
import { normalizeError } from "@/utils/errors";

export async function call<T>(
  command: string,
  args?: Record<string, unknown>,
): Promise<T> {
  try {
    return await invoke<T>(command, args);
  } catch (error) {
    throw normalizeError(error);
  }
}
