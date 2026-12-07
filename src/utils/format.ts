import { currentLanguage } from "@/i18n";

export function formatBytes(bytes?: number | null, decimals = 1): string {
  if (bytes === undefined || bytes === null || Number.isNaN(bytes)) return "N/A";
  if (bytes === 0) return "0 B";
  const units = ["B", "KiB", "MiB", "GiB", "TiB"];
  const index = Math.min(
    Math.floor(Math.log(Math.abs(bytes)) / Math.log(1024)),
    units.length - 1,
  );
  const value = bytes / 1024 ** index;
  return `${value.toFixed(index === 0 ? 0 : decimals)} ${units[index]}`;
}

export function formatPercent(value?: number | null, decimals = 1): string {
  if (value === undefined || value === null || Number.isNaN(value)) return "N/A";
  return `${value.toFixed(decimals)}%`;
}

/** Token counts use grouped digits; values from 100k use compact notation. */
export function formatTokenCount(
  value?: number | null,
  options: { compact?: boolean } = {},
): string {
  if (value === undefined || value === null || Number.isNaN(value)) return "N/A";
  const count = Math.max(0, Math.round(value));
  if (options.compact && count >= 100_000) {
    // Follow the UI language, not the OS locale: an English screen should not
    // suddenly show 万/亿 units just because Windows is set to Chinese.
    return new Intl.NumberFormat(currentLanguage() === "zh" ? "zh-CN" : "en-US", {
      notation: "compact",
      maximumFractionDigits: 1,
    }).format(count);
  }
  return count.toLocaleString();
}

/** Generation throughput, for example `42.5 tok/s`. */
export function formatTokenRate(value?: number | null): string {
  if (value === undefined || value === null || Number.isNaN(value)) return "N/A";
  return `${value.toFixed(1)} tok/s`;
}

export function formatDuration(seconds?: number | null): string {
  if (seconds === undefined || seconds === null) return "N/A";
  const total = Math.max(0, Math.floor(seconds));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${secs}s`;
  return `${secs}s`;
}

export function formatDateTime(value?: string | null): string {
  if (!value) return "N/A";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString();
}

export function formatTime(value?: string | null): string {
  if (!value) return "--:--:--";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export function formatParameterSize(size?: string | null): string {
  return size?.trim() || "N/A";
}

export function percentOf(value?: number | null, total?: number | null): number {
  if (!value || !total || total <= 0) return 0;
  return Math.min(100, Math.max(0, (value / total) * 100));
}

export function truncateMiddle(value: string, max = 64): string {
  if (value.length <= max) return value;
  const side = Math.floor((max - 1) / 2);
  return `${value.slice(0, side)}…${value.slice(-side)}`;
}

export function copyText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text);
  return Promise.reject(new Error("Clipboard is unavailable"));
}
