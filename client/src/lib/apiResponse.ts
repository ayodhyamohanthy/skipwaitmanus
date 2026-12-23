import { scrubTelemetryUrl } from "@shared/telemetryScrub";
import { captureClientError } from "./sentry";

const reportedErrors = new WeakSet<Error>();

/** An owning request can report once without the query cache reporting the same error again. */
export function markApiErrorReported<T extends Error>(error: T): T {
  reportedErrors.add(error);
  return error;
}

export function isApiErrorReported(error: unknown): error is Error {
  return error instanceof Error && reportedErrors.has(error);
}

export async function readApiJson<T extends Record<string, unknown>>(response: Response, fallbackMessage: string, options: { report?: boolean } = {}): Promise<T> {
  if (options.report !== false && !response.ok && response.status >= 500) {
    const origin = typeof window !== "undefined" ? window.location.origin : "";
    captureClientError(new Error(`API ${response.status}: ${fallbackMessage}`), {
      source: "api-response",
      status: response.status,
      url: scrubTelemetryUrl(response.url, origin),
    });
  }
  try {
    const payload: unknown = await response.json();
    if (payload && typeof payload === "object" && !Array.isArray(payload)) return payload as T;
  } catch {
    // An HTML gateway, sign-in, or static fallback response is not safe to expose as a parser error.
  }
  throw new Error(fallbackMessage);
}
