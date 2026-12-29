/**
 * EXTENSION-reads-the-posting (owner, Dec 24 2026): "It is blindly getting whatever is there on url" and "Without much
 * thinking". The popup now reads the page the person clicked on - schema.org JobPosting first, the page's own headings
 * and address second - so it hands SkipWait a clean canonical link and says so when the tab is not a posting at all.
 *
 * readJobPostingInPage is injected with chrome.scripting.executeScript, which serialises the function source and runs
 * it in the clicked tab. It must stay self-contained: no imports, no module-scope helpers, no references to anything
 * outside its own body. It reads the current document only, returns five short strings, and never touches storage,
 * cookies, other tabs or the network.
 */
export type JobPostingRead = {
  isJobPosting: boolean;
  title: string;
  company: string;
  location: string;
  canonical: string;
  /** Roles the page itself links to, in page order, deduplicated and capped, so a jobs list can be picked from. */
  roles: { title: string; url: string }[];
  /** How many distinct roles the page links to, before the cap. */
  roleCount: number;
};

export function readJobPostingInPage(): JobPostingRead {
  const out: JobPostingRead = { isJobPosting: false, title: "", company: "", location: "", canonical: "", roles: [], roleCount: 0 };
  const clean = (value: unknown): string => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, 160) : "");
  const place = (value: unknown): string => {
    if (!value || typeof value !== "object") return "";
    const address = (value as Record<string, unknown>).address ?? value;
    if (!address || typeof address !== "object") return "";
    const record = address as Record<string, unknown>;
    const country = record.addressCountry;
    const parts = [record.addressLocality, record.addressRegion, typeof country === "string" ? country : country && typeof country === "object" ? (country as Record<string, unknown>).name : ""];
    return parts.map(clean).filter(Boolean).slice(0, 3).join(", ");
  };

  try {
    const canonical = document.querySelector('link[rel="canonical"]');
    const href = canonical instanceof HTMLLinkElement ? canonical.href : "";
    if (href) out.canonical = href;
  } catch { /* a missing canonical link is normal */ }

  // 1. schema.org JobPosting, the structured record Greenhouse, Lever, Workday, SmartRecruiters and most corporate
  // careers pages publish. Arrays and @graph are unwrapped because publishers nest either way.
  const records: Record<string, unknown>[] = [];
  const flatten = (value: unknown, depth: number): void => {
    if (depth > 4 || !value || typeof value !== "object") return;
    if (Array.isArray(value)) { for (const item of value) flatten(item, depth + 1); return; }
    const record = value as Record<string, unknown>;
    records.push(record);
    if (record["@graph"] !== undefined) flatten(record["@graph"], depth + 1);
  };
  try {
    const scripts = Array.from(document.querySelectorAll('script[type="application/ld+json"]')).slice(0, 20);
    for (const script of scripts) {
      try { flatten(JSON.parse(script.textContent || "null"), 0); } catch { /* one malformed block must not hide the rest */ }
    }
  } catch { /* no structured data */ }
  const posting = records.find(record => {
    const type = record["@type"];
    const types = Array.isArray(type) ? type : [type];
    return types.some(entry => typeof entry === "string" && entry.toLowerCase() === "jobposting");
  });
  if (posting) {
    out.isJobPosting = true;
    out.title = clean(posting.title);
    const hiring = posting.hiringOrganization;
    out.company = clean(hiring && typeof hiring === "object" ? (hiring as Record<string, unknown>).name : hiring);
    const locations = posting.jobLocation;
    const first = Array.isArray(locations) ? locations[0] : locations;
    out.location = place(first);
    if (!out.canonical && typeof posting.url === "string") out.canonical = posting.url;
  }

  // 2. No structured record: read the page's own address and headings, and refuse to call a list a posting.
  const path = String(location.pathname || "");
  const search = String(location.search || "");
  const listWords = /(?:^|\/)(?:jobs?|careers?|positions|openings|roles|vacancies|job-openings|open-roles|job-search|search|join-us|opportunities)\/?$/i;
  const afterJobWord = /\/(?:jobs?|careers?|positions|openings|roles|vacancies|job-openings|open-roles)\/[^/]+/i.test(path);
  const jobIdQuery = /[?&](?:gh_jid|jobId|job_id|jid|currentJobId|vjk)=/i.test(search);
  const listing = listWords.test(path);
  // A multi-tenant board names the employer first and the posting second (/stripe/42), so a second path segment on a
  // known board host is a posting; the board root itself is a list.
  const boardHost = /(?:^|\.)(?:greenhouse\.io|lever\.co|ashbyhq\.com|workable\.com|smartrecruiters\.com|jobvite\.com|teamtailor\.com|bamboohr\.com|myworkdayjobs\.com|icims\.com|recruitee\.com|breezy\.hr|linkedin\.com|indeed\.com|wellfound\.com|naukri\.com)$/i.test(String(location.hostname || ""));
  const boardPosting = boardHost && path.split("/").filter(Boolean).length >= 2;
  if (!posting) out.isJobPosting = jobIdQuery || (!listing && (afterJobWord || boardPosting));
  // EXTENSION-role-list (owner, Dec 24 2026): "there are n number of listings. The capture was not intelligent." A
  // page that holds many roles is read for the roles it links to, in the page's own order, so the person can pick the
  // one they mean. This runs once, synchronously, in the granted tab: nothing watches the page and nothing is stored.
  const seen = new Set<string>();
  const generic = /^(?:apply(?: now)?|view(?: job| role| details)?|see (?:all|more)(?: jobs)?|learn more|read more|details|more|next|previous|back|home|search|sign in|log in)$/i;
  try {
    const anchors = Array.from(document.querySelectorAll("a[href]")).slice(0, 400);
    for (const anchor of anchors) {
      const text = clean(anchor.textContent);
      if (text.length < 3 || text.length > 120 || generic.test(text)) continue;
      let href = "";
      try { href = new URL(anchor.getAttribute("href") || "", location.href).toString(); } catch { continue; }
      if (!/^https:\/\//i.test(href)) continue;
      let target: URL;
      try { target = new URL(href); } catch { continue; }
      if (target.host !== location.host) continue;
      const namesOneRole = /\/(?:jobs?|careers?|positions|openings|roles|vacancies|job-openings|open-roles)\/[^/]+/i.test(target.pathname)
        || /[?&](?:gh_jid|jobId|job_id|jid|currentJobId|vjk)=/i.test(target.search);
      if (!namesOneRole) continue;
      const key = `${target.pathname}${target.search}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.roleCount += 1;
      if (out.roles.length < 6) out.roles.push({ title: text, url: href });
    }
  } catch { /* a page with no readable links simply has no roles */ }
  if (!out.isJobPosting) return out;

  if (!out.title) {
    const og = document.querySelector('meta[property="og:title"]');
    const ogContent = og instanceof HTMLMetaElement ? og.content : "";
    const heading = document.querySelector("h1");
    out.title = clean(ogContent || (heading ? heading.textContent : "") || document.title);
  }
  if (!out.company) {
    const site = document.querySelector('meta[property="og:site_name"]');
    const siteName = site instanceof HTMLMetaElement ? site.content : "";
    out.company = clean(siteName);
  }
  return out;
}

const TRACKING_PARAMS = new Set([
  "gclid", "gbraid", "wbraid", "dclid", "fbclid", "msclkid", "twclid", "ttclid", "yclid", "mc_cid", "mc_eid",
  "_hsenc", "_hsmi", "hsctatracking", "li_fat_id", "trk", "trackingid", "ref_src", "ref", "referrer", "source",
  "src", "gh_src", "campaign", "campaignid", "spm", "igshid", "vero_id", "wickedid", "s_kwcid", "ef_id", "epik", "share_id",
]);

function isTrackingParam(name: string): boolean {
  const key = name.toLowerCase();
  return key.startsWith("utm_") || TRACKING_PARAMS.has(key);
}

/**
 * The link SkipWait receives: the page's own canonical address when it names one on the same host, otherwise the tab's
 * address, with tracking and session parameters removed and the fragment dropped. Job ids stay (`gh_jid`, `jobId`,
 * `vjk` and the rest are not tracking), and a hash-routed posting keeps its route.
 */
export function canonicalJobUrl(tabUrl: string, pageCanonical = ""): string {
  const clean = (candidate: string): string | null => {
    if (!candidate) return null;
    try {
      const url = new URL(candidate);
      if (url.protocol !== "https:") return null;
      url.username = "";
      url.password = "";
      for (const key of Array.from(url.searchParams.keys())) {
        if (isTrackingParam(key)) url.searchParams.delete(key);
      }
      if (url.hash && !/^#!?\//.test(url.hash)) url.hash = "";
      return url.toString();
    } catch { return null; }
  };
  const fromTab = clean(tabUrl);
  const fromPage = clean(pageCanonical);
  if (fromPage && fromTab) {
    try {
      if (new URL(fromPage).host === new URL(fromTab).host) return fromPage;
    } catch { /* fall through to the tab address */ }
  }
  return fromTab ?? tabUrl;
}

/**
 * The same reading applied to an address alone, for the rare tab the browser refuses to let the popup read: a list, a
 * home page or a search results page is not a posting, and a posting path or job-id parameter still is.
 */
export function jobShapedUrl(value: string): boolean {
  try {
    const url = new URL(value);
    const path = url.pathname;
    // A posting URL can still end in a list word ("/careers/job?gh_jid=..."), so a job id always wins.
    if (/[?&](?:gh_jid|jobId|job_id|jid|currentJobId|vjk)=/i.test(url.search)) return true;
    if (/(?:^|\/)(?:jobs?|careers?|positions|openings|roles|vacancies|job-openings|open-roles|job-search|search|join-us|opportunities)\/?$/i.test(path)) return false;
    if (/\/(?:jobs?|careers?|positions|openings|roles|vacancies|job-openings|open-roles)\/[^/]+/i.test(path)) return true;
    const boardHost = /(?:^|\.)(?:greenhouse\.io|lever\.co|ashbyhq\.com|workable\.com|smartrecruiters\.com|jobvite\.com|teamtailor\.com|bamboohr\.com|myworkdayjobs\.com|icims\.com|recruitee\.com|breezy\.hr|linkedin\.com|indeed\.com|wellfound\.com|naukri\.com)$/i.test(url.hostname);
    return boardHost && path.split("/").filter(Boolean).length >= 2;
  } catch { return false; }
}
