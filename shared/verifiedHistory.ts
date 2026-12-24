// VERIFIED-history (D-553, packet docs/plans/DESK-strategy.md): the person's verified work
// history and its opt-in share link. One strict contract for the owner view, the public view
// and the pure projection from D-057 continuity rows. The public payload carries only employer
// names and verified date ranges: no email, domain, person, colleagues, requests or outcomes.
import { z } from "zod";
import { companyDomainSchema } from "./companies";
import { SITE_ORIGIN } from "./publicRoutes";

export const VERIFIED_HISTORY_TOKEN_RE = /^[a-f0-9]{32}$/;
export const VERIFIED_HISTORY_MAX_ENTRIES = 50;
export const VERIFIED_HISTORY_EXPIRY_DAYS = [7, 30, 90] as const;
export const VERIFIED_HISTORY_DEFAULT_EXPIRY_DAYS = 30;
export const VERIFIED_HISTORY_OWNER_PATH = "/verified-history";
export const VERIFIED_HISTORY_PUBLIC_PREFIX = "/history/";
export const VERIFIED_HISTORY_PATHS = {
  me: "/api/verified-history/me",
  share: "/api/verified-history/share",
  revoke: "/api/verified-history/share/revoke",
  publicPrefix: "/api/verified-history/public",
} as const;

export const VERIFIED_HISTORY_ERRORS = [
  "sign_in_required", "account_unavailable", "no_verified_history", "invalid_input",
  "rate_limited", "not_available", "temporarily_unavailable",
] as const;
export type VerifiedHistoryErrorCode = (typeof VERIFIED_HISTORY_ERRORS)[number];

/** A public share token: 16 random bytes, lowercase hex. */
export function isVerifiedHistoryToken(value: unknown): value is string {
  return typeof value === "string" && VERIFIED_HISTORY_TOKEN_RE.test(value);
}

export function verifiedHistoryPublicPath(token: string): string {
  if (!isVerifiedHistoryToken(token)) throw new Error("Invalid verified history token");
  return `${VERIFIED_HISTORY_PUBLIC_PREFIX}${token}`;
}

export function verifiedHistoryUrl(token: string, origin: string = SITE_ORIGIN): string {
  return `${origin.replace(/\/+$/, "")}${verifiedHistoryPublicPath(token)}`;
}

