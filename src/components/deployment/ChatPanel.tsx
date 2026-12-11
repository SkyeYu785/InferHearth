import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Bot,
  Brain,
  ChevronDown,
  CircleStop,
  Eraser,
  Gauge,
  Play,
  Send,
  Sparkles,
  Timer,
  TriangleAlert,
  User,
} from "lucide-react";
import type { ChatMessage, DeploymentView } from "@/types";
import { useAppStore } from "@/app/store/useAppStore";
import { toast } from "@/app/store/useToastStore";
import { useI18n } from "@/i18n/useI18n";
import { translateBackendText } from "@/i18n/backendText";
import { chatCompletion, stopChat } from "@/services/chat";
import { startDeployment } from "@/services/deployments";
import { normalizeError } from "@/utils/errors";
import { Button } from "@/components/common/Button";
import { Textarea } from "@/components/common/Input";
import { Select } from "@/components/common/Select";
import { formatTokenCount } from "@/utils/format";
import { Badge } from "@/components/common/Badge";
import { cn } from "@/utils/cn";

interface UiMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  reasoning?: string;
  /** Why the reply stopped short, when the server ended it early. */
  truncated?: "output" | "context";
  truncatedLimit?: number;
}

const MAX_TOKEN_CHOICES = [1024, 2048, 4096, 8192];
const MIN_OUTPUT_TOKENS = 256;
/**
 * Grace period before a reply with no body text shows a pending indicator.
 * Fast first tokens must never flash a hint, and a model without reasoning
 * must never claim to be thinking, so the label is tied to reasoning text.
 */
const PENDING_HINT_DELAY_MS = 400;

/**
 * Output caps that still leave room for the prompt inside the context window.
 * Small windows (the deployment form allows 256) fall back to the remaining
 * headroom so the control never offers a cap larger than the window itself.
 */
function outputLimitChoices(contextSize: number): number[] {
  const ceiling = Math.max(MIN_OUTPUT_TOKENS, contextSize - 512);
  const choices = MAX_TOKEN_CHOICES.filter((value) => value <= ceiling);
  return choices.length ? choices : [ceiling];
}

function resolveOutputLimit(preferred: number, contextSize: number): number {
  const choices = outputLimitChoices(contextSize);
  if (choices.includes(preferred)) return preferred;
  const lower = [...choices].reverse().find((value) => value <= preferred);
  return lower ?? choices[0];
}

interface ChatStats {
  firstTokenMs?: number;
  tokensPerSecond?: number;
  completionTokens?: number;
  promptTokens?: number;
  totalMs?: number;
}

/**
 * Chain-of-thought disclosure. It stays open while the model is thinking and
 * collapses once body text starts (or the stream ends without any), because a
 * full reasoning transcript above the answer buries the reply. The header row
 * toggles it for later reading.
 */
function ReasoningPanel({
  id,
  text,
  override,
  defaultOpen,
  onToggle,
}: {
  id: string;
  text: string;
  override: boolean | undefined;
  defaultOpen: boolean;
  onToggle: (id: string, open: boolean) => void;
}) {
  const { t } = useI18n();
  const open = override ?? defaultOpen;
  const panelId = `chat-reasoning-${id}`;

  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => onToggle(id, open)}
        className="group mb-2 inline-flex items-center gap-1 py-1 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-accent/60 focus-visible:ring-offset-2 focus-visible:ring-offset-background"
      >
        <span className="text-[11px] font-semibold uppercase tracking-wide text-subtle transition-colors group-hover:text-muted-foreground">
          {t("chat.reasoning")}
        </span>
        <ChevronDown
          aria-hidden="true"
          className={cn(
            "size-3.5 shrink-0 text-subtle transition-transform duration-150 group-hover:text-muted-foreground",
            open && "rotate-180",
          )}
        />
      </button>
      <div id={panelId} hidden={!open} className="mb-2 rounded-md bg-surface-2/60 px-3 py-2.5">
        <p className="whitespace-pre-wrap break-words text-xs leading-relaxed text-muted-foreground">
          {text}
        </p>
      </div>
    </>
  );
}

