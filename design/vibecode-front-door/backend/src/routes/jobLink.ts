// GET /api/job-link?url= — optional extra for a pasted link: the company's
// name and the role, when the live site could work them out.
//
// A link is never judged here. Career sites often refuse to be read, and that
// must not cost a person their request: every failure below answers 200 with
// "nothing to add", and the website keeps what it read from the address alone.
import { Hono } from "hono";
import { SEARCH_QUERY_MAX, type JobLinkDetails } from "../types";
import { admitJobUrl, hostBelongsTo } from "../lib/jobUrl";
import { cleanRoleTitle } from "../lib/roleTitle";
import { TtlCache } from "../lib/ttlCache";
import { livePreviewFor, liveSearchFor, type LiveCompany, type LivePreview, type LiveSearch } from "../lib/upstream";

const READ_TTL_MS = 5 * 60_000;
// An unread posting is asked about again soon: the site may simply have been slow.
const UNREAD_TTL_MS = 30_000;
const cache = new TtlCache<JobLinkDetails>(500);

/** Only a preview that safely names one employer may put a company on the screen. */
function trustedDomain(preview: LivePreview | null): string | null {
  if (!preview) return null;
  const safe = preview.employerConfidence === "verified" || preview.employerConfidence === "direct-domain";
  const domain = preview.companyDomain?.trim().toLowerCase();
  return safe && domain ? domain : null;
}

/** The directory company this link belongs to: matched on its own domains, never on the search text. */
function directoryCompany(search: LiveSearch | null, host: string, domain: string | null): LiveCompany | null {
  if (!search) return null;
  return (
    search.companies.find((company) =>
      company.domains.some((own) => hostBelongsTo(host, own) || (domain !== null && hostBelongsTo(domain, own))),
    ) ?? null
  );
}

function merge(url: string, preview: LivePreview | null, search: LiveSearch | null): JobLinkDetails {
  const host = new URL(url).hostname;
  const domain = trustedDomain(preview);
  const listed = directoryCompany(search, host, domain);
  const readable = preview !== null && preview.status === "fresh" && preview.fetched !== false;

  // A name the preview offers counts only beside a domain it could safely prove.
  const name = listed?.name ?? (domain ? preview?.companyName?.trim() : undefined) ?? null;
  const companyDomain = domain ?? listed?.domains[0]?.toLowerCase() ?? null;
  const roleTitle = readable ? cleanRoleTitle(preview?.roleTitle ?? search?.jobLink?.roleTitle, { name, domain: companyDomain }) : null;

  return {
    url,
    company: { name: name || null, domain: companyDomain },
    roleTitle,
    readable,
    referrerPresence: listed?.referrerPresence ?? null,
  };
}

const jobLinkRouter = new Hono();

jobLinkRouter.get("/", async (c) => {
  const url = admitJobUrl(c.req.query("url") ?? "");
  if (!url) {
    return c.json({ error: { message: "We couldn’t use that job link. Paste the public HTTPS job posting instead.", code: "invalid_link" } }, 400);
  }

  const cached = cache.get(url);
  if (cached) return c.json({ data: cached });

  // The live search takes at most SEARCH_QUERY_MAX characters; a longer link skips that lookup.
  const [preview, search] = await Promise.allSettled([
    livePreviewFor(url),
    url.length <= SEARCH_QUERY_MAX ? liveSearchFor(url, { retry: false }) : Promise.reject(new Error("link too long to search")),
  ]);
  const details = merge(
    url,
    preview.status === "fulfilled" ? preview.value : null,
    search.status === "fulfilled" ? search.value : null,
  );
  cache.set(url, details, details.readable ? READ_TTL_MS : UNREAD_TTL_MS);
  return c.json({ data: details });
});

export { jobLinkRouter };
