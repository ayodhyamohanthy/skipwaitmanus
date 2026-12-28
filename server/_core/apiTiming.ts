import type { NextFunction, Request, Response } from "express";

/**
 * PERF-company-access-2s: a per-request list of named step timings. A handler that wants to say where its own time
 * went adds marks here and they ride out on the same Server-Timing header the middleware already writes; nothing is
 * stored, so an unmarked route behaves exactly as before. Names must be short and lowercase (Server-Timing metric
 * names allow letters, digits and dashes).
 */
const TIMING_MARKS = "__serverTimingMarks";

export type TimingMark = (name: string, ms: number) => void;

/** Record one step's duration on this response. Never throws: timing must not be able to fail an answer. */
export function markTiming(res: Response, name: string, ms: number): void {
  try {
    const marks: Array<{ name: string; ms: number }> = ((res.locals as Record<string, unknown>)[TIMING_MARKS] ??= []) as Array<{ name: string; ms: number }>;
    marks.push({ name, ms });
  } catch {
    // A response without locals keeps its answer; it just carries no step marks.
  }
}

/** A TimingMark bound to one response, for code that has no business importing express. */
export function timingMarksFor(res: Response): TimingMark {
  return (name, ms) => markTiming(res, name, ms);
}

function stepSuffix(res: Response): string {
  const marks = (res.locals as Record<string, unknown> | undefined)?.[TIMING_MARKS] as Array<{ name: string; ms: number }> | undefined;
  if (!Array.isArray(marks) || marks.length === 0) return "";
  return marks.map(mark => `, ${mark.name};dur=${Math.round(mark.ms)}`).join("");
}

/**
 * Timing only, no behaviour change: a Server-Timing header on /api answers and a log line for slow ones (path only,
 * no query or user data). Mounted at /api. Auth answers (/api/auth/*) never carry Server-Timing: on sign-in and
 * sign-up the exact server time would say how much work the server did for that email (S-6, D-078 ruling 7).
 */
export function apiTiming(req: Request, res: Response, next: NextFunction): void {
  const started = performance.now();
  if (!req.path.startsWith("/auth/")) {
    const writeHead = res.writeHead.bind(res) as (...args: unknown[]) => typeof res;
    res.writeHead = ((...args: unknown[]) => {
      // Read the step marks at write time: a handler marks them after this middleware has run.
      if (!res.headersSent) res.setHeader("Server-Timing", `app;dur=${Math.round(performance.now() - started)}${stepSuffix(res)}`);
      return writeHead(...args);
    }) as typeof res.writeHead;
  }
  res.on("finish", () => {
    const ms = Math.round(performance.now() - started);
    if (ms >= 800) console.warn(`[slow-api] ${req.method} ${req.baseUrl}${req.path} ${res.statusCode} ${ms}ms${stepSuffix(res)}`);
  });
  next();
}
