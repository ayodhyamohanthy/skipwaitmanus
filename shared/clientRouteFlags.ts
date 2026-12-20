// PERF-phone-budget-2500 (#2239): the client route switches live in this tiny module so App.tsx
// can gate routes without pulling the full schema modules (and zod) into the entry bundle. The
// owning modules re-export these values, so every existing importer keeps one source.
/** D-475/D-477: on since WARM-path-finder (D-497); false is the rollback. The route, /share link and own-employer read follow it. */
export const WARM_PATH_FINDER_ENABLED = true;
/** CIRCLE-release (D-476, D-497): on. Rollback: set false; every route answers 404 and /circles shows the app's 404. */
export const REFERRAL_CIRCLES_ENABLED = true;
/** D-177 / D-476: public-by-consent employee drives, never employee-only vacancies. */
export const REFERRAL_DRIVES_ENABLED = true;
/** D-460/D-475, released by RSEARCH-release (D-526): on; setting this false is the one-line rollback. */
export const REFERRER_SEARCH_ENABLED = true;
