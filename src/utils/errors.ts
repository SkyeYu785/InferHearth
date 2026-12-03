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

export function normalizeError(error: unknown): InferHearthError {
  if (error instanceof InferHearthError) return error;
  if (typeof error === "string") return new InferHearthError(error);
  if (error && typeof error === "object") {
    const value = error as Record<string, unknown>;
    const message =
      typeof value.message === "string"
        ? value.message
        : typeof value.error === "string"
          ? value.error
          : JSON.stringify(value);
    return new InferHearthError(
      message,
      typeof value.code === "string" ? value.code : "unknown_error",
      typeof value.details === "string" ? value.details : undefined,
    );
  }
  return new InferHearthError(String(error));
}
