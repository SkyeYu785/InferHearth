import { translateErrorCode } from "@/i18n/errors";
import { translateBackendText } from "@/i18n/backendText";

export class InferHearthError extends Error {
  code: string;
  details?: string;

  constructor(message: string, code = "unknown_error", details?: string) {
    super(message);
    this.name = "InferHearthError";
    this.code = code;
    this.details = details;
  }
}

function localize(code: string, message: string): string {
  return translateErrorCode(code) ?? translateBackendText(message);
}

export function normalizeError(error: unknown): InferHearthError {
  if (error instanceof InferHearthError) return error;
  if (typeof error === "string") return new InferHearthError(error);
  if (error && typeof error === "object") {
    const value = error as Record<string, unknown>;
    const code = typeof value.code === "string" ? value.code : "unknown_error";
    const message =
      typeof value.message === "string"
        ? value.message
        : typeof value.error === "string"
          ? value.error
          : JSON.stringify(value);
    return new InferHearthError(
      localize(code, message),
      code,
      typeof value.details === "string" ? value.details : undefined,
    );
  }
  return new InferHearthError(String(error));
}
