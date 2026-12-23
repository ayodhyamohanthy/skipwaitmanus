// SEARCH-careers-site-detect (D-432 (1)): a company's official careers page, found from its own site, so its
// company page can always offer "Open <company>'s careers page", whether or not its jobs could be read.
// GET /api/careers-site?name=&domain= (server/careersSiteRoutes.ts); both sides parse with these schemas.
import { z } from "zod";
import { discoveredCompanyRefSchema } from "./discoveredJobs";

/**
 * On since SEARCH-careers-site-release: the careers-site check reads a company's own site for its official
 * careers page (also from the worldwide jobs lookup and the hourly refresh), GET /api/careers-site answers it
 * and the company page renders "Open <company>'s careers page". False is the one-line rollback.
 */
export const CAREERS_SITE_ENABLED = true;

/** Careers-page lookups one client may make per minute. */
export const CAREERS_SITE_RATE_LIMIT = 30;

export const careersSiteQuerySchema = discoveredCompanyRefSchema.strict();
export type CareersSiteQuery = z.infer<typeof careersSiteQuerySchema>;

/** A public https page with no credentials or port: the only link the company page renders. */
const careersLinkSchema = z.string().max(2_000).url().refine(value => {
  const url = new URL(value);
  return url.protocol === "https:" && !url.username && !url.password && !url.port;
}, "Expected a public https careers page");

export const careersSiteResponseSchema = z.strictObject({
  company: discoveredCompanyRefSchema,
  /** The official careers page (or the board its homepage links directly); null while none is known. */
  careersUrl: careersLinkSchema.nullable(),
  /** When the official site was last checked; null while a check is still running or could not finish. */
  checkedAt: z.string().datetime().nullable(),
});
export type CareersSiteResponse = z.infer<typeof careersSiteResponseSchema>;