const utcTimestampSchema = z.string().regex(/^[1-9]\d{3}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
  .refine(value => Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value, "Use an exact UTC timestamp");
const utcDaySchema = z.string().length(10).regex(/^[1-9]\d{3}-\d{2}-\d{2}$/)
  .refine(value => utcTimestampSchema.safeParse(`${value}T00:00:00.000Z`).success, "Use a real UTC day");

export const verifiedHistoryEntrySchema = z.strictObject({
  companyName: z.string().trim().min(1).max(160),
  verifiedFrom: utcDaySchema,
  verifiedUntil: utcDaySchema.nullable(),
}).refine(entry => entry.verifiedUntil === null || entry.verifiedUntil >= entry.verifiedFrom, {
  message: "verifiedUntil must not precede verifiedFrom",
});
export type VerifiedHistoryEntry = z.infer<typeof verifiedHistoryEntrySchema>;

export const VERIFIED_HISTORY_SHARE_STATUSES = ["none", "active", "expired", "revoked"] as const;
export const verifiedHistoryShareSchema = z.strictObject({
  status: z.enum(VERIFIED_HISTORY_SHARE_STATUSES),
  url: z.url().max(2048).nullable(),
  expiresAt: utcTimestampSchema.nullable(),
}).superRefine((share, ctx) => {
  const needsUrl = share.status === "active";
  const needsExpiry = share.status === "active" || share.status === "expired";
  if (needsUrl !== (share.url !== null)) ctx.addIssue({ code: "custom", message: "Only an active share has a URL" });
  if (needsExpiry !== (share.expiresAt !== null)) ctx.addIssue({ code: "custom", message: "Only an active or expired share has an expiry" });
});
export type VerifiedHistoryShare = z.infer<typeof verifiedHistoryShareSchema>;

export const verifiedHistoryMeSchema = z.strictObject({
  entries: z.array(verifiedHistoryEntrySchema).max(VERIFIED_HISTORY_MAX_ENTRIES),
  share: verifiedHistoryShareSchema,
});
export type VerifiedHistoryMe = z.infer<typeof verifiedHistoryMeSchema>;

export const verifiedHistoryPublicSchema = z.strictObject({
  entries: z.array(verifiedHistoryEntrySchema).max(VERIFIED_HISTORY_MAX_ENTRIES),
});
export type VerifiedHistoryPublic = z.infer<typeof verifiedHistoryPublicSchema>;

export const verifiedHistoryErrorSchema = z.strictObject({ error: z.enum(VERIFIED_HISTORY_ERRORS) });
export type VerifiedHistoryError = z.infer<typeof verifiedHistoryErrorSchema>;

export const verifiedHistoryExpiryDaysSchema = z.union([z.literal(7), z.literal(30), z.literal(90)]);
export type VerifiedHistoryExpiryDays = z.infer<typeof verifiedHistoryExpiryDaysSchema>;
export const verifiedHistoryShareCreateSchema = z.strictObject({
  expiresInDays: verifiedHistoryExpiryDaysSchema.default(VERIFIED_HISTORY_DEFAULT_EXPIRY_DAYS),
});
export type VerifiedHistoryShareCreate = z.infer<typeof verifiedHistoryShareCreateSchema>;
export const verifiedHistoryRevokeSchema = z.strictObject({});
export type VerifiedHistoryRevoke = z.infer<typeof verifiedHistoryRevokeSchema>;

export const VERIFIED_HISTORY_PRIVACY_LINE = "Only you can see this page. A share link shows only employer names and verified date ranges — never your email, colleagues, requests or outcomes.";
export const VERIFIED_HISTORY_LINK_RULE_LINE = "Off by default. A link expires and can be revoked at any time; revoking breaks it at once.";

const DAY_MS = 86_400_000;

/** The share link's exact expiry, supplied by the server clock (never a database clock). */
export function verifiedHistoryShareExpiry(now: Date, days: VerifiedHistoryExpiryDays): Date {
  const parsedDays = verifiedHistoryExpiryDaysSchema.parse(days);
  return new Date(now.getTime() + parsedDays * DAY_MS);
}

export type VerifiedHistoryStoredShare = {
  readonly token: string;
  readonly expiresAt: Date | string;
  readonly revokedAt: Date | string | null;
};

/** The owner's view of the one share link row, derived against one app-clock instant. */
export function verifiedHistoryShareView(share: VerifiedHistoryStoredShare | null, now: Date): VerifiedHistoryShare {
  if (share === null) return { status: "none", url: null, expiresAt: null };
  const expiry = share.expiresAt instanceof Date ? share.expiresAt : new Date(share.expiresAt);
  const expiryMs = expiry.getTime();
  if (!Number.isFinite(expiryMs)) return { status: "none", url: null, expiresAt: null };
  if (share.revokedAt !== null) return { status: "revoked", url: null, expiresAt: null };
  if (expiryMs <= now.getTime()) return { status: "expired", url: null, expiresAt: expiry.toISOString() };
  if (!isVerifiedHistoryToken(share.token)) return { status: "none", url: null, expiresAt: null };
  return { status: "active", url: verifiedHistoryUrl(share.token), expiresAt: expiry.toISOString() };
}

export type VerifiedHistoryEventInput = {
  readonly kind: "verified" | "moved" | "gap";
  readonly previousCompanyDomain: string | null;
  readonly nextCompanyDomain: string | null;
  readonly previousVerifiedAt: string | null;
  readonly verifiedAt: string | null;
  readonly endedAt: string | null;
  readonly createdAt: string;
};
export type VerifiedHistoryAliasInput = {
  readonly companyDomain: string;
  readonly verifiedAt: string;
  readonly retiredAt: string | null;
};
export type VerifiedHistoryProfileInput = {
  readonly companyDomain: string | null;
  readonly verifiedAt: string | null;
};
export type VerifiedHistoryComposerInput = {
  readonly events: readonly VerifiedHistoryEventInput[];
  readonly aliases: readonly VerifiedHistoryAliasInput[];
  readonly profile: VerifiedHistoryProfileInput;
};
export type VerifiedHistoryPeriod = {
  readonly companyDomain: string;
  readonly verifiedFrom: string;
  readonly verifiedUntil: string | null;
};

type Candidate = { readonly domain: string; readonly from: number; readonly until: number | null };

function resolveDomain(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const parsed = companyDomainSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

function parseTime(raw: unknown): number | null {
  if (raw instanceof Date) {
    const ms = raw.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof raw !== "string") return null;
  if (!utcTimestampSchema.safeParse(raw).success) return null;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? ms : null;
}

function candidate(domainRaw: unknown, fromRaw: unknown, untilRaw: unknown): Candidate | null {
  const domain = resolveDomain(domainRaw);
  if (domain === null) return null;
  const from = parseTime(fromRaw);
  if (from === null) return null;
  const hasUntil = untilRaw !== null && untilRaw !== undefined;
  const until = hasUntil ? parseTime(untilRaw) : null;
  if (hasUntil && until === null) return null;
  if (until !== null && until < from) return null;
  return { domain, from, until };
}

/** Read the continuity event stream as one open state at a time: each move closes the
 * previous employer's period and opens the next, and a gap closes it with nothing open. */
function eventPeriods(events: readonly VerifiedHistoryEventInput[]): Candidate[] {
  const closed: Candidate[] = [];
  let open: { readonly domain: string; readonly from: number } | null = null;
  for (const event of events) {
    if (!event || typeof event !== "object") continue;
    if (event.kind === "verified" || event.kind === "moved") {
      if (event.kind === "moved") {
        const previous = candidate(event.previousCompanyDomain, event.previousVerifiedAt, event.endedAt ?? event.createdAt);
        if (previous) closed.push(previous);
        else if (open) {
          const until = parseTime(event.endedAt ?? event.createdAt);
          if (until !== null && until >= open.from) closed.push({ domain: open.domain, from: open.from, until });
        }
      }
      const next = candidate(event.nextCompanyDomain, event.verifiedAt, null);
      open = next ? { domain: next.domain, from: next.from } : open;
    } else if (event.kind === "gap") {
      const previous = candidate(event.previousCompanyDomain, event.previousVerifiedAt, event.endedAt ?? event.createdAt);
      if (previous) closed.push(previous);
      else if (open) {
        const until = parseTime(event.endedAt ?? event.createdAt);
        if (until !== null && until >= open.from) closed.push({ domain: open.domain, from: open.from, until });
      }
      open = null;
    }
  }
  if (open) closed.push({ domain: open.domain, from: open.from, until: null });
  return closed;
}

/** Build the deduplicated, sorted proof periods from D-057 continuity rows, work-email
 * aliases and the current profile. Malformed rows are skipped; the public projection
 * never receives an email or domain. */
export function composeVerifiedHistory(input: VerifiedHistoryComposerInput): VerifiedHistoryPeriod[] {
  const events = input.events ?? [];
  const fromEvents = eventPeriods(events);
  const eventDomains = new Set(fromEvents.map(item => item.domain));
  const found: Candidate[] = [...fromEvents];
  for (const alias of input.aliases ?? []) {
    if (!alias || typeof alias !== "object") continue;
    const proof = candidate(alias.companyDomain, alias.verifiedAt, alias.retiredAt ?? null);
    if (!proof) continue;
    // A live alias for an employer the continuity record already closes is stale; events win.
    if (fromEvents.length > 0 && proof.until === null && eventDomains.has(proof.domain)) continue;
    found.push(proof);
  }
  // Events, when present, are the continuity record from the first proof onward. Without
  // them the legacy aliases and the profile's current work email are the proofs available.
  if (events.length === 0) {
    const current = candidate(input.profile?.companyDomain, input.profile?.verifiedAt, null);
    if (current) found.push(current);
  }

  const byDomain = new Map<string, Candidate[]>();
  for (const item of found) {
    const list = byDomain.get(item.domain) ?? [];
    list.push(item);
    byDomain.set(item.domain, list);
  }
  const merged: Candidate[] = [];
  for (const [domain, items] of Array.from(byDomain.entries())) {
    items.sort((left, right) => left.from - right.from || (left.until ?? Number.POSITIVE_INFINITY) - (right.until ?? Number.POSITIVE_INFINITY));
    let current = items[0];
    if (!current) continue;
    for (let index = 1; index < items.length; index += 1) {
      const next = items[index];
      if (!next) continue;
      if (current.until === null || next.from <= current.until) {
        current = {
          domain,
          from: current.from,
          until: current.until === null || next.until === null ? null : Math.max(current.until, next.until),
        };
      } else {
        merged.push(current);
        current = next;
      }
    }
    merged.push(current);
  }
  // Inconsistent rows never claim two current employers: the most recently verified stays
  // current and earlier open periods close at its start date.
  const open = merged.filter(item => item.until === null);
  if (open.length > 1) {
    open.sort((left, right) => right.from - left.from || (left.domain < right.domain ? -1 : left.domain > right.domain ? 1 : 0));
    const latest = open[0];
    if (latest) {
      for (const earlier of open.slice(1)) {
        const index = merged.indexOf(earlier);
        if (index >= 0) merged[index] = { ...earlier, until: Math.max(earlier.from, latest.from) };
      }
    }
  }
  merged.sort((left, right) => {
    const leftOpen = left.until === null ? 0 : 1;
    const rightOpen = right.until === null ? 0 : 1;
    if (leftOpen !== rightOpen) return leftOpen - rightOpen;
    if (left.from !== right.from) return right.from - left.from;
    const leftUntil = left.until ?? Number.POSITIVE_INFINITY;
    const rightUntil = right.until ?? Number.POSITIVE_INFINITY;
    if (leftUntil !== rightUntil) return rightUntil - leftUntil;
    return left.domain < right.domain ? -1 : left.domain > right.domain ? 1 : 0;
  });

  const periods: VerifiedHistoryPeriod[] = [];
  for (const item of merged.slice(0, VERIFIED_HISTORY_MAX_ENTRIES)) {
    const verifiedFrom = new Date(item.from).toISOString().slice(0, 10);
    const verifiedUntil = item.until === null ? null : new Date(item.until).toISOString().slice(0, 10);
    if (verifiedUntil !== null && verifiedUntil < verifiedFrom) continue;
    periods.push({ companyDomain: item.domain, verifiedFrom, verifiedUntil });
  }
  return periods;
}

/** Map periods to strict public entries using resolved company names (domain fallback). */
export function toVerifiedHistoryEntries(
  periods: readonly VerifiedHistoryPeriod[],
  names: ReadonlyMap<string, string> | Readonly<Record<string, string | undefined>>,
): VerifiedHistoryEntry[] {
  const entries: VerifiedHistoryEntry[] = [];
  for (const period of periods.slice(0, VERIFIED_HISTORY_MAX_ENTRIES)) {
    const raw = names instanceof Map ? names.get(period.companyDomain)
      : (names as Readonly<Record<string, string | undefined>>)[period.companyDomain];
    const fallback = period.companyDomain;
    const companyName = (typeof raw === "string" && raw.trim().length > 0 ? raw.trim() : fallback).slice(0, 160);
    const parsed = verifiedHistoryEntrySchema.safeParse({ companyName, verifiedFrom: period.verifiedFrom, verifiedUntil: period.verifiedUntil });
    if (parsed.success) entries.push(parsed.data);
  }
  return entries;
}

const MONTH_FORMAT = new Intl.DateTimeFormat("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });

export function verifiedHistoryMonthLabel(day: string): string {
  const date = new Date(`${day}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) ? MONTH_FORMAT.format(date) : day;
}

export function verifiedHistoryRangeLabel(entry: Pick<VerifiedHistoryEntry, "verifiedFrom" | "verifiedUntil">): string {
  const from = verifiedHistoryMonthLabel(entry.verifiedFrom);
  if (entry.verifiedUntil === null) return `${from} \u2013 present`;
  const until = verifiedHistoryMonthLabel(entry.verifiedUntil);
  return from === until ? from : `${from} \u2013 ${until}`;
}
