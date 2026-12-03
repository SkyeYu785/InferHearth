import { Channel } from "@tauri-apps/api/core";
import { invoke } from "@tauri-apps/api/core";
import { normalizeError } from "@/utils/errors";
import type { ChatEvent, ChatRequest } from "@/types";

export async function chatCompletion(
  request: ChatRequest,
  onEvent: (event: ChatEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const channel = new Channel<ChatEvent>();
  channel.onmessage = onEvent;
  try {
    await invoke("chat_completion", { request, onEvent: channel });
  } catch (error) {
    signal?.throwIfAborted();
    throw normalizeError(error);
  }
}

export async function stopChat(deploymentId: string): Promise<boolean> {
  try {
    return await invoke<boolean>("stop_chat", { deploymentId });
  } catch (error) {
    throw normalizeError(error);
  }
}
