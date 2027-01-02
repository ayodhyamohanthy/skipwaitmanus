// REFER-inbox-impact-net (2 Jan 2027): the inbox lists, /referrer/impact and the referral record card each awaited
// fetch with no translation, so a dropped connection showed the browser's own "Failed to fetch" (Chrome) or
// "Load failed" (Safari). This wraps only the fetch itself: a connection that never produced a response becomes
// the same plain sentence FitPacket, VouchEvidence and Handoff already use (REFER-review-evidence-net), while a
// server answer of any status passes through untouched, so a refusal keeps its own message, and an abort stays
// an abort for the caller that started it.
import { reviewReadFailureMessage } from "@/components/referrer-review/reviewReadFailure";

function isAbort(reason: unknown): boolean {
  return typeof reason === "object" && reason !== null && (reason as { name?: unknown }).name === "AbortError";
}

/** Runs one referrer read's request; a rejection other than an abort is rethrown in plain words. */
export async function referrerFetch(request: () => Promise<Response>, fallback: string): Promise<Response> {
  try {
    return await request();
  } catch (reason) {
    if (isAbort(reason)) throw reason;
    throw new Error(reviewReadFailureMessage(reason, fallback), { cause: reason });
  }
}
