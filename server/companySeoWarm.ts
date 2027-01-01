// SEO-company-warm (owner, 26 Dec 2026): the directory 503 was one evening, not a trickle - 2,628 events in 14 days
// of which 2,016 landed on 22 Dec, starting within two minutes of an API deploy at 17:28 IST, peaking at 22:30 and
// tapering to nothing. That is a deploy window: fresh instances have no last-served document, a page open waits
// COMPANY_SEO_ANSWER_WAIT_MS and then answers "unavailable", and the crawler tail keeps asking.
//
// So the same lookup a page open makes is run here, on the process's own time, so a fresh instance fills its store
// before anyone asks. It is deliberately staggered rather than a burst: one slug every gap, in a cycle, with a random
// start per process so several instances do not walk the same order. A full pass over the published pages at the
// default gap takes under an hour, well inside the six-hour validity, so nothing is warmed twice in a cycle and
// nothing is left stale for long.
//
// SEO-company-warm-priority (owner, 28 Dec 2026): a stagger alone is the wrong shape for the first seconds of a fresh
// instance - the walk started at a random point in the list, so the page a person asks for first could be half an hour
// away. The caller hands this list in priority order (shared/companySeoWarmOrder.ts), and the first
// COMPANY_SEO_WARM_PRIORITY pages are warmed together at COMPANY_SEO_WARM_CONCURRENCY before the staggered walk of the
// rest begins. That head is the same on every instance, which is the point: it is the twenty pages worth warming
// everywhere first. The tail keeps the stagger and the random start.

import { COMPANY_SEO_WARM_CONCURRENCY, COMPANY_SEO_WARM_PRIORITY } from "../shared/companySeoWarmOrder";

/** Gap between two slugs in the staggered walk. 585 pages at 5s is a pass of about 49 minutes. */
export const COMPANY_SEO_WARM_GAP_MS = 5_000;

export type CompanySeoWarmDeps = {
  /** Every slug worth warming, in priority order (the pages carrying the most inventory first). */
  slugs: () => Promise<string[]>;
  /** The lookup a page open makes, so warming fills the same stored snapshot a visitor would have filled. */
  warm: (slug: string) => Promise<void>;
  gapMs?: number;
  /** How many of the priority pages are warmed together. Defaults to COMPANY_SEO_WARM_CONCURRENCY. */
  concurrency?: number;
  /** How many pages the head holds. Defaults to COMPANY_SEO_WARM_PRIORITY. */
  priority?: number;
  log?: (message: string, detail?: Record<string, unknown>) => void;
  random?: () => number;
};

/** Starts the cycle and returns a stop function. Never throws: a warm that fails is logged and the cycle goes on. */
export function startCompanySeoWarmup(deps: CompanySeoWarmDeps): () => void {
  const gap = deps.gapMs ?? COMPANY_SEO_WARM_GAP_MS;
  const priority = Math.max(0, deps.priority ?? COMPANY_SEO_WARM_PRIORITY);
  const concurrency = Math.max(1, deps.concurrency ?? COMPANY_SEO_WARM_CONCURRENCY);
  const random = deps.random ?? Math.random;
  const log = deps.log ?? (() => {});
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let queue: string[] = [];
  let warmed = 0;
  let failed = 0;

  // A random start per process: several instances walking the same tail in the same order is a burst on whichever
  // page is first, which is the thing the stagger exists to avoid. The priority head is deliberately not randomised.
  const startOffset = (length: number) => (length > 0 ? Math.floor(random() * length) : 0);

  const warmOne = async (slug: string): Promise<void> => {
    try {
      await deps.warm(slug);
      warmed += 1;
    } catch (error) {
      failed += 1;
      log("[company-seo-warm] warm failed", { slug, error: String(error).slice(0, 200) });
    }
  };

  const schedule = (delay: number) => {
    if (stopped) return;
    timer = setTimeout(() => { void step(); }, delay);
    (timer as unknown as { unref?: () => void }).unref?.();
  };

  /** The priority head, at most `concurrency` at a time, so a deploy of several instances is not a burst. */
  const warmHead = async (head: readonly string[]): Promise<void> => {
    let next = 0;
    const worker = async () => {
      while (!stopped && next < head.length) {
        const slug = head[next];
        next += 1;
        if (slug !== undefined) await warmOne(slug);
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, head.length) }, worker));
    if (head.length > 0) log("[company-seo-warm] priority pages warmed", { count: head.length, warmed, failed });
  };

  /** One pass: read the list, warm the head together, then hand the rest to the staggered walk. */
  const cycle = async (): Promise<void> => {
    if (stopped) return;
    let slugs: string[];
    try {
      slugs = await deps.slugs();
    } catch (error) {
      log("[company-seo-warm] could not read the slug list", { error: String(error).slice(0, 200) });
      queue = [];
      schedule(gap);
      return;
    }
    if (slugs.length === 0) { queue = []; schedule(gap); return; }
    const head = slugs.slice(0, priority);
    const tail = slugs.slice(priority);
    const at = startOffset(tail.length);
    queue = [...tail.slice(at), ...tail.slice(0, at)];
    await warmHead(head);
    if (stopped) return;
    schedule(gap);
  };

  const step = async (): Promise<void> => {
    if (stopped) return;
    if (queue.length === 0) { await cycle(); return; }
    const slug = queue.shift();
    if (slug === undefined) { schedule(gap); return; }
    await warmOne(slug);
    if (warmed % 100 === 0) log("[company-seo-warm] cycle progress", { warmed, failed, remaining: queue.length });
    schedule(gap);
  };

  // Warm on start: the priority head goes now, so a fresh instance is not empty for the length of one gap.
  void cycle();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    timer = null;
  };
}
