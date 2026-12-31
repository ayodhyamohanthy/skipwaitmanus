// AGENT-READ-public-profile-drive-html (D-443, D-153, D-437, D-434): the HTML a plain fetch of /drive/<slug>
// receives, so search engines, AI assistants and agents that do not run our JavaScript read the drive's real
// public facts instead of the home page. The app still mounts over it for people. Pure: the Pages Function
// (functions/drive/[driveSlug].ts) supplies the shell and the live API answer, and tests call it directly.
import { companyIdentityOf } from "./companies";
import { publicReferralDriveSchema, type PublicReferralDrive, type PublicReferralDriveRole } from "./referralDrives";

const SITE = "https://skipwait.me";
const HTML_ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escapeHtml = (value: string): string => value.replace(/[&<>"']/g, character => HTML_ESCAPES[character] ?? character);
/** JSON inside <script> must not be able to close the tag. */
const safeJson = (value: unknown): string => JSON.stringify(value).replace(/</g, "\\u003c");
/** EMPLOYEE proof, never employer approval or endorsement (same sentence the page shows). */
export const ENDORSEMENT_NOTE = "The verified mark means a SkipWait employee verified their work email; it is not an employer endorsement.";

export function formatDriveDate(iso: string): string {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return "";
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}

export function referralDriveTitle(drive: PublicReferralDrive): string {
  return `Referral drive at ${companyIdentityOf(drive).name}`;
}

export function referralDriveDescription(drive: PublicReferralDrive): string {
  const name = companyIdentityOf(drive).name;
  return `Roles a verified employee is referring for at ${name}: ${drive.title}. Request a referral privately; your name and resume stay hidden until one accepts.`.slice(0, 300);
}

function provenanceLabel(role: PublicReferralDriveRole): string {
  return role.provenance === "career_portal_confirmed" ? "Career page" : "Shared by an employee";
}

function roleMarkup(role: PublicReferralDriveRole): string {
  const roleUrl = role.roleUrl;
  const request = roleUrl
    ? `<p><a href="/ask?jobUrl=${escapeHtml(encodeURIComponent(roleUrl))}">Request a referral for ${escapeHtml(role.title)}</a></p>`
    : "";
  return `<li><h3>${escapeHtml(role.title)}</h3><p>${escapeHtml(provenanceLabel(role))}</p>${request}</li>`;
}

export function referralDriveMarkup(drive: PublicReferralDrive): string {
  const identity = companyIdentityOf(drive);
  const name = escapeHtml(identity.name);
  const published = formatDriveDate(drive.publishedAt);
  const expires = formatDriveDate(drive.expiresAt);
  const roles = drive.roles;
  return `<main data-skipwait-snapshot="referral-drive">`
    + `<p>${escapeHtml(identity.mark)} · ${name}</p>`
    + `<h1>Get referred at a team that&#39;s hiring.</h1>`
    + `<p>Verified employee at ${name}</p>`
    + `<p>${escapeHtml(drive.title)}</p>`
    + `<p>${escapeHtml(drive.teamSummary)}</p>`
    + `<p>Published ${escapeHtml(published)} · Open for referrals until ${escapeHtml(expires)} · 30-day drive</p>`
    + `<h2>${roles.length === 1 ? "1 open role" : `${roles.length} open roles`}</h2>`
    + `<ul>${roles.map(roleMarkup).join("")}</ul>`
    + `<p>${escapeHtml(ENDORSEMENT_NOTE)}</p>`
    + `<p><a href="/explore">Explore companies</a></p>`
    + `</main>`;
}

export function referralDriveJsonLd(drive: PublicReferralDrive): Record<string, unknown>[] {
  const url = `${SITE}/drive/${encodeURIComponent(drive.slug)}`;
  const identity = companyIdentityOf(drive);
  return [
    {
      "@context": "https://schema.org",
      "@type": "WebPage",
      "@id": `${url}#webpage`,
      url,
      name: referralDriveTitle(drive),
      description: referralDriveDescription(drive),
      isPartOf: { "@id": `${SITE}/#website` },
      inLanguage: "en",
      about: { "@id": `${url}#company` },
      datePublished: drive.publishedAt,
      expires: drive.expiresAt,
    },
    { "@context": "https://schema.org", "@type": "Organization", "@id": `${url}#company`, name: identity.name, url: `https://${drive.companyDomain}` },
    {
      "@context": "https://schema.org",
      "@type": "ItemList",
      name: "Roles on this referral drive",
      numberOfItems: drive.roles.length,
      itemListElement: drive.roles.map(role => ({ "@type": "ListItem", position: role.position, name: role.title, ...(role.roleUrl ? { url: role.roleUrl } : {}) })),
    },
  ];
}

/**
 * Rewrite the pristine app shell for one public referral drive: title, description, canonical, share tags,
 * structured data and the readable body. Replacements use functions so a `$` in a title is never a substitution
 * pattern. Returns null when the drive is invalid or the shell is not the expected template, so the caller
 * serves today's page unchanged.
 */
export function renderReferralDrivePage(shell: string, drive: unknown): string | null {
  const parsed = publicReferralDriveSchema.safeParse(drive);
  if (!parsed.success) return null;
  if (!/<div id="root">\s*<\/div>/.test(shell) || !/<title>[^<]*<\/title>/.test(shell)) return null;
  const data = parsed.data;
  const url = `${SITE}/drive/${encodeURIComponent(data.slug)}`;
  const title = escapeHtml(`${referralDriveTitle(data)} — skipwait.me`);
  const description = escapeHtml(referralDriveDescription(data));
  return shell
    .replace(/<title>[^<]*<\/title>/, () => `<title>${title}</title>`)
    .replace(/<meta name="description" content="[^"]*"\s*\/?>/, () => `<meta name="description" content="${description}" />`)
    .replace(/<link rel="canonical" href="[^"]*"\s*\/?>/, () => `<link rel="canonical" href="${url}" />`)
    .replace(/<meta property="og:title" content="[^"]*"\s*\/?>/, () => `<meta property="og:title" content="${title}" />`)
    .replace(/<meta property="og:description" content="[^"]*"\s*\/?>/, () => `<meta property="og:description" content="${description}" />`)
    .replace(/<meta property="og:url" content="[^"]*"\s*\/?>/, () => `<meta property="og:url" content="${url}" />`)
    .replace(/<meta name="twitter:title" content="[^"]*"\s*\/?>/, () => `<meta name="twitter:title" content="${title}" />`)
    .replace(/<meta name="twitter:description" content="[^"]*"\s*\/?>/, () => `<meta name="twitter:description" content="${description}" />`)
    .replace(/<div id="root">\s*<\/div>/, () => `<div id="root">${referralDriveMarkup(data)}</div>`)
    .replace("</head>", () => `<script type="application/ld+json" data-skipwait-jsonld="prerender">${safeJson(referralDriveJsonLd(data))}</script></head>`);
}
