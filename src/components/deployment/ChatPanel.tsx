import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Bot,
  CircleStop,
  Eraser,
  Gauge,
  Play,
  Send,
  Sparkles,
  Timer,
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
import { Badge } from "@/components/common/Badge";
import { cn } from "@/utils/cn";

interface UiMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  reasoning?: string;
}

interface ChatStats {
  firstTokenMs?: number;
  tokensPerSecond?: number;
  completionTokens?: number;
  promptTokens?: number;
  totalMs?: number;
}

export function ChatPanel({ deployment }: { deployment: DeploymentView }) {
  const { t } = useI18n();
  const upsertDeployment = useAppStore((state) => state.upsertDeployment);
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stats, setStats] = useState<ChatStats | null>(null);
  const [starting, setStarting] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const streamingRef = useRef(false);
  const deploymentIdRef = useRef(deployment.id);

  const running = deployment.status === "running";

  useEffect(() => {
    if (deploymentIdRef.current !== deployment.id) {
      deploymentIdRef.current = deployment.id;
      setMessages([]);
      setStats(null);
      setError(null);
      setStreaming(false);
      streamingRef.current = false;
    }
  }, [deployment.id]);

  useEffect(() => {
    const element = scrollRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [messages, streaming]);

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
  };

  const send = async () => {
    if (!canSend) return;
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
    setStream(true);

    try {
      await chatCompletion(
        {
          deploymentId: deployment.id,
          messages: history,
          temperature: 0.7,
          maxTokens: 1024,
          topP: 0.95,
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
            setStream(false);
          } else if (event.type === "stopped") {
            setStream(false);
          } else if (event.type === "error") {
            setError(translateBackendText(event.message));
            setStream(false);
          }
        },
      );
      setStream(false);
    } catch (err) {
      setError(normalizeError(err).message);
      setStream(false);
    } finally {
      setStream(false);
      textareaRef.current?.focus();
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
                    "min-w-0 max-w-[85%] rounded-xl px-3.5 py-2.5 text-sm leading-relaxed",
                    message.role === "user"
                      ? "border border-accent/20 bg-accent/10 text-foreground"
                      : "border border-border bg-surface-1 text-foreground",
                  )}
                >
                  {message.role === "assistant" && message.reasoning ? (
                    <div className="mb-2 rounded-md border border-border bg-surface-2/60 px-2.5 py-1.5">
                      <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-subtle">
                        {t("chat.reasoning")}
                      </p>
                      <p className="whitespace-pre-wrap text-xs leading-relaxed text-muted-foreground">
                        {message.reasoning}
                      </p>
                    </div>
                  ) : null}
                  <p className="whitespace-pre-wrap break-words">
                    {message.content || (
                      <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                        <span className="size-1.5 animate-pulse rounded-full bg-accent" />
                        {t("chat.thinking")}
                      </span>
                    )}
                  </p>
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
            <span className="text-[11px] text-subtle">{t("chat.sendHint")}</span>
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
        {stats?.completionTokens || stats?.promptTokens ? (
          <p className="mt-2 text-right text-[11px] text-subtle">
            {t("chat.usage", {
              completion: stats.completionTokens ?? "—",
              prompt: stats.promptTokens ?? "—",
            })}
            {stats.totalMs ? ` · ${(stats.totalMs / 1000).toFixed(2)}s` : ""}
          </p>
        ) : null}
      </div>
    </div>
  );
}
