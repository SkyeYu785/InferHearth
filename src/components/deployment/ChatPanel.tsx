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
import type { DeploymentView } from "@/types";
import { useAppStore } from "@/app/store/useAppStore";
import { useChatSession, useChatStore } from "@/app/store/useChatStore";
import { toast } from "@/app/store/useToastStore";
import { useI18n } from "@/i18n/useI18n";
import { stopChat } from "@/services/chat";
import { startDeployment } from "@/services/deployments";
import { normalizeError } from "@/utils/errors";
import { Button } from "@/components/common/Button";
import { Textarea } from "@/components/common/Input";
import { ConfirmDialog } from "@/components/common/Dialog";
import { Select } from "@/components/common/Select";
import { formatPercent, formatTokenCount, formatTokenRate } from "@/utils/format";
import { Badge } from "@/components/common/Badge";
import { cn } from "@/utils/cn";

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
      {/* Block-level toggle: an inline toggle would let the collapsed panel's sibling
          (no-reply text, pending hint) flow onto the same line. */}
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => onToggle(id, open)}
        className="group mb-2 flex w-fit items-center gap-1 py-1 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-accent/60 focus-visible:ring-offset-2 focus-visible:ring-offset-background"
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
  const session = useChatSession(deployment.id);
  const sendMessage = useChatStore((state) => state.send);
  const clearSession = useChatStore((state) => state.clear);
  const setDraft = useChatStore((state) => state.setDraft);
  const setReasoningOpen = useChatStore((state) => state.setReasoningOpen);
  const [starting, setStarting] = useState(false);
  const [clearOpen, setClearOpen] = useState(false);
  /** Delayed pending hint for the live reply; fast first tokens never show it. */
  const [pendingHint, setPendingHint] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const startButtonRef = useRef<HTMLButtonElement>(null);
  /** Set when the clear dialog is confirmed, so focus lands on a still-usable control. */
  const focusAfterClearRef = useRef(false);

  const { messages, draft, streaming, stats, activeAssistantId, reasoningOpen } = session;

  const running = deployment.status === "running";
  const contextSize = deployment.serverContextSize ?? deployment.contextSize;
  const outputLimit = resolveOutputLimit(chatMaxTokens, contextSize);
  const outputLimitOptions = useMemo(() => outputLimitChoices(contextSize), [contextSize]);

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

  // The clear dialog restores focus to its trigger, but that button is disabled once the
  // transcript is empty. Land on the composer instead, or on the stopped empty state's
  // Start action when there is no composer.
  useEffect(() => {
    if (clearOpen || !focusAfterClearRef.current) return;
    focusAfterClearRef.current = false;
    if (running) textareaRef.current?.focus();
    else startButtonRef.current?.focus();
  }, [clearOpen, running, messages.length]);

  const canSend = draft.trim().length > 0 && !streaming && running;

  const clear = () => {
    if (streaming) return;
    clearSession(deployment.id);
  };

  const toggleReasoning = (id: string, open: boolean) => {
    setReasoningOpen(deployment.id, id, !open);
  };

  const send = () => {
    if (!canSend) return;
    // The turn lives in the chat store, not this component: switching tabs or leaving
    // the page keeps the reply streaming and drops it back on screen on return.
    void sendMessage(deployment.id, {
      maxTokens: outputLimit,
      enableThinking: deployment.supportsReasoning ? chatReasoning : undefined,
    }).finally(() => {
      // Keep focus where the reader put it; only restore the composer when
      // focus is not inside the transcript (e.g. on a reasoning toggle).
      const focused = document.activeElement;
      const focusInMessages =
        focused instanceof HTMLElement && scrollRef.current?.contains(focused);
      if (!focusInMessages) textareaRef.current?.focus();
    });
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

  const contextLabel = useMemo(
    () => t("chat.context", { size: contextSize.toLocaleString() }),
    [contextSize, t],
  );

  /** Share of the context window the last reply occupied, prompt plus output. */
  const contextUsed = useMemo(() => {
    if (!stats || !contextSize) return null;
    const used = (stats.promptTokens ?? 0) + (stats.completionTokens ?? 0);
    return used > 0 ? Math.min(100, (used / contextSize) * 100) : null;
  }, [stats, contextSize]);

  const usageLabel = useMemo(() => {
    if (!stats || (stats.completionTokens == null && stats.promptTokens == null)) return null;
    const parts = [
      t("chat.usage", {
        completion:
          stats.completionTokens != null ? formatTokenCount(stats.completionTokens) : "—",
        prompt: stats.promptTokens != null ? formatTokenCount(stats.promptTokens) : "—",
      }),
    ];
    if (stats.cacheHitRatio != null) {
      parts.push(t("chat.cacheHit", { percent: formatPercent(stats.cacheHitRatio * 100) }));
    }
    if (stats.totalMs) parts.push(`${(stats.totalMs / 1000).toFixed(2)}s`);
    return parts.join(" · ");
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
                  ? t("chat.replyRate", { rate: formatTokenRate(stats.tokensPerSecond) })
                  : t("common.na")}
              </Badge>
            </>
          ) : null}
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => setClearOpen(true)}
            disabled={streaming || !messages.length}
            title={t("chat.clear")}
            aria-label={t("chat.clear")}
          >
            <Eraser className="size-3.5" />
          </Button>
        </div>
      </div>

      <div ref={scrollRef} className="scrollbar min-h-0 flex-1 overflow-y-auto px-4 py-5">
        {messages.length === 0 ? (
          !running ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
              <div className="flex size-12 items-center justify-center rounded-xl border border-border bg-surface-2 text-subtle">
                <AlertCircle className="size-5" />
              </div>
              <h3 className="text-sm font-semibold text-foreground">{t("chat.emptyTitle")}</h3>
              <p className="max-w-sm text-xs leading-relaxed text-muted-foreground">
                {t("chat.notRunningBody")}
              </p>
              <Button
                ref={startButtonRef}
                variant="secondary"
                onClick={start}
                loading={starting}
              >
                <Play className="size-4" />
                {t("chat.startFirst")}
              </Button>
            </div>
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
              <div className="flex size-12 items-center justify-center rounded-xl border border-accent/20 bg-accent/10 text-accent">
                <Sparkles className="size-5" />
              </div>
              <h3 className="text-sm font-semibold text-foreground">{t("chat.emptyTitle")}</h3>
              <p className="max-w-sm text-xs leading-relaxed text-muted-foreground">
                {t("chat.emptyBody")}
              </p>
            </div>
          )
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
                  ) : message.error ? null : (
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
                  {message.error ? (
                    // The failure belongs to this turn: keep the cause under the reply
                    // instead of repeating it in a separate banner above the composer.
                    <div
                      role="alert"
                      className="mt-2 flex items-start gap-1.5 rounded-md border border-danger/30 bg-danger/10 px-2 py-1.5 text-[11px] leading-relaxed text-danger"
                    >
                      <AlertCircle className="mt-px size-3 shrink-0" aria-hidden="true" />
                      <span className="break-words">{message.error}</span>
                    </div>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {running || messages.length > 0 ? (
        <div className="border-t border-border p-3">
          {running ? (
            <div className="relative rounded-xl border border-border bg-surface-1 focus-within:border-accent/50">
              <Textarea
                ref={textareaRef}
                value={draft}
                onChange={(event) => setDraft(deployment.id, event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    send();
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
                  <Button variant="primary" size="sm" onClick={send} disabled={!canSend}>
                    <Send className="size-3.5" />
                    {t("chat.send")}
                  </Button>
                </div>
              </div>
            </div>
          ) : (
            // The transcript outlives the service: explain the missing composer in plain
            // text and leave the Start action to the page header, not a second button here.
            <div className="flex items-center gap-1.5 px-1 py-1.5 text-xs text-muted-foreground">
              <AlertCircle className="size-3 shrink-0" aria-hidden="true" />
              {t("chat.notRunning")}
            </div>
          )}
          {running || usageLabel ? (
            <div className="mt-2 flex items-center justify-between gap-3 text-[11px] text-subtle">
              {running ? <span className="truncate">{t("chat.sendHint")}</span> : <span />}
              <div className="flex shrink-0 items-center gap-3">
                {usageLabel ? <span className="tabular-nums">{usageLabel}</span> : null}
                {contextUsed != null ? (
                  <span
                    className="flex items-center gap-1.5"
                    aria-label={t("chat.contextUsage", {
                      percent: formatPercent(contextUsed, 0),
                    })}
                    title={t("chat.contextUsage", { percent: formatPercent(contextUsed, 0) })}
                  >
                    <svg viewBox="0 0 20 20" className="size-3.5 -rotate-90" aria-hidden="true">
                      <circle
                        cx="10"
                        cy="10"
                        r="7.5"
                        fill="none"
                        strokeWidth="2.5"
                        className="stroke-surface-3"
                      />
                      <circle
                        cx="10"
                        cy="10"
                        r="7.5"
                        fill="none"
                        strokeWidth="2.5"
                        strokeLinecap="round"
                        className="stroke-accent"
                        strokeDasharray={2 * Math.PI * 7.5}
                        strokeDashoffset={2 * Math.PI * 7.5 * (1 - contextUsed / 100)}
                      />
                    </svg>
                    <span className="font-mono tabular-nums">{formatPercent(contextUsed, 0)}</span>
                  </span>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      <ConfirmDialog
        open={clearOpen}
        onClose={() => setClearOpen(false)}
        onConfirm={() => {
          focusAfterClearRef.current = true;
          clear();
          setClearOpen(false);
        }}
        title={t("chat.clearTitle")}
        description={t("chat.clearBody")}
        confirmLabel={t("confirm.clearChat")}
        cancelLabel={t("common.cancel")}
      />
    </div>
  );
}
