import { z } from "zod";
import { ASK_INVITE_TOKEN_PATTERN } from "./askInvites";
import { isSafeFastTrackAlias } from "./requestInboxLink";

// UNFURL-invite-release (D-475): released on after the build and proof gates; false is the rollback.
export const INVITE_UNFURL_ENABLED = true;
export const INVITE_UNFURL_PATH = "/api/invite-unfurl";
export const INVITE_UNFURL_LIMIT = 60;
export const INVITE_UNFURL_WINDOW_MS = 60_000;

const companySlugSchema = z.string().regex(/^[a-z0-9-]{1,48}$/);
/** The API's own opaque share-card token shape (server isOpaqueShareToken); a share card carries no company slug. */
export const SHARE_CARD_TOKEN_PATTERN = /^[a-zA-Z0-9-]{16,64}$/;
export const inviteUnfurlRequestSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("refer"), companySlug: companySlugSchema, vanityAlias: z.string().max(30).refine(isSafeFastTrackAlias) }),
  z.strictObject({ kind: z.literal("fast"), linkCode: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/) }),
  z.strictObject({ kind: z.literal("invite"), token: z.string().regex(ASK_INVITE_TOKEN_PATTERN) }),
  z.strictObject({ kind: z.literal("share"), token: z.string().regex(SHARE_CARD_TOKEN_PATTERN) }),
]);
export type InviteUnfurlRequest = z.infer<typeof inviteUnfurlRequestSchema>;
export type InviteUnfurlKind = InviteUnfurlRequest["kind"];

export const inviteUnfurlCompanySchema = z.strictObject({
  /** A directory company's slug; absent for a share card, whose public payload carries only the domain. */
  slug: companySlugSchema.optional(),
  name: z.string().trim().min(1).max(160).regex(/^[^\u0000-\u001f\u007f]+$/),
});
export type InviteUnfurlCompany = z.infer<typeof inviteUnfurlCompanySchema>;
export const inviteUnfurlResponseSchema = z.discriminatedUnion("available", [
  z.strictObject({ available: z.literal(true), company: inviteUnfurlCompanySchema }),
  z.strictObject({ available: z.literal(false), company: z.null() }),
]);
export type InviteUnfurlResponse = z.infer<typeof inviteUnfurlResponseSchema>;
export const INVITE_UNFURL_UNAVAILABLE: InviteUnfurlResponse = { available: false, company: null };

export function inviteUnfurlPath(link: InviteUnfurlRequest): string {
  switch (link.kind) {
    case "refer": return `/refer/${encodeURIComponent(link.companySlug)}/${encodeURIComponent(link.vanityAlias)}`;
    case "fast": return `/fast/${encodeURIComponent(link.linkCode)}`;
    case "invite": return `/r/${encodeURIComponent(link.token)}`;
    case "share": return `/share-card/${encodeURIComponent(link.token)}`;
  }
}

const escapeHtml = (value: string): string => value.replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character] ?? character);

/** Only the public company reaches the head. The app and its existing request flow stay intact. */
export function renderInviteUnfurlHtml(shell: string, link: InviteUnfurlRequest, metadata: InviteUnfurlResponse): string | null {
  const descriptor = inviteUnfurlRequestSchema.safeParse(link);
  const parsed = inviteUnfurlResponseSchema.safeParse(metadata);
  if (!descriptor.success || !parsed.success || !/<head\b[^>]*>/i.test(shell) || !/<\/head>/i.test(shell) || !/<div id="root">\s*<\/div>/.test(shell)) return null;
  const company = parsed.data.available ? parsed.data.company : null;
  const title = company
    ? link.kind === "invite"
      ? `Review a referral request at ${company.name} — skipwait.me`
      : link.kind === "share"
        ? `Referral accepted at ${company.name} — skipwait.me`
        : `Request a referral at ${company.name} — skipwait.me`
    : "Private referral link — skipwait.me";
  const description = company
    ? link.kind === "invite"
      ? `A private referral request at ${company.name}. Verify your work email to review it. Names and resumes stay private until acceptance.`
      : link.kind === "share"
        ? `A private referral request was accepted at ${company.name}. Shared voluntarily. No hiring outcome is implied.`
        : `A verified employee link for ${company.name}. Your name and resume stay private until an employee accepts. No referral is guaranteed.`
    : "Open this private referral link on skipwait.me. No personal or request details are shown in this preview.";
  const url = `https://skipwait.me${inviteUnfurlPath(descriptor.data)}`;
  const safeTitle = escapeHtml(title);
  const safeDescription = escapeHtml(description);
  const tags = `<title>${safeTitle}</title>\n`
    + `<meta name="description" content="${safeDescription}" />\n`
    + `<meta name="robots" content="noindex, nofollow, noarchive" />\n`
    + `<link rel="canonical" href="${url}" />\n`
    + `<meta property="og:title" content="${safeTitle}" />\n`
    + `<meta property="og:description" content="${safeDescription}" />\n`
    + `<meta property="og:url" content="${url}" />\n`
    + `<meta name="twitter:title" content="${safeTitle}" />\n`
    + `<meta name="twitter:description" content="${safeDescription}" />\n`;
  return shell
    .replace(/<title\b[^>]*>[\s\S]*?<\/title>/gi, "")
    .replace(/<meta\b[^>]*(?:name|property)\s*=\s*["'](?:description|robots|og:(?:title|description|url)|twitter:(?:title|description))["'][^>]*>/gi, "")
    .replace(/<link\b[^>]*rel\s*=\s*["']canonical["'][^>]*>/gi, "")
    .replace(/<\/head>/i, () => `${tags}</head>`);
}