export function ChatPanel({ deployment }: { deployment: DeploymentView }) {
  const { t } = useI18n();
  const upsertDeployment = useAppStore((state) => state.upsertDeployment);
  const chatMaxTokens = useAppStore((state) => state.chatMaxTokens);
  const setChatMaxTokens = useAppStore((state) => state.setChatMaxTokens);
  const chatReasoning = useAppStore((state) => state.chatReasoning);
  const setChatReasoning = useAppStore((state) => state.setChatReasoning);
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stats, setStats] = useState<ChatStats | null>(null);
  const [starting, setStarting] = useState(false);
  /** The assistant message being generated; null when no turn is live. */
  const [activeAssistantId, setActiveAssistantId] = useState<string | null>(null);
  /** Explicit reasoning-panel toggles per message; absent means follow the stream. */
  const [reasoningOpen, setReasoningOpen] = useState<Record<string, boolean>>({});
  /** Delayed pending hint for the live reply; fast first tokens never show it. */
  const [pendingHint, setPendingHint] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const streamingRef = useRef(false);
  const deploymentIdRef = useRef(deployment.id);

  const running = deployment.status === "running";
  const contextSize = deployment.serverContextSize ?? deployment.contextSize;
  const outputLimit = resolveOutputLimit(chatMaxTokens, contextSize);
  const outputLimitOptions = useMemo(() => outputLimitChoices(contextSize), [contextSize]);

  useEffect(() => {
    if (deploymentIdRef.current !== deployment.id) {
      deploymentIdRef.current = deployment.id;
      setMessages([]);
      setStats(null);
      setError(null);
      setReasoningOpen({});
      setActiveAssistantId(null);
      setStreaming(false);
      streamingRef.current = false;
    }
  }, [deployment.id]);

  useEffect(() => {
    const element = scrollRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [messages, streaming]);

  // Hold the pending hint back so a quick first token never flashes it, and
  // clear it the moment the turn is no longer live.
  useEffect(() => {
    if (!activeAssistantId) {
      setPendingHint(false);
      return;
    }
    setPendingHint(false);
    const timer = window.setTimeout(() => setPendingHint(true), PENDING_HINT_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [activeAssistantId]);

  useEffect(() => {
    return () => {
      if (streamingRef.current) {
        void stopChat(deploymentIdRef.current).catch(() => undefined);
      }
    };
  }, []);

  const canSend = input.trim().length > 0 && !streaming && running;

  const setStream = (value: boolean) => {
    streamingRef.current = value;
    setStreaming(value);
  };

  const clear = () => {
    if (streaming) return;
    setMessages([]);
    setStats(null);
    setError(null);
    setReasoningOpen({});
    setActiveAssistantId(null);
  };

  const toggleReasoning = (id: string, open: boolean) => {
    setReasoningOpen((current) => ({ ...current, [id]: !open }));
  };

  const send = async () => {
    if (!canSend) return;
    const requestMaxTokens = outputLimit;
    const content = input.trim();
    const userMessage: UiMessage = {
      id: crypto.randomUUID(),
      role: "user",
      content,
    };
    const assistantId = crypto.randomUUID();
    const assistantMessage: UiMessage = {
      id: assistantId,
      role: "assistant",
      content: "",
    };
    const history: ChatMessage[] = [...messages, userMessage].map((message) => ({
      role: message.role,
      content: message.content,
    }));
    setMessages((current) => [...current, userMessage, assistantMessage]);
    setInput("");
    setError(null);
    setStats(null);
    setActiveAssistantId(assistantId);
    setStream(true);

    try {
      await chatCompletion(
        {
          deploymentId: deployment.id,
          messages: history,
          temperature: 0.7,
          maxTokens: requestMaxTokens,
          topP: 0.95,
          enableThinking: deployment.supportsReasoning ? chatReasoning : undefined,
        },
        (event) => {
          if (event.type === "delta") {
            setMessages((current) =>
              current.map((message) =>
                message.id === assistantId
                  ? {
                      ...message,
                      content: message.content + event.content,
                      reasoning: event.reasoning
                        ? `${message.reasoning ?? ""}${event.reasoning}`
                        : message.reasoning,
                    }
                  : message,
              ),
            );
          } else if (event.type === "done") {
            setStats({
              firstTokenMs: event.firstTokenMs ?? undefined,
              tokensPerSecond: event.tokensPerSecond ?? undefined,
              completionTokens: event.completionTokens ?? undefined,
              promptTokens: event.promptTokens ?? undefined,
              totalMs: event.totalMs,
            });
            if (event.finishReason === "length") {
              const hitOutputLimit =
                event.completionTokens == null || event.completionTokens >= requestMaxTokens;
              setMessages((current) =>
                current.map((message) =>
                  message.id === assistantId
                    ? {
                        ...message,
                        truncated: hitOutputLimit ? "output" : "context",
                        truncatedLimit: hitOutputLimit ? requestMaxTokens : undefined,
                      }
                    : message,
                ),
              );
            }
            setStream(false);
            setActiveAssistantId(null);
          } else if (event.type === "stopped") {
            setStream(false);
            setActiveAssistantId(null);
          } else if (event.type === "error") {
            setError(translateBackendText(event.message));
            setStream(false);
            setActiveAssistantId(null);
          }
        },
      );
      setStream(false);
    } catch (err) {
      setError(normalizeError(err).message);
      setStream(false);
    } finally {
      setStream(false);
      setActiveAssistantId(null);
      // Keep focus where the reader put it; only restore the composer when
      // focus is not inside the transcript (e.g. on a reasoning toggle).
      const focused = document.activeElement;
      const focusInMessages =
        focused instanceof HTMLElement && scrollRef.current?.contains(focused);
      if (!focusInMessages) textareaRef.current?.focus();
    }
  };

  const stop = async () => {
    try {
      await stopChat(deployment.id);
    } catch (err) {
      toast.error(t("errors.actionFailed"), normalizeError(err).message);
    }
  };

  const start = async () => {
    setStarting(true);
    try {
      const updated = await startDeployment(deployment.id);
      upsertDeployment(updated);
      toast.success(t("deployments.startSuccess"), deployment.name);
    } catch (err) {
      toast.error(t("errors.startFailed"), normalizeError(err).message);
    } finally {
      setStarting(false);
    }
  };

  const contextLabel = useMemo(() => {
    const size = deployment.serverContextSize ?? deployment.contextSize;
    return t("chat.context", { size: size.toLocaleString() });
  }, [deployment.serverContextSize, deployment.contextSize, t]);

  const usageLabel = useMemo(() => {
    if (!stats || (stats.completionTokens == null && stats.promptTokens == null)) return null;
    const usage = t("chat.usage", {
      completion:
        stats.completionTokens != null ? formatTokenCount(stats.completionTokens) : "—",
      prompt: stats.promptTokens != null ? formatTokenCount(stats.promptTokens) : "—",
    });
    return stats.totalMs ? `${usage} · ${(stats.totalMs / 1000).toFixed(2)}s` : usage;
  }, [stats, t]);

  return (
    <div className="flex h-[640px] flex-col overflow-hidden rounded-xl border border-border bg-background-elevated/60">
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
        <div className="flex size-8 items-center justify-center rounded-lg border border-border bg-surface-2 text-accent">
          <Bot className="size-4" />
        </div>
        <div className="min-w-0">
          <p className="truncate text-xs font-semibold text-foreground">
            {deployment.modelName ?? deployment.name}
          </p>
          <p className="text-[11px] text-subtle">
            {deployment.modelAlias ?? deployment.name} · {contextLabel}
          </p>
        </div>
        <div className="ml-auto flex items-center gap-2">
          {stats ? (
            <>
              <Badge variant="default">
                <Timer className="size-3" />
                {t("chat.firstToken")}{" "}
                {stats.firstTokenMs != null ? `${stats.firstTokenMs} ms` : t("common.na")}
              </Badge>
              <Badge variant={stats.tokensPerSecond ? "accent" : "default"}>
                <Gauge className="size-3" />
                {stats.tokensPerSecond != null
                  ? `${stats.tokensPerSecond.toFixed(1)} tok/s`
                  : t("common.na")}
              </Badge>
            </>
          ) : null}
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={clear}
            disabled={streaming || !messages.length}
            title={t("chat.clear")}
            aria-label={t("chat.clear")}
          >
            <Eraser className="size-3.5" />
          </Button>
        </div>
      </div>

      <div ref={scrollRef} className="scrollbar min-h-0 flex-1 overflow-y-auto px-4 py-5">
        {!running ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
            <div className="flex size-12 items-center justify-center rounded-xl border border-border bg-surface-2 text-subtle">
              <AlertCircle className="size-5" />
            </div>
            <p className="text-sm text-muted-foreground">{t("chat.notRunning")}</p>
            <Button variant="secondary" onClick={start} loading={starting}>
              <Play className="size-4" />
              {t("chat.startFirst")}
            </Button>
          </div>
        ) : messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
            <div className="flex size-12 items-center justify-center rounded-xl border border-accent/20 bg-accent/10 text-accent">
              <Sparkles className="size-5" />
            </div>
            <h3 className="text-sm font-semibold text-foreground">{t("chat.emptyTitle")}</h3>
            <p className="max-w-sm text-xs leading-relaxed text-muted-foreground">
              {t("chat.emptyBody")}
            </p>
          </div>
        ) : (
          <div className="mx-auto flex max-w-3xl flex-col gap-4">
            {messages.map((message) => (
              <div
                key={message.id}
                className={cn(
                  "flex gap-3",
                  message.role === "user" ? "flex-row-reverse" : "flex-row",
                )}
              >
                <div
                  className={cn(
                    "mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg border",
                    message.role === "user"
                      ? "border-accent/25 bg-accent/10 text-accent"
                      : "border-border bg-surface-2 text-muted-foreground",
                  )}
                >
                  {message.role === "user" ? (
                    <User className="size-3.5" />
                  ) : (
                    <Bot className="size-3.5" />
                  )}
                </div>
                <div
                  className={cn(
                    "min-w-0 text-sm leading-relaxed text-foreground",
                    message.role === "user"
                      ? "max-w-[85%] rounded-xl border border-accent/20 bg-accent/10 px-3.5 py-2.5"
                      : // The reply column is a fixed full-width track: expanding the
                        // reasoning panel must never resize the answer or re-wrap it.
                        "flex-1 py-1",
                  )}
                >
                  {message.role === "assistant" && message.reasoning ? (
                    <ReasoningPanel
                      id={message.id}
                      text={message.reasoning}
                      override={reasoningOpen[message.id]}
                      defaultOpen={message.id === activeAssistantId && !message.content}
                      onToggle={toggleReasoning}
                    />
                  ) : null}
                  {message.content ? (
                    <p className="whitespace-pre-wrap break-words">{message.content}</p>
                  ) : message.id === activeAssistantId ? (
                    pendingHint ? (
                      <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                        <span className="size-1.5 animate-pulse rounded-full bg-accent" />
                        {message.reasoning ? t("chat.thinking") : null}
                      </span>
                    ) : null
                  ) : (
                    <span className="text-xs text-subtle">{t("chat.noReply")}</span>
                  )}
                  {message.truncated ? (
                    <div className="mt-2 flex items-start gap-1.5 rounded-md border border-warning/30 bg-warning/10 px-2 py-1.5 text-[11px] leading-relaxed text-warning">
                      <TriangleAlert className="mt-px size-3 shrink-0" aria-hidden="true" />
                      <span>
                        {message.truncated === "context"
                          ? t("chat.truncatedContext")
                          : t("chat.truncatedOutput", {
                              tokens: formatTokenCount(message.truncatedLimit),
                            })}
                      </span>
                    </div>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {error ? (
        <div className="mx-4 mb-2 flex items-start gap-2 rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger">
          <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
          <span className="break-words">{error}</span>
        </div>
      ) : null}

      <div className="border-t border-border p-3">
        <div className="relative rounded-xl border border-border bg-surface-1 focus-within:border-accent/50">
          <Textarea
            ref={textareaRef}
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                void send();
              }
            }}
            rows={3}
            disabled={!running}
            aria-label={t("chat.send")}
            placeholder={t("chat.placeholder", {
              model: deployment.modelName ?? deployment.name,
            })}
            className="min-h-20 resize-none border-0 bg-transparent px-3.5 py-3 text-sm shadow-none focus:ring-0"
          />
          <div className="flex items-center justify-between gap-2 px-3 pb-2.5">
            <div className="flex min-w-0 items-center gap-2">
              <span className="shrink-0 text-[11px] text-muted-foreground">
                {t("chat.outputLimit")}
              </span>
              <Select
                value={String(outputLimit)}
                onChange={(event) => setChatMaxTokens(Number(event.target.value))}
                disabled={!running || streaming}
                name="maxTokens"
                aria-label={t("chat.outputLimit")}
                title={t("chat.outputLimitHint", { context: contextSize.toLocaleString() })}
                className="h-8 w-[104px] text-xs"
              >
                {outputLimitOptions.map((value) => (
                  <option key={value} value={value}>
                    {formatTokenCount(value)}
                  </option>
                ))}
              </Select>
              {deployment.supportsReasoning ? (
                <>
                  <span aria-hidden="true" className="h-4 w-px bg-border" />
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-pressed={chatReasoning}
                    aria-label={t("chat.reasoningToggle")}
                    title={
                      chatReasoning ? t("chat.reasoningDisable") : t("chat.reasoningEnable")
                    }
                    onClick={() => setChatReasoning(!chatReasoning)}
                    disabled={!running || streaming}
                    className={cn(
                      chatReasoning &&
                        "border border-accent/30 bg-accent/10 text-accent hover:border-accent/45 hover:bg-accent/15 hover:text-accent",
                    )}
                  >
                    <Brain className="size-4" aria-hidden="true" />
                  </Button>
                </>
              ) : null}
            </div>
            <div className="flex items-center gap-2">
              {streaming ? (
                <Button variant="danger" size="sm" onClick={stop}>
                  <CircleStop className="size-3.5" />
                  {t("chat.stop")}
                </Button>
              ) : null}
              <Button variant="primary" size="sm" onClick={() => void send()} disabled={!canSend}>
                <Send className="size-3.5" />
                {t("chat.send")}
              </Button>
            </div>
          </div>
        </div>
        <div className="mt-2 flex items-center justify-between gap-3 text-[11px] text-subtle">
          <span className="truncate">{t("chat.sendHint")}</span>
          {usageLabel ? (
            <span className="shrink-0 tabular-nums">{usageLabel}</span>
          ) : null}
        </div>
      </div>
    </div>
  );
}
