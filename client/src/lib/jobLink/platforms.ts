// LANDING-link-first (D-508): where a job link lives, read from its address alone.
// Most postings sit on the company's own site, but many sit on a shared service: an
// applicant system that hosts many employers ("acme.keka.com" is Acme's job, never
// Keka's, D-012), a site builder, or a job board that lists everyone's. Reading that
// from the address needs no request to the site, so the landing's bar works even when
// the site refuses to be read. Ported from the approved reference
// (design/vibecode-front-door/webapp/src/lib/jobLink/platforms.ts); the host list starts
// from HOSTED_JOB_PLATFORMS in shared/referralUrl.ts and adds other well-known shared hosts.
// The server stays the authority on the employer: this only decides what the landing shows.

/**
 * "hosted": a service that hosts many employers and often names this one in
 * the address (an application system, a site builder).
 * "board": a place whose address never says the employer (a job board, a form,
 * a document, a social post).
 */
export type PlatformKind = "hosted" | "board";

/** How a shared host names its employer in the address, when it does. */
type HandleRule =
  | "none"
  | "path" // jobs.lever.co/<employer>/…
  | "subdomain" // <employer>.bamboohr.com
  | ((url: URL, host: string) => string | null);

export interface JobPlatform {
  name: string;
  kind: PlatformKind;
  /** Registered domains (or exact hosts) this platform serves from. */
  domains: readonly string[];
  handle: HandleRule;
  /** True when employers' jobs sit on the bare domain itself (join.com/companies/<employer>). */
  tenantOnApex?: boolean;
}

export interface PlatformMatch {
  platform: JobPlatform;
  /** The employer's handle as the address writes it, or null when the address does not carry one. */
  handle: string | null;
}

/** Leading labels that say where a page is served from, never who the employer is. */
const GENERIC_LABELS = new Set([
  "www", "jobs", "job", "careers", "career", "apply", "app", "boards", "board", "recruiting", "recruit", "hire", "hiring",
  "talent", "external", "internal", "secure", "ats", "my", "eu", "us", "uk", "in", "de", "au", "ca", "sg", "api", "portal",
]);

/** Leading path parts that are structure, not an employer. */
const GENERIC_SEGMENTS = new Set([
  "embed", "jobs", "job", "careers", "career", "companies", "company", "apply", "recruiting", "o", "p", "j", "en", "search", "view",
]);

const HANDLE = /^[a-z0-9][a-z0-9._-]{1,100}$/i;
const LOCALE = /^[a-z]{2}(?:[-_][a-z]{2})?$/i;

function cleanHandle(value: string | undefined | null): string | null {
  if (!value) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(value).trim();
  } catch {
    return null;
  }
  return HANDLE.test(decoded) ? decoded : null;
}

function pathSegments(url: URL): string[] {
  return url.pathname.split("/").filter(Boolean);
}

/** The first path part that could be an employer: not structure, not a language code. */
function handleFromPath(url: URL): string | null {
  for (const segment of pathSegments(url)) {
    if (GENERIC_SEGMENTS.has(segment.toLowerCase()) || LOCALE.test(segment)) continue;
    return cleanHandle(segment);
  }
  return null;
}

/** The leading host label, unless it only says where the page is served from. */
function handleFromSubdomain(host: string, domain: string): string | null {
  if (host === domain) return null;
  const first = host.slice(0, host.length - domain.length - 1).split(".")[0] ?? "";
  if (!first || GENERIC_LABELS.has(first) || /^wd\d+$/.test(first) || /^career\d*$/.test(first)) return null;
  return cleanHandle(first);
}

/** iCIMS writes the employer after a prefix: "careers-acme.icims.com", "uscareers-acme.icims.com". */
function handleFromIcims(host: string): string | null {
  const label = (host.split(".")[0] ?? "").replace(/^[a-z]*(?:careers?|jobs)-/, "");
  return GENERIC_LABELS.has(label) ? null : cleanHandle(label);
}

