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

/**
 * The message a user should see for a failed response.
 *
 * The server already answers some failures with a sentence meant for people - the company SEO
 * directory's 503 says "Company pages are unavailable right now. Try again in a minute." and sends
 * Retry-After with it. Throwing the caller's generic string instead discards that and tells the user
 * less than the server did. This returns the server's own sentence when it is safe to show and the
 * caller's fallback when it is not.
 */
export function serverFailureMessage(payload: unknown, fallbackMessage: string): string {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return fallbackMessage;
  const record = payload as Record<string, unknown>;
  for (const key of ["error", "message"] as const) {
    const value = record[key];
    if (typeof value !== "string") continue;
    const text = value.trim();
    // Anything long, multi-line, or markup-shaped is an internal or gateway body, not copy for a person.
    if (!text || text.length > 200 || text.includes("\n") || text.startsWith("<")) continue;
    return text;
  }
  return fallbackMessage;
}

/** Seconds the server asked us to wait, when it said so. */
export function retryAfterSeconds(response: Response): number | null {
  const raw = response.headers.get("retry-after");
  if (!raw) return null;
  const seconds = Number(raw);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.floor(seconds);
  const at = Date.parse(raw);
  if (Number.isNaN(at)) return null;
  return Math.max(0, Math.ceil((at - Date.now()) / 1000));
}
