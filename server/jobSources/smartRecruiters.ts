// SmartRecruiters board adapter (owner, 22 Dec 2026: "take smartrecruiters next. Freshworks hires on it with
// 114 roles"). Reads the public postings API at api.smartrecruiters.com/v1/companies/{company}/postings.
//
// D-524: a new interface starts NO until a scoped decision records its proof. That decision is
// docs/decisions/D-1095.md: the postings API is public and keyless, its published terms allow reading the
// postings list, the list carries no candidate or personal data, pagination is complete (totalFound against
// offset/limit), and Freshworks' own board answered 114 postings when the decision was written.
import { z } from "zod";
import { fetchGuardedJobBoardJson } from "./fetch";
import { parseGreenhouseLocation, type NormalizedCatalogJob, type FetchJobBoardResult } from "./greenhouse";
import type { fetch as undiciFetch } from "undici";

export const SMARTRECRUITERS_API_HOST = "api.smartrecruiters.com";
/** One page is 100 postings; the board is read to its own totalFound, and this cap is a refusal, never a truncation. */
export const SMARTRECRUITERS_MAX_PAGES = 12;
/**
 * JOBS-smartrecruiters-page-budget (owner, 25 Dec 2026): "Add a per-source page budget override instead, default 12,
 * set to 45 for Bosch, so 4,426 postings get read whole and every other tenant keeps its protection." Bosch's own
 * widget loads with dcr_ci=BoschGroup and that board answers totalFound 4,426, which is 45 pages of 100; the shared cap
 * stops at 1,200 and the read refuses budget_exhausted, which is what a create on it answered on 25 Dec.
 */
export const SMARTRECRUITERS_PAGE_BUDGET_OVERRIDES: Readonly<Record<string, number>> = { boschgroup: 45 };

/** One board's page budget: its own override when it has one, the shared cap for every other tenant. */
export function smartRecruitersPageBudget(boardToken: string): number {
  return SMARTRECRUITERS_PAGE_BUDGET_OVERRIDES[boardToken.toLowerCase()] ?? SMARTRECRUITERS_MAX_PAGES;
}

const postingSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  releasedDate: z.string().nullable().optional(),
  department: z.object({ label: z.string().nullable().optional() }).nullable().optional(),
  function: z.object({ label: z.string().nullable().optional() }).nullable().optional(),
  typeOfEmployment: z.object({ label: z.string().nullable().optional() }).nullable().optional(),
  location: z
    .object({
      city: z.string().nullable().optional(),
      region: z.string().nullable().optional(),
      country: z.string().nullable().optional(),
      fullLocation: z.string().nullable().optional(),
      remote: z.boolean().nullable().optional(),
      hybrid: z.boolean().nullable().optional(),
    })
    .nullable()
    .optional(),
});
const pageSchema = z.object({ totalFound: z.number().int().nonnegative(), content: z.array(postingSchema) });

/** The public posting page for one posting; the API's own `ref` is the JSON document, not the page a person opens. */
export function smartRecruitersApplyUrl(company: string, id: string): string {
  return `https://jobs.smartrecruiters.com/${encodeURIComponent(company)}/${encodeURIComponent(id)}`;
}

export function parseSmartRecruitersPostings(payload: unknown, company: string): NormalizedCatalogJob[] {
  const page = pageSchema.parse(payload);
  return page.content.map((posting) => {
    const joined = [posting.location?.city, posting.location?.country].filter(Boolean).join(", ");
    const rawLocation = posting.location?.fullLocation ?? (joined || null);
    const parsed = parseGreenhouseLocation(rawLocation);
    const workMode = posting.location?.remote ? "remote" : posting.location?.hybrid ? "hybrid" : parsed.workMode;
    const locations = parsed.locations.length ? parsed.locations : workMode === "remote" ? ["Remote"] : [];
    const released = posting.releasedDate ? new Date(posting.releasedDate) : null;
    return {
      externalId: posting.id,
      title: posting.name,
      rawLocation,
      locations,
      workMode,
      department: posting.department?.label ?? posting.function?.label ?? null,
      applyUrl: smartRecruitersApplyUrl(company, posting.id),
      // The postings list carries no description; the posting page does. An empty snippet is honest, a
      // guessed one is not.
      snippet: "",
      publishedAt: released && !Number.isNaN(released.getTime()) ? released.toISOString() : null,
    } satisfies NormalizedCatalogJob;
  });
}

export async function fetchSmartRecruitersJobBoard(
  source: { provider: string; boardToken: string },
  opts: { fetchImpl?: typeof undiciFetch } = {},
): Promise<FetchJobBoardResult> {
  if (source.provider !== "smartrecruiters") return { ok: false, reason: "invalid_input" };
  // The token is the company identifier SmartRecruiters uses in its own URLs (Freshworks, Deel, ...).
  if (!/^[a-z0-9][a-z0-9._-]*$/i.test(source.boardToken)) return { ok: false, reason: "invalid_input" };
  const jobs: NormalizedCatalogJob[] = [];
  let bytes = 0;
  let total = 0;
  const maxPages = smartRecruitersPageBudget(source.boardToken);
  for (let page = 0; page < maxPages; page += 1) {
    const url = `https://${SMARTRECRUITERS_API_HOST}/v1/companies/${encodeURIComponent(source.boardToken)}/postings?limit=100&offset=${page * 100}`;
    const result = await fetchGuardedJobBoardJson(url, { allowedHost: SMARTRECRUITERS_API_HOST, fetchImpl: opts.fetchImpl });
    if (!result.ok) return result;
    // No etag is sent, so a 304 cannot be ours; if one ever arrives it is a refusal, not a board.
    if (result.notModified) return { ok: false, reason: "invalid_payload" };
    bytes += result.bytes;
    let parsed: z.infer<typeof pageSchema>;
    try {
      parsed = pageSchema.parse(result.payload);
    } catch {
      return { ok: false, reason: "invalid_payload" };
    }
    total = parsed.totalFound;
    jobs.push(...parseSmartRecruitersPostings(parsed, source.boardToken));
    if (jobs.length >= total || parsed.content.length === 0) break;
  }
  // A read that stopped short of the board's own total is refused, never published as the whole board.
  if (jobs.length < total) return { ok: false, reason: "budget_exhausted" };
  // These feeds have no conditional-read contract: complete 200 results only, never a synthetic 304.
  return { ok: true, notModified: false, jobs, bytes, etag: null };
}