function afterSegment(url: URL, marker: string): string | null {
  const segments = pathSegments(url);
  const at = segments.findIndex(segment => segment.toLowerCase() === marker);
  return at >= 0 ? cleanHandle(segments[at + 1]) : null;
}

const fromParam = (url: URL, name: string): string | null => cleanHandle(url.searchParams.get(name));

const hosted = (name: string, domains: readonly string[], handle: HandleRule, tenantOnApex = false): JobPlatform => ({
  name,
  kind: "hosted",
  domains,
  handle,
  tenantOnApex,
});

/** "Name:domain,domain" entries, for the long plain lists below. */
function fromEntries(entries: readonly string[], kind: PlatformKind, handle: HandleRule): JobPlatform[] {
  return entries.map(entry => {
    const [name = "", domains = ""] = entry.split(":");
    return { name, kind, domains: domains.split(","), handle };
  });
}

const APPLICATION_SYSTEMS: readonly JobPlatform[] = [
  // boards.greenhouse.io/<employer>/jobs/<id>, or the embed form with ?for=<employer>.
  hosted("Greenhouse", ["greenhouse.io"], url => fromParam(url, "for") ?? handleFromPath(url)),
  hosted("Lever", ["lever.co"], "path"),
  hosted("Ashby", ["ashbyhq.com"], "path"),
  // apply.workable.com/<employer>/j/<id>, or the older <employer>.workable.com.
  hosted("Workable", ["workable.com"], (url, host) => (host === "apply.workable.com" ? handleFromPath(url) : handleFromSubdomain(host, "workable.com"))),
  hosted("SmartRecruiters", ["smartrecruiters.com"], "path"),
  hosted("Jobvite", ["jobvite.com"], "path"),
  hosted("Recruitee", ["recruitee.com"], "subdomain"),
  hosted("Breezy", ["breezy.hr"], "subdomain"),
  hosted("Teamtailor", ["teamtailor.com"], "subdomain"),
  hosted("BambooHR", ["bamboohr.com"], "subdomain"),
  // <employer>.wd5.myworkdayjobs.com, or wd5.myworkdaysite.com/recruiting/<employer>/…
  hosted("Workday", ["myworkdayjobs.com"], "subdomain"),
  hosted("Workday", ["myworkdaysite.com"], url => afterSegment(url, "recruiting")),
  hosted("iCIMS", ["icims.com"], (_url, host) => handleFromIcims(host)),
  hosted("Rippling", ["ats.rippling.com"], "path"),
  hosted("Keka", ["keka.com"], "subdomain"),
  hosted("Darwinbox", ["darwinbox.in", "darwinbox.com"], "subdomain"),
  hosted("Zoho Recruit", ["zohorecruit.com", "zohorecruit.in", "zohorecruit.eu", "jobs.zoho.com"], "subdomain"),
  hosted("Oracle Taleo", ["taleo.net"], "subdomain"),
  hosted("Freshteam", ["freshteam.com"], "subdomain"),
  // career5.successfactors.com/career?company=<employer>
  hosted("SAP SuccessFactors", ["successfactors.com", "successfactors.eu", "sapsf.com", "sapsf.eu"], url => fromParam(url, "company")),
  hosted("Oracle Recruiting", ["oraclecloud.com"], "none"),
  hosted("Personio", ["personio.de", "personio.com"], "subdomain"),
  hosted("JazzHR", ["applytojob.com"], "subdomain"),
  hosted("Pinpoint", ["pinpointhq.com"], "subdomain"),
  hosted("Eightfold", ["eightfold.ai"], "subdomain"),
  hosted("Avature", ["avature.net"], "subdomain"),
  hosted("Cornerstone", ["csod.com"], "subdomain"),
  hosted("Gupy", ["gupy.io"], "subdomain"),
  hosted("Recruiterbox", ["recruiterbox.com"], "subdomain"),
  hosted("Trakstar Hire", ["trakstar.com"], "subdomain"),
  hosted("ApplicantPro", ["applicantpro.com"], "subdomain"),
  hosted("Homerun", ["homerun.co"], "subdomain"),
  hosted("softgarden", ["softgarden.io"], "subdomain"),
  hosted("Gem", ["jobs.gem.com"], "path"),
  hosted("Dover", ["app.dover.com"], "path"),
  hosted("UKG", ["ultipro.com"], "none"),
  hosted("Dayforce", ["dayforcehcm.com"], "none"),
  hosted("Paylocity", ["recruiting.paylocity.com"], "none"),
  hosted("ADP", ["workforcenow.adp.com", "recruiting.adp.com", "myjobs.adp.com"], "none"),
  // join.com/companies/<employer>/…
  hosted("JOIN", ["join.com"], url => afterSegment(url, "companies"), true),
];

