// SEO-company-warm-priority (owner, 28 Dec 2026): the stagger is right for 585 pages and wrong for the first seconds
// of a fresh instance. A deploy leaves every instance with an empty last-served store, a page open waits
// COMPANY_SEO_ANSWER_WAIT_MS and then answers unavailable, and the warm walk used to start at a random point in
// domain order - so the page a person or a crawler asks for first could be half an hour away, and the ones with the
// most to lose were warmed at the same pace as a company with one listing.
//
// The head of the walk is now the pages carrying the most inventory, warmed together at a bounded concurrency so the
// first seconds after a deploy cover them; the rest keep the stagger, because 585 lookups in a burst is the thing the
// gap exists to prevent. The same order is derived by the post-deploy check (scripts/warmCompanySeoDirectory.mjs) from
// the same public list, so the twenty it verifies are the twenty the process warmed first.

/** How many pages are warmed first, together. */
export const COMPANY_SEO_WARM_PRIORITY = 20;
/** How many of those are in flight at once. Bounded: a deploy of several instances must not become a burst. */
export const COMPANY_SEO_WARM_CONCURRENCY = 5;

/** One published directory page and the inventory it carries. */
export type CompanySeoWarmCandidate = { slug: string; jobs: number };

/**
 * The order the warm walks: most inventory first, then by slug so the order is the same on every instance and in the
 * deploy check. Inventory is the count the page itself publishes (`document.total`), not a ranking of its own.
 */
export function orderCompanySeoWarmSlugs(candidates: readonly CompanySeoWarmCandidate[]): string[] {
  return [...candidates]
    .sort((left, right) => right.jobs - left.jobs || (left.slug < right.slug ? -1 : left.slug > right.slug ? 1 : 0))
    .map(candidate => candidate.slug);
}

/** The first `count` slugs of that order: the pages a cold instance warms before it starts the stagger. */
export function companySeoWarmPrioritySlugs(candidates: readonly CompanySeoWarmCandidate[], count: number = COMPANY_SEO_WARM_PRIORITY): string[] {
  return orderCompanySeoWarmSlugs(candidates).slice(0, Math.max(0, count));
}
