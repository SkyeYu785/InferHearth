import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDownToLine, Eraser, RefreshCw, Terminal } from "lucide-react";
import { useAppStore } from "@/app/store/useAppStore";
import { toast } from "@/app/store/useToastStore";
import { useI18n } from "@/i18n/useI18n";
import { clearDeploymentLogs, getDeploymentLogs } from "@/services/deployments";
import { normalizeError } from "@/utils/errors";
import { Button } from "@/components/common/Button";
import { Input } from "@/components/common/Input";
import { Switch } from "@/components/common/Switch";
import { Select } from "@/components/common/Select";
import { formatTime } from "@/utils/format";
import { cn } from "@/utils/cn";
import type { DeploymentLog } from "@/types";

const EMPTY_LOGS: DeploymentLog[] = [];

export function LogViewer({ deploymentId }: { deploymentId: string }) {
  const { t } = useI18n();
  const logs = useAppStore((state) => state.logs[deploymentId] ?? EMPTY_LOGS);
  const setLogs = useAppStore((state) => state.setLogs);
  const clearLogsLocal = useAppStore((state) => state.clearLogsLocal);
  const [loading, setLoading] = useState(false);
  const [autoScroll, setAutoScroll] = useState(true);
  const [stream, setStream] = useState<"all" | "stdout" | "stderr">("all");
  const [query, setQuery] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);

  const load = async () => {
    setLoading(true);
    try {
      const items = await getDeploymentLogs(deploymentId, 1000);
      setLogs(deploymentId, items);
    } catch (error) {
      toast.error(t("errors.loadFailed"), normalizeError(error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deploymentId]);

  useEffect(() => {
    if (!autoScroll) return;
    const element = scrollRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [logs.length, autoScroll]);

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    return logs.filter((log) => {
      if (stream !== "all" && log.stream !== stream) return false;
      if (!term) return true;
      return log.line.toLowerCase().includes(term);
    });
  }, [logs, stream, query]);

  const clear = async () => {
    try {
      await clearDeploymentLogs(deploymentId);
      clearLogsLocal(deploymentId);
      toast.success(t("toast.logsCleared"));
    } catch (error) {
      toast.error(t("errors.actionFailed"), normalizeError(error).message);
    }
  };

  return (
    <div className="flex h-[600px] flex-col overflow-hidden rounded-xl border border-border bg-background-elevated/70">
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2.5">
        <div className="flex items-center gap-2 pr-2 text-xs font-medium text-foreground">
          <Terminal className="size-4 text-accent" />
          llama-server
          <span className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[11px] text-subtle">
            {filtered.length}
          </span>
        </div>
        <Input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t("common.search")}
          aria-label={t("common.search")}
          className="h-8 w-40 text-xs"
        />
        <Select
          aria-label={t("deployments.logs")}
          value={stream}
          onChange={(event) => setStream(event.target.value as typeof stream)}
          className="h-8 w-28 text-xs"
        >
          <option value="all">{t("common.all")}</option>
          <option value="stdout">stdout</option>
          <option value="stderr">stderr</option>
        </Select>
        <div className="ml-auto flex items-center gap-2">
          <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
            <Switch
              checked={autoScroll}
              onCheckedChange={setAutoScroll}
              label={t("deployments.autoScroll")}
            />
            {t("deployments.autoScroll")}
          </div>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => void load()}
            title={t("common.refresh")}
            aria-label={t("common.refresh")}
          >
            <RefreshCw className={cn("size-3.5", loading && "animate-spin")} />
          </Button>
          <Button variant="ghost" size="sm" onClick={clear}>
            <Eraser className="size-3.5" />
            {t("deployments.clearLogs")}
          </Button>
        </div>
      </div>

      <div
        ref={scrollRef}
        className="scrollbar min-h-0 flex-1 overflow-y-auto bg-terminal px-3 py-2 font-mono text-[11px] leading-[1.65]"
      >
        {filtered.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-muted-foreground">
            <ArrowDownToLine className="size-5 opacity-40" />
            <span className="text-xs">{t("deployments.noLogs")}</span>
          </div>
        ) : (
          filtered.map((log, index) => (
            <div key={`${log.timestamp}-${index}`} className="flex gap-2 hover:bg-terminal-foreground/5">
              <span className="w-16 shrink-0 text-right text-terminal-muted">
                {log.timestamp ? formatTime(log.timestamp) : ""}
              </span>
              <span className="w-12 shrink-0 text-[11px] uppercase text-terminal-muted">
                {log.stream}
              </span>
              <span
                className={cn(
                  "min-w-0 flex-1 whitespace-pre-wrap break-words",
                  /error|fatal|panic|exception|failed/i.test(log.line)
                    ? "text-terminal-danger"
                    : "text-terminal-foreground",
                )}
              >
                {log.line}
              </span>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