/** Site builders: a small company's careers page often lives at <employer>.<builder>. */
const SITE_BUILDERS: readonly JobPlatform[] = fromEntries(
  [
    "Notion:notion.site", "GitHub Pages:github.io", "Vercel:vercel.app", "Netlify:netlify.app", "Webflow:webflow.io",
    "Wix:wixsite.com", "WordPress:wordpress.com", "Framer:framer.website,framer.app", "Carrd:carrd.co", "Super:super.site",
    "Softr:softr.app", "Cloudflare Pages:pages.dev", "Firebase:web.app,firebaseapp.com", "Heroku:herokuapp.com",
    "Azure:azurewebsites.net", "Blogger:blogspot.com", "Weebly:weebly.com", "Squarespace:squarespace.com",
    "GoDaddy:godaddysites.com", "Canva:canva.site",
  ],
  "hosted",
  "subdomain",
);

const JOB_BOARDS: readonly JobPlatform[] = fromEntries(
  [
    "LinkedIn:linkedin.com", "Indeed:indeed.com", "Glassdoor:glassdoor.com", "Naukri:naukri.com", "Wellfound:wellfound.com,angel.co",
    "Monster:monster.com", "ZipRecruiter:ziprecruiter.com", "Dice:dice.com", "SimplyHired:simplyhired.com", "Talent.com:talent.com",
    "Jooble:jooble.org", "FlexJobs:flexjobs.com", "Jobstreet:jobstreet.com", "StepStone:stepstone.com", "SEEK:seek.com.au,seek.co.nz",
    "Bayt:bayt.com", "Adzuna:adzuna.com", "Lensa:lensa.com", "CareerBuilder:careerbuilder.com", "Snagajob:snagajob.com",
    "Cutshort:cutshort.io", "Instahyre:instahyre.com", "Hirist:hirist.com,hirist.tech", "TimesJobs:timesjobs.com", "Shine:shine.com",
    "foundit:foundit.in", "Internshala:internshala.com", "Unstop:unstop.com", "apna:apna.co", "iimjobs:iimjobs.com",
    "Welcome to the Jungle:welcometothejungle.com,otta.com", "Built In:builtin.com", "We Work Remotely:weworkremotely.com",
    "Remote OK:remoteok.com", "Work at a Startup:workatastartup.com",
  ],
  "board",
  "none",
);

/** Forms, documents and social posts: a job can be shared there, but the address says nothing about the employer. */
const OTHER_PAGES: readonly JobPlatform[] = fromEntries(
  [
    "Google Docs:docs.google.com", "Google Forms:forms.gle", "Google Drive:drive.google.com", "Google Sites:sites.google.com",
    "Microsoft Forms:forms.office.com,forms.microsoft.com", "Typeform:typeform.com", "Airtable:airtable.com", "Jotform:jotform.com",
    "Tally:tally.so", "Medium:medium.com", "Substack:substack.com", "X:x.com,twitter.com", "Facebook:facebook.com,fb.com",
    "Instagram:instagram.com", "Telegram:t.me,telegram.me", "WhatsApp:wa.me,whatsapp.com", "YouTube:youtube.com,youtu.be",
    "Reddit:reddit.com",
  ],
  "board",
  "none",
);

