/**
 * True when mysql2 refused a waiter because the pool's queue was full (POOL-queue-bound, REQUEST_POOL_QUEUE_LIMIT).
 * One definition shared by the request-pool callers and the session check, which retries a full-queue refusal
 * briefly instead of telling a signed-in person they are signed out (BUG-8041). Drizzle wraps the driver's error
 * in a DrizzleQueryError whose `cause` is the mysql2 refusal, so the whole cause chain is checked.
 */
export function isPoolQueueFull(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current; depth += 1) {
    const message = current instanceof Error ? current.message : String(current ?? "");
    if (/queue limit reached/i.test(message)) return true;
    current = (current as { cause?: unknown } | null)?.cause;
  }
  return false;
}
