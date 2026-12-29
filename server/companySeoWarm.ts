// SEO-company-warm (owner, 26 Dec 2026): the directory 503 was one evening, not a trickle - 2,628 events in 14 days
// of which 2,016 landed on 22 Dec, starting within two minutes of an API deploy at 17:28 IST, peaking at 22:30 and
// tapering to nothing. That is a deploy window: fresh instances have no last-served document, a page open waits
// COMPANY_SEO_ANSWER_WAIT_MS and then answers "unavailable", and the crawler tail keeps asking.
//
// So the same lookup a page open makes is run here, on the process's own time, so a fresh instance fills its store
// before anyone asks. It is deliberately staggered rather than a burst at the six-hour mark: one slug every gap, in
// a cycle, with a random start per process so several instances do not walk the same order. A full pass over the
// published pages at the default gap takes under an hour, well inside the six-hour validity, so nothing is warmed
// twice in a cycle and nothing is left stale for long.

/** Gap between two slugs. 585 pages at 5s is a pass of about 49 minutes. */
export const COMPANY_SEO_WARM_GAP_MS = 5_000;

export type CompanySeoWarmDeps = {
  /** Every slug worth warming, in a stable order. Read again at the end of each cycle. */
  slugs: () => Promise<string[]>;
  /** The lookup a page open makes, so warming fills the same stored snapshot a visitor would have filled. */
  warm: (slug: string) => Promise<void>;
  gapMs?: number;
  log?: (message: string, detail?: Record<string, unknown>) => void;
  random?: () => number;
};

/** Starts the cycle and returns a stop function. Never throws: a warm that fails is logged and the cycle goes on. */
export function startCompanySeoWarmup(deps: CompanySeoWarmDeps): () => void {
  const gap = deps.gapMs ?? COMPANY_SEO_WARM_GAP_MS;
  const random = deps.random ?? Math.random;
  const log = deps.log ?? (() => {});
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let queue: string[] = [];
  let warmed = 0;
  let failed = 0;

  // A random start per process: several instances warming the same list in the same order is a burst on whichever
  // page is first, which is the thing the stagger exists to avoid.
  const startOffset = (length: number) => (length > 0 ? Math.floor(random() * length) : 0);

  const fill = async (): Promise<boolean> => {
    try {
      const slugs = await deps.slugs();
      if (slugs.length === 0) { queue = []; return false; }
      const at = startOffset(slugs.length);
      queue = [...slugs.slice(at), ...slugs.slice(0, at)];
      return true;
    } catch (error) {
      log("[company-seo-warm] could not read the slug list", { error: String(error).slice(0, 200) });
      queue = [];
      return false;
    }
  };

  const schedule = (delay: number) => {
    if (stopped) return;
    timer = setTimeout(() => { void step(); }, delay);
    (timer as unknown as { unref?: () => void }).unref?.();
  };

  const step = async () => {
    if (stopped) return;
    if (queue.length === 0) {
      await fill();
      if (queue.length === 0) { schedule(gap); return; }
    }
    const slug = queue.shift();
    if (slug === undefined) { schedule(gap); return; }
    try {
      await deps.warm(slug);
      warmed += 1;
      if (warmed % 100 === 0) log("[company-seo-warm] cycle progress", { warmed, failed, remaining: queue.length });
    } catch (error) {
      failed += 1;
      log("[company-seo-warm] warm failed", { slug, error: String(error).slice(0, 200) });
    }
    schedule(gap);
  };

  // Warm on start: the first slug goes now, so a fresh instance is not empty for the length of one gap.
  void step();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    timer = null;
  };
}
