// AGENT-READ-public-profile-drive-html (D-443, D-153, D-437, D-434): the HTML a plain fetch of /p/<handle> receives,
// so search engines, AI assistants and agents that do not run our JavaScript read the profile's real public facts
// instead of the home page. The app still mounts over it for people. Pure: the Pages Function
// (functions/p/[handle].ts) supplies the shell and the live API answer, and tests call it directly.
import { z } from "zod";

/** Same handle rule as server/db.ts normalizeProfileHandle (lowercase slug; reserved words fall through the API 404). */
export const PUBLIC_PROFILE_HANDLE = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;

const SITE = "https://skipwait.me";
const HTML_ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escapeHtml = (value: string): string => value.replace(/[&<>"']/g, character => HTML_ESCAPES[character] ?? character);
/** JSON inside <script> must not be able to close the tag. */
const safeJson = (value: unknown): string => JSON.stringify(value).replace(/</g, "\\u003c");

const WORK_KIND_LABELS: Readonly<Record<string, string>> = {
  case_study: "Case study",
  project: "Project",
  article: "Article",
  code: "Code",
  other: "Other",
};

/** Only public HTTPS links become anchors; anything else prints as text, never as a live href. */
function httpsUrl(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? "";
  return /^https:\/\//.test(trimmed) ? trimmed : null;
}

const workItemSchema = z.object({
  title: z.string().trim().min(1).max(300),
  kind: z.string().trim().max(60).optional().default("other"),
  source: z.string().max(160).nullish(),
  url: z.string().max(2048).nullish(),
  pinned: z.boolean().optional().default(false),
  visibleOnProfile: z.boolean().optional().default(false),
});

/** Only the public profile fields the page states; private profiles and extra API fields are refused or ignored. */
export const publicProfilePageProfileSchema = z.object({
  visible: z.literal(true),
  visibility: z.enum(["public", "link"]),
  displayName: z.string().max(200).nullish(),
  headline: z.string().max(2000).nullish(),
  location: z.string().max(200).nullish(),
  openTo: z.array(z.string().max(60)).max(20).nullish(),
  company: z.string().max(200).nullish(),
  verifiedWork: z.object({ domain: z.string().max(253).nullish(), verifiedAt: z.string().max(64) }).nullish(),
  handle: z.string().regex(PUBLIC_PROFILE_HANDLE),
  workItems: z.array(z.unknown()).max(200).optional().transform(items => (items ?? []).flatMap(item => {
    const parsed = workItemSchema.safeParse(item);
    return parsed.success && parsed.data.visibleOnProfile ? [parsed.data] : [];
  })),
});
export type PublicProfilePageProfile = z.infer<typeof publicProfilePageProfileSchema>;

function displayNameOf(profile: PublicProfilePageProfile): string {
  return profile.displayName?.trim() || "this person";
}

export function publicProfilePageTitle(profile: PublicProfilePageProfile): string {
  return `See ${displayNameOf(profile)}'s work.`;
}

export function publicProfilePageDescription(profile: PublicProfilePageProfile): string {
  const name = profile.displayName?.trim();
  const headline = profile.headline?.trim();
  const parts = [`See ${name || "this person"}'s work on skipwait.me${headline ? `: ${headline}` : ""}`];
  const verified = profile.verifiedWork;
  if (verified) parts.push(verified.domain?.trim() ? `Verified at ${verified.domain.trim()} via work email.` : "Work email verified.");
  const location = profile.location?.trim();
  if (location) parts.push(`Based in ${location}.`);
  return parts.join(" ").slice(0, 300);
}

export function publicProfileMarkup(profile: PublicProfilePageProfile): string {
  const name = displayNameOf(profile);
  const headline = profile.headline?.trim();
  const company = profile.company?.trim();
  const location = profile.location?.trim();
  const facts = [company, location].filter((value): value is string => !!value).map(escapeHtml).join(" · ");
  const openTo = (profile.openTo ?? []).map(role => role.trim()).filter(Boolean);
  const verified = profile.verifiedWork;
  const verifiedText = verified
    ? verified.domain?.trim() ? `Verified at ${verified.domain.trim()} via work email` : "Work email verified"
    : "";
  const items = profile.workItems;
  const workHtml = items.length === 0
    ? `<p>No work shared yet.</p>`
    : `<ul>${items.map(item => {
      const meta = [WORK_KIND_LABELS[item.kind] ?? item.kind];
      if (item.source?.trim()) meta.push(`from ${item.source.trim()}`);
      if (item.pinned) meta.push("Pinned");
      const link = httpsUrl(item.url);
      const title = link ? `<a href="${escapeHtml(link)}" rel="nofollow noopener">${escapeHtml(item.title)}</a>` : escapeHtml(item.title);
      return `<li><p>${escapeHtml(meta.join(" · "))}</p><h3>${title}</h3></li>`;
    }).join("")}</ul>`;
  return `<main data-skipwait-snapshot="public-profile"><nav aria-label="Breadcrumb"><a href="/">skipwait.me</a> › ${escapeHtml(name)}</nav>`
    + `<h1>${escapeHtml(publicProfilePageTitle(profile))}</h1>`
    + (headline ? `<p>${escapeHtml(headline)}</p>` : "")
    + (facts ? `<p>${facts}</p>` : "")
    + (verifiedText ? `<p>${escapeHtml(verifiedText)}</p>` : "")
    + (openTo.length > 0 ? `<ul>${openTo.map(role => `<li>Open to: ${escapeHtml(role)}</li>`).join("")}</ul>` : "")
    + `<h2>Work</h2>${workHtml}`
    + `<p>No feed. No followers. No likes. Just work. · <a href="/">Make your own on skipwait.me</a></p>`
    + `<p><a href="/explore">Explore companies</a></p>`
    + `</main>`;
}

export function publicProfileJsonLd(profile: PublicProfilePageProfile): Record<string, unknown>[] {
  const url = `${SITE}/p/${encodeURIComponent(profile.handle)}`;
  const person: Record<string, unknown> = { "@context": "https://schema.org", "@type": "Person", "@id": `${url}#person`, url };
  const name = profile.displayName?.trim();
  if (name) person.name = name;
  const headline = profile.headline?.trim();
  if (headline) person.description = headline;
  const location = profile.location?.trim();
  if (location) person.homeLocation = { "@type": "Place", name: location };
  const company = profile.company?.trim();
  if (company) person.worksFor = { "@type": "Organization", name: company };
  const links = profile.workItems.map(item => httpsUrl(item.url)).filter((value): value is string => value !== null);
  if (links.length > 0) person.sameAs = links;
  const page = {
    "@context": "https://schema.org",
    "@type": "ProfilePage",
    "@id": `${url}#webpage`,
    url,
    name: publicProfilePageTitle(profile),
    description: publicProfilePageDescription(profile),
    isPartOf: { "@id": `${SITE}/#website` },
    inLanguage: "en",
    mainEntity: { "@id": `${url}#person` },
  };
  return [page, person];
}

/**
 * Rewrite the pristine app shell for one public profile: title, description, canonical, share tags, structured
 * data and the readable body. Replacements use functions so a `$` in a name is never a substitution pattern.
 * Returns null when the profile is private/malformed or the shell is not the expected template, so the caller
 * serves today's page unchanged.
 */
export function renderPublicProfilePage(shell: string, profile: unknown): string | null {
  const parsed = publicProfilePageProfileSchema.safeParse(profile);
  if (!parsed.success) return null;
  if (!/<div id="root">\s*<\/div>/.test(shell) || !/<title>[^<]*<\/title>/.test(shell)) return null;
  const data = parsed.data;
  const url = `${SITE}/p/${encodeURIComponent(data.handle)}`;
  const title = escapeHtml(`${publicProfilePageTitle(data)} — skipwait.me`);
  const description = escapeHtml(publicProfilePageDescription(data));
  return shell
    .replace(/<title>[^<]*<\/title>/, () => `<title>${title}</title>`)
    .replace(/<meta name="description" content="[^"]*"\s*\/?>/, () => `<meta name="description" content="${description}" />`)
    .replace(/<link rel="canonical" href="[^"]*"\s*\/?>/, () => `<link rel="canonical" href="${url}" />`)
    .replace(/<meta property="og:title" content="[^"]*"\s*\/?>/, () => `<meta property="og:title" content="${title}" />`)
    .replace(/<meta property="og:description" content="[^"]*"\s*\/?>/, () => `<meta property="og:description" content="${description}" />`)
    .replace(/<meta property="og:url" content="[^"]*"\s*\/?>/, () => `<meta property="og:url" content="${url}" />`)
    .replace(/<meta name="twitter:title" content="[^"]*"\s*\/?>/, () => `<meta name="twitter:title" content="${title}" />`)
    .replace(/<meta name="twitter:description" content="[^"]*"\s*\/?>/, () => `<meta name="twitter:description" content="${description}" />`)
    .replace(/<div id="root">\s*<\/div>/, () => `<div id="root">${publicProfileMarkup(data)}</div>`)
    .replace("</head>", () => `<script type="application/ld+json" data-skipwait-jsonld="prerender">${safeJson(publicProfileJsonLd(data))}</script></head>`);
}
