import type { BrowserContext } from "playwright/test";

/** Required response evidence has already settled before a measurement can be ready. Abort any
 * unfinished readers before draining them: response.text() waits for close on a partial body.
 * If close rejects, propagate it instead of entering a drain that may never settle. */
export async function closePerfContext(context: BrowserContext | undefined, pending: ReadonlySet<Promise<void>>, checkpoint?: (phase: "close-context" | "drain-responses") => void): Promise<void> {
  checkpoint?.("close-context");
  await context?.close();
  checkpoint?.("drain-responses");
  await Promise.allSettled(Array.from(pending));
}
