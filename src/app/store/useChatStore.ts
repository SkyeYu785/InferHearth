import { create } from "zustand";
import type { ChatMessage } from "@/types";
import { chatCompletion } from "@/services/chat";
import { translateBackendText } from "@/i18n/backendText";
import { normalizeError } from "@/utils/errors";

export interface ChatUiMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  reasoning?: string;
  /** Why the reply stopped short, when the server ended it early. */
  truncated?: "output" | "context";
  truncatedLimit?: number;
  /** Why this turn failed; shown under the reply instead of a separate banner. */
  error?: string;
}

export interface ChatStats {
  firstTokenMs?: number;
  tokensPerSecond?: number;
  completionTokens?: number;
  promptTokens?: number;
  /** Share of this reply's prompt tokens served from the KV cache, 0–1. */
  cacheHitRatio?: number;
  totalMs?: number;
}

/**
 * Transcript and composer state for one deployment. It is keyed by deployment id and
 * held in memory for the lifetime of the app process, so switching tabs or leaving the
 * page never discards a test conversation. Nothing is persisted.
 */
export interface ChatSession {
  messages: ChatUiMessage[];
  /** Unsent composer text, kept beside the transcript so a tab switch never loses it. */
  draft: string;
  stats: ChatStats | null;
  streaming: boolean;
  /** The assistant message being generated; null when no turn is live. */
  activeAssistantId: string | null;
  /** Explicit reasoning-panel toggles per message; absent means follow the stream. */
  reasoningOpen: Record<string, boolean>;
}

export interface ChatSendOptions {
  maxTokens: number;
  enableThinking?: boolean;
}

const EMPTY_SESSION: ChatSession = {
  messages: [],
  draft: "",
  stats: null,
  streaming: false,
  activeAssistantId: null,
  reasoningOpen: {},
};

interface ChatStore {
  sessions: Record<string, ChatSession>;
  send: (deploymentId: string, options: ChatSendOptions) => Promise<void>;
  clear: (deploymentId: string) => void;
  setDraft: (deploymentId: string, draft: string) => void;
  setReasoningOpen: (deploymentId: string, messageId: string, open: boolean) => void;
  removeSession: (deploymentId: string) => void;
}

export const useChatStore = create<ChatStore>((set, get) => {
  // Guarded write: a session can disappear mid-stream when its deployment is deleted,
  // and a late event must never resurrect it.
  const patch = (
    deploymentId: string,
    updater: (session: ChatSession) => Partial<ChatSession>,
  ) =>
    set((state) => {
      const session = state.sessions[deploymentId];
      if (!session) return state;
      return {
        sessions: {
          ...state.sessions,
          [deploymentId]: { ...session, ...updater(session) },
        },
      };
    });

  const patchMessage = (
    deploymentId: string,
    messageId: string,
    updater: (message: ChatUiMessage) => ChatUiMessage,
  ) =>
    patch(deploymentId, (session) => ({
      messages: session.messages.map((message) =>
        message.id === messageId ? updater(message) : message,
      ),
    }));

  return {
    sessions: {},

    send: async (deploymentId, options) => {
      const session = get().sessions[deploymentId] ?? EMPTY_SESSION;
      const content = session.draft.trim();
      if (!content || session.streaming) return;

      const userMessage: ChatUiMessage = {
        id: crypto.randomUUID(),
        role: "user",
        content,
      };
      const assistantId = crypto.randomUUID();
      const assistantMessage: ChatUiMessage = {
        id: assistantId,
        role: "assistant",
        content: "",
      };
      const history: ChatMessage[] = [...session.messages, userMessage].map((message) => ({
        role: message.role,
        content: message.content,
      }));

      set((state) => ({
        sessions: {
          ...state.sessions,
          [deploymentId]: {
            ...(state.sessions[deploymentId] ?? EMPTY_SESSION),
            messages: [...session.messages, userMessage, assistantMessage],
            draft: "",
            error: null,
            stats: null,
            streaming: true,
            activeAssistantId: assistantId,
          },
        },
      }));

      try {
        await chatCompletion(
          {
            deploymentId,
            messages: history,
            temperature: 0.7,
            maxTokens: options.maxTokens,
            topP: 0.95,
            enableThinking: options.enableThinking,
          },
          (event) => {
            if (event.type === "delta") {
              patchMessage(deploymentId, assistantId, (message) => ({
                ...message,
                content: message.content + event.content,
                reasoning: event.reasoning
                  ? `${message.reasoning ?? ""}${event.reasoning}`
                  : message.reasoning,
              }));
            } else if (event.type === "done") {
              patch(deploymentId, () => ({
                stats: {
                  firstTokenMs: event.firstTokenMs ?? undefined,
                  tokensPerSecond: event.tokensPerSecond ?? undefined,
                  completionTokens: event.completionTokens ?? undefined,
                  promptTokens: event.promptTokens ?? undefined,
                  cacheHitRatio: event.cacheHitRatio ?? undefined,
                  totalMs: event.totalMs,
                },
                streaming: false,
                activeAssistantId: null,
              }));
              if (event.finishReason === "length") {
                const hitOutputLimit =
                  event.completionTokens == null || event.completionTokens >= options.maxTokens;
                patchMessage(deploymentId, assistantId, (message) => ({
                  ...message,
                  truncated: hitOutputLimit ? "output" : "context",
                  truncatedLimit: hitOutputLimit ? options.maxTokens : undefined,
                }));
              }
            } else if (event.type === "stopped") {
              patch(deploymentId, () => ({ streaming: false, activeAssistantId: null }));
            } else if (event.type === "error") {
              patchMessage(deploymentId, assistantId, (message) => ({
                ...message,
                error: translateBackendText(event.message),
              }));
              patch(deploymentId, () => ({ streaming: false, activeAssistantId: null }));
            }
          },
        );
      } catch (error) {
        patchMessage(deploymentId, assistantId, (message) => ({
          ...message,
          error: normalizeError(error).message,
        }));
        patch(deploymentId, () => ({ streaming: false, activeAssistantId: null }));
      } finally {
        patch(deploymentId, () => ({ streaming: false, activeAssistantId: null }));
      }
    },

    clear: (deploymentId) =>
      patch(deploymentId, (session) =>
        session.streaming
          ? {}
          : { messages: [], stats: null, reasoningOpen: {}, activeAssistantId: null },
      ),

    setDraft: (deploymentId, draft) =>
      set((state) => ({
        sessions: {
          ...state.sessions,
          [deploymentId]: { ...(state.sessions[deploymentId] ?? EMPTY_SESSION), draft },
        },
      })),

    setReasoningOpen: (deploymentId, messageId, open) =>
      patch(deploymentId, (session) => ({
        reasoningOpen: { ...session.reasoningOpen, [messageId]: open },
      })),

    removeSession: (deploymentId) =>
      set((state) => {
        if (!(deploymentId in state.sessions)) return state;
        const sessions = { ...state.sessions };
        delete sessions[deploymentId];
        return { sessions };
      }),
  };
});

/** The retained conversation for one deployment; empty until the first message. */
export function useChatSession(deploymentId: string): ChatSession {
  return useChatStore((state) => state.sessions[deploymentId] ?? EMPTY_SESSION);
}
