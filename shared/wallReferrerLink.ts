// WALL-referrer-link (D-568 (3)(c), (4)): one opt-in, revocable public link per referrer listing their
// open posts. Off by default; revoking breaks the link at once and a later opt-in gets a fresh token.
// The public page shows "a verified employee at <Company>" unless the referrer chose to show a first
// name, and carries no counts (the D-557 giving card is a separate opt-in row), no referrer id, no email,
// no seeker and no outcome. Nothing is posted for the referrer: the LinkedIn share line is their own
// words to copy, never submitted anywhere.
import { z } from "zod";
import { SITE_ORIGIN } from "./publicRoutes";

export const WALL_REFERRER_LINK_TOKEN_RE = /^[a-f0-9]{32}$/;
export const WALL_REFERRER_LINK_MAX_SHARE_LINE = 200;
export const WALL_REFERRER_LINK_MAX_POSTS = 25;
export const WALL_REFERRER_LINK_PATH_PREFIX = "/w/";

/** A public wall-link token: 16 random bytes, lowercase hex. */
export function isWallReferrerLinkToken(value: unknown): value is string {
  return typeof value === "string" && WALL_REFERRER_LINK_TOKEN_RE.test(value);
}

/** The public page path for one token. */
export function wallReferrerLinkPath(token: string): string {
  return `${WALL_REFERRER_LINK_PATH_PREFIX}${token}`;
}

/** The absolute public link shown to the referrer, from the canonical site origin. */
export function wallReferrerLinkUrl(token: string): string {
  return `${SITE_ORIGIN}${wallReferrerLinkPath(token)}`;
}

/** The default LinkedIn share line; the referrer edits it and copies it themselves. */
export function defaultWallReferrerShareLine(companyName: string): string {
  return `I refer for these roles at ${companyName}`;
}

function cleanLine(value: string): string {
  return value.replace(/[\r\n]+/g, " ").trim().slice(0, WALL_REFERRER_LINK_MAX_SHARE_LINE);
}

/** The referrer's public face: verified employee only, or their chosen first name. */
export function wallReferrerPoster(showFirstName: boolean, name: string | null | undefined) {
  const first = cleanLine(String(name ?? "")).split(/\s+/)[0] ?? "";
  if (showFirstName && first.length > 0) return { kind: "first_name" as const, firstName: first.slice(0, 80) };
  return { kind: "verified_employee" as const };
}

export const wallReferrerLinkPosterSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("verified_employee") }).strict(),
  z.object({ kind: z.literal("first_name"), firstName: z.string().trim().min(1).max(80) }).strict(),
]);

/** The referrer's own management view (private, signed in). */
export const wallReferrerLinkManageSchema = z
  .object({
    enabled: z.boolean(),
    url: z.string().url().nullable(),
    shareLine: z.string().max(WALL_REFERRER_LINK_MAX_SHARE_LINE),
    showFirstName: z.boolean(),
    companyName: z.string().trim().min(1).max(160).nullable(),
  })
  .strict();
export type WallReferrerLinkManage = z.infer<typeof wallReferrerLinkManageSchema>;

/** Enable / edit / disable request; the user always comes from the session, never the body. */
export const wallReferrerLinkUpdateSchema = z
  .object({
    enabled: z.boolean(),
    showFirstName: z.boolean().optional(),
    shareLine: z.string().trim().max(WALL_REFERRER_LINK_MAX_SHARE_LINE).optional(),
  })
  .strict();
export type WallReferrerLinkUpdate = z.infer<typeof wallReferrerLinkUpdateSchema>;

/** One open post on the public page: company, role, posting link, timestamp; never a seeker or outcome. */
export const wallReferrerLinkPostSchema = z
  .object({
    id: z.number().int().positive(),
    roleTitle: z.string().trim().min(1).max(180),
    location: z.string().trim().max(180).nullable(),
    targetRoleUrl: z.string().url().nullable(),
    postedAt: z.iso.datetime(),
    expiresAt: z.iso.datetime(),
    hasRules: z.boolean(),
  })
  .strict();
export type WallReferrerLinkPost = z.infer<typeof wallReferrerLinkPostSchema>;

/** The public JSON a plain curl reads (D-443): no counts unless a giving card is opted in, never an identity. */
export const wallReferrerLinkPublicSchema = z
  .object({
    companyName: z.string().trim().min(1).max(160),
    poster: wallReferrerLinkPosterSchema,
    posts: z.array(wallReferrerLinkPostSchema).max(WALL_REFERRER_LINK_MAX_POSTS),
  })
  .strict();
export type WallReferrerLinkPublic = z.infer<typeof wallReferrerLinkPublicSchema>;