const PLATFORMS: readonly JobPlatform[] = [...APPLICATION_SYSTEMS, ...SITE_BUILDERS, ...JOB_BOARDS, ...OTHER_PAGES];

/** Boards that run one site per country (indeed.co.uk, glassdoor.co.in): matched on the name before the ending. */
const BOARD_BRANDS: Readonly<Record<string, string>> = {
  indeed: "Indeed",
  glassdoor: "Glassdoor",
  monster: "Monster",
  jobstreet: "Jobstreet",
  stepstone: "StepStone",
  adzuna: "Adzuna",
};

/** Link shorteners hide where a posting lives: the full address is needed. */
const SHORT_LINK_HOSTS: ReadonlySet<string> = new Set([
  "bit.ly", "bitly.com", "lnkd.in", "t.co", "tinyurl.com", "goo.gl", "rebrand.ly", "shorturl.at", "shorturl.asia", "cutt.ly",
  "tiny.cc", "ow.ly", "buff.ly", "is.gd", "rb.gy", "t.ly", "tr.ee", "linktr.ee", "lnk.bio",
]);

export function isShortLink(host: string): boolean {
  return SHORT_LINK_HOSTS.has(host);
}

const belongsTo = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);

/** Second-level endings a country puts before its own ("indeed.co.uk", "seek.com.au"). */
const SECOND_LEVEL = new Set(["co", "com", "org", "net", "ac", "gov", "edu"]);

/**
 * The registered name without its ending, when the host is "<name>.<ending>" or sits under it:
 * "glassdoor" for www.glassdoor.co.in, "linkedin" for in.linkedin.com. Only asked about names this
 * file knows, so it needs no public-suffix list: the labels after the name must be an ending
 * (one label, or a second-level ending and a two-letter country).
 */
export function brandOf(host: string, names: readonly string[]): string | null {
  const labels = host.toLowerCase().split(".");
  for (const name of names) {
    const at = labels.lastIndexOf(name);
    if (at < 0) continue;
    const ending = labels.slice(at + 1);
    const oneLabel = ending.length === 1 && /^[a-z]{2,24}$/.test(ending[0] ?? "");
    const twoLabels = ending.length === 2 && SECOND_LEVEL.has(ending[0] ?? "") && /^[a-z]{2}$/.test(ending[1] ?? "");
    if (oneLabel || twoLabels) return name;
  }
  return null;
}

/** The boards whose links are pointed at one posting before they are handed over. */
export const POINTED_BRANDS = ["linkedin", "indeed", "wellfound"] as const;

/**
 * The shared service a host belongs to, or null for a company's own site.
 * A per-country board (indeed.co.uk, glassdoor.co.in) is matched on its name before the ending.
 */
export function matchPlatform(url: URL, host: string): PlatformMatch | null {
  let best: { platform: JobPlatform; domain: string } | null = null;
  for (const platform of PLATFORMS) {
    for (const domain of platform.domains) {
      if (belongsTo(host, domain) && (best === null || domain.length > best.domain.length)) best = { platform, domain };
    }
  }

  if (best) {
    const { platform, domain } = best;
    // A vendor's own bare domain ("keka.com/careers") is that company's page, not a hosted employer.
    const vendorsOwnSite = platform.kind === "hosted" && host === domain && !platform.tenantOnApex && domain.split(".").length === 2;
    if (vendorsOwnSite) return null;
    const rule = platform.handle;
    const handle =
      rule === "none" ? null
      : rule === "path" ? handleFromPath(url)
      : rule === "subdomain" ? handleFromSubdomain(host, domain)
      : rule(url, host);
    return { platform, handle };
  }

  const brand = brandOf(host, Object.keys(BOARD_BRANDS));
  const boardName = brand ? BOARD_BRANDS[brand] : undefined;
  if (boardName) return { platform: { name: boardName, kind: "board", domains: [], handle: "none" }, handle: null };
  return null;
}
