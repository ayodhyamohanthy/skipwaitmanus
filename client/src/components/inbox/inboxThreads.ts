// Inbox data boundary: parses the live seeker (/mine) and referrer (/inbox)
// request lists and derives kit v4 inbox rows from them. Pure functions only,
// so the identity rules (seeker hidden until accept) are unit-testable.
import { ASK_LEVEL_COST_CLIENT } from "@/lib/goalFlags";
import { addCreditPhrase } from "@shared/moneyCopy";
import { z } from "zod";
import { getJobSeekerReferralState, isPostApprovalReferralStatus, referralStatuses, referralStatusLabels, type ReferralStatus } from "@shared/referral";
import { companyIdentityFieldsSchema, companyIdentityOf, type CompanyIdentity, type CompanyIdentitySource } from "@shared/companies";
import { readApiJson } from "@/lib/apiResponse";
import { earlyOrRequest } from "@/lib/requestsPrefetch";
import { referrerFetch } from "@/lib/referrerNetworkCopy";
import { takePrefetchedQueue } from "@/lib/queuePrefetch";
import { isVerifiedReferrer, referrerAccessResponseSchema } from "@shared/referrerAccess";
import { setPrefetchHint } from "@/components/referrer-home/referrerApi";

const timestamp = z.union([z.string(), z.date()]).transform(value => (typeof value === "string" ? value : value.toISOString()));

const askingRowSchema = z.object({
  id: z.number().int().positive(),
  title: z.string().nullish(),
  companyDomain: z.string().min(1),
  ...companyIdentityFieldsSchema.shape,
  status: z.enum(referralStatuses),
  referrerId: z.number().int().nullable().optional().transform(value => value ?? null),
  queueStatus: z.enum(["available_for_review", "waiting_for_coverage", "held_for_credit"]).nullish(),
  referrerMessage: z.string().nullish(),
  passedAt: z.union([z.string(), z.date()]).nullish(),
  unreadMessageCount: z.number().int().nonnegative().optional().transform(value => value ?? 0),
  updatedAt: timestamp,
});

const referringRowSchema = z.object({
  id: z.number().int().positive(),
  companyDomain: z.string().min(1),
  ...companyIdentityFieldsSchema.shape,
  status: z.enum(referralStatuses),
  unreadMessageCount: z.number().int().nonnegative().optional().transform(value => value ?? 0),
  updatedAt: timestamp,
  jobTitle: z.string().nullish(),
});

export const askingListSchema = z.object({ requests: z.array(askingRowSchema) });
export const referringListSchema = z.object({ requests: z.array(referringRowSchema) });

export type AskingRow = z.infer<typeof askingRowSchema>;
export type ReferringRow = z.infer<typeof referringRowSchema>;
export type InboxSide = "asking" | "referring";
export type KitStatus = "Requested" | "Accepted" | "Referred" | "Interviewing" | "Offer" | "Closed" | "Expired" | "Declined" | "Withdrawn";
/** verified: counterpart is a verified employee; hidden: seeker not yet revealed; shared: seeker revealed after accept. */
export type CounterpartIdentity = "verified" | "hidden" | "shared";

export type InboxThread = {
  readonly key: string;
  readonly side: InboxSide;
  readonly href: string;
  readonly mark: string;
  readonly companyName: string;
  readonly who: string;
  readonly identity: CounterpartIdentity;
  readonly role: string;
  readonly note: string;
  readonly pill: KitStatus;
  readonly unread: number;
  readonly highlight: boolean;
  readonly updatedAt: string;
};

const KIT_STATUS: Record<ReferralStatus, KitStatus> = {
  pending: "Requested",
  approved: "Accepted",
  intro_made: "Referred",
  interview: "Interviewing",
  offer: "Offer",
  closed: "Closed",
  declined: "Declined",
  withdrawn: "Withdrawn",
};

export function kitStatusFor(status: ReferralStatus): KitStatus {
  return KIT_STATUS[status];
}

/** The server's directory name and initials for the row; the raw domain otherwise. */
export function companyIdentity(row: CompanyIdentitySource): CompanyIdentity {
  return companyIdentityOf(row);
}

function unreadNote(count: number) {
  return `${count} new message${count === 1 ? "" : "s"}`;
}

/**
 * An unclaimed ask that lapses is closed by the server's expiry path (the only
 * way to reach "closed" without a referrer), so it reads as Expired, matching
 * the Requests and Thread screens.
 */
export function askingStatus(row: Pick<AskingRow, "status" | "referrerId">): KitStatus {
  return row.status === "closed" && row.referrerId === null ? "Expired" : kitStatusFor(row.status);
}

export function askingThread(row: AskingRow): InboxThread {
  const company = companyIdentity(row);
  const pending = row.status === "pending";
  const pill = askingStatus(row);
  const note = row.unreadMessageCount > 0
    ? unreadNote(row.unreadMessageCount)
    : pill === "Expired"
      ? "This request expired."
      : !pending && row.referrerMessage
        ? row.referrerMessage
        : pending
          ? row.passedAt ? "A verified employee passed; open to other employees" : row.queueStatus === "waiting_for_coverage" ? "Waiting for coverage" : row.queueStatus === "held_for_credit" ? `${addCreditPhrase(ASK_LEVEL_COST_CLIENT)} to send it` : row.queueStatus === "available_for_review" ? "Available for review" : "Waiting for a referrer to accept"
          : getJobSeekerReferralState({ status: row.status, referrerId: row.referrerId }).label;
  return {
    key: `asking-${row.id}`,
    side: "asking",
    href: `/conversation/${row.id}`,
    mark: company.mark,
    companyName: company.name,
    // The referrer's name is not part of the seeker list payload; before
    // accept the referrer stays anonymous by design.
    who: row.referrerId !== null && isPostApprovalReferralStatus(row.status) ? `Your referrer · ${company.name}` : `Someone at ${company.name}`,
    identity: "verified",
    role: row.title?.trim() || "Referral request",
    note,
    pill,
    unread: row.unreadMessageCount,
    highlight: row.unreadMessageCount > 0,
    updatedAt: row.updatedAt,
  };
}

export function referringThread(row: ReferringRow): InboxThread {
  const company = companyIdentity(row);
  const pending = row.status === "pending";
  const revealed = isPostApprovalReferralStatus(row.status);
  const note = row.unreadMessageCount > 0
    ? unreadNote(row.unreadMessageCount)
    : pending ? (row.jobTitle?.trim() ? `${row.jobTitle.trim()} · New ask for you to review` : "New ask for you to review") : referralStatusLabels[row.status];
  return {
    key: `referring-${row.id}`,
    side: "referring",
    href: `/conversation/${row.id}?from=inbox`,
    mark: company.mark,
    companyName: company.name,
    // Never reveal the seeker before accept; the list payload carries no
    // seeker identity either way.
    who: revealed ? "Seeker · identity shared" : "Seeker · identity hidden",
    identity: revealed ? "shared" : "hidden",
    role: company.name,
    note,
    pill: kitStatusFor(row.status),
    unread: row.unreadMessageCount,
    highlight: row.unreadMessageCount > 0 || pending,
    updatedAt: row.updatedAt,
  };
}

export function buildInboxThreads(asking: readonly AskingRow[], referring: readonly ReferringRow[]): InboxThread[] {
  const seen = new Set<number>();
  const uniqueReferring = referring.filter(row => (seen.has(row.id) ? false : (seen.add(row.id), true)));
  const time = (value: string) => { const ms = new Date(value).getTime(); return Number.isNaN(ms) ? 0 : ms; };
  return [...asking.map(askingThread), ...uniqueReferring.map(referringThread)].sort((a, b) => time(b.updatedAt) - time(a.updatedAt));
}

export function filterInboxThreads(threads: readonly InboxThread[], side: "all" | InboxSide, query: string): InboxThread[] {
  const q = query.trim().toLowerCase();
  return threads.filter(thread => (side === "all" || thread.side === side) && (!q || `${thread.companyName} ${thread.who} ${thread.role} ${thread.note}`.toLowerCase().includes(q)));
}

export function timeAgo(value: string, nowMs: number = Date.now()) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const minutes = Math.max(0, Math.floor((nowMs - date.getTime()) / 60000));
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}

type TokenSource = () => Promise<string | null>;

/** PERF-phone-budget-2500-next: the seeker's own list started by sw-prefetch.js on /inbox, taken once. */
function takePrefetchedInboxMine(): Promise<Response | null> | null {
  const holder = globalThis as unknown as { __swInboxMine?: { at: number; response: Promise<Response> } };
  const early = holder.__swInboxMine;
  if (!early) return null;
  holder.__swInboxMine = undefined;
  if (Date.now() - early.at > 30_000) return null;
  return early.response.catch(() => null);
}

async function getList<T>(path: string, getToken: TokenSource, schema: z.ZodType<T>, fallback: string, early?: Promise<Response | null> | null): Promise<T> {
  const token = await getToken();
  // REFER-inbox-impact-net: a dropped connection (the early read or this one) reads in plain words, never the browser's raw text.
  const response = await referrerFetch(() => earlyOrRequest(token ? null : early ?? null, () => fetch(path, { credentials: "include", headers: token ? { Authorization: `Bearer ${token}` } : {} })), fallback);
  const payload = await readApiJson<Record<string, unknown>>(response, fallback);
  if (!response.ok) throw new Error(typeof payload.error === "string" ? payload.error : fallback);
  const parsed = schema.safeParse(payload);
  if (!parsed.success) throw new Error(fallback);
  return parsed.data;
}

export async function fetchAskingRows(getToken: TokenSource): Promise<AskingRow[]> {
  return (await getList("/api/company-referrals/mine", getToken, askingListSchema, "We could not load your referral requests", takePrefetchedInboxMine())).requests;
}

/** New asks (the review queue), the pending asks you saved, and decided ones you handled. */
export async function fetchReferringRows(getToken: TokenSource): Promise<{ fresh: ReferringRow[]; completed: ReferringRow[]; saved: ReferringRow[] }> {
  const fallback = "We could not load your referrer conversations";
  const [fresh, completed, saved] = await Promise.all([
    getList("/api/company-referrals/inbox?scope=new", getToken, referringListSchema, fallback),
    getList("/api/company-referrals/inbox?scope=completed", getToken, referringListSchema, fallback),
    getList("/api/company-referrals/inbox?scope=saved", getToken, referringListSchema, fallback),
  ]);
  return { fresh: fresh.requests, completed: completed.requests, saved: saved.requests };
}

/** REFER-inbox-saved-ask: the pending asks the referrer saved (scope=saved), read directly when the bundle lacks them. */
async function fetchSavedRows(getToken: TokenSource): Promise<ReferringRow[]> {
  return (await getList("/api/company-referrals/inbox?scope=saved", getToken, referringListSchema, "We could not load your referrer conversations")).requests;
}

const referringBundleSchema = z.object({
  access: referrerAccessResponseSchema,
  inboxNew: referringListSchema.nullable(),
  // REFER-inbox-saved-ask: the pending asks the referrer saved. The home bundle carries the section; the early
  // access?inbox=1 bundle does not, so an absent or failed section is read from the saved scope, never as empty.
  inboxSaved: referringListSchema.nullish(),
  inboxCompleted: referringListSchema.nullable(),
});

/**
 * BUG-2077: the same two lists in one call that also carries the server's verified-referrer verdict, so the inbox can ask
 * for them alongside the access check instead of after it. The server reads no inbox for an unverified account, which
 * gets no rows here; a list the bundle could not load falls back to the separate reads.
 */
export async function fetchReferringRowsWithVerdict(getToken: TokenSource): Promise<{ fresh: ReferringRow[]; completed: ReferringRow[]; saved: ReferringRow[] }> {
  const started = await startedInboxBundle(getToken, true);
  if (!started) {
    // PERF-phone-budget-2500-next: /inbox starts the two list reads with the HTML beside the access check, so
    // the inbox does not wait for the bundle's server-side access-then-lists order.
    const earlyFresh = takePrefetchedQueue("fresh");
    const earlyCompleted = takePrefetchedQueue("completed");
    const earlySaved = takePrefetchedQueue("saved");
    if (earlyFresh || earlyCompleted || earlySaved) {
      const fallback = "We could not load your referrer conversations";
      const [fresh, completed, saved] = await Promise.all([
        getList("/api/company-referrals/inbox?scope=new", getToken, referringListSchema, fallback, earlyFresh),
        getList("/api/company-referrals/inbox?scope=completed", getToken, referringListSchema, fallback, earlyCompleted),
        getList("/api/company-referrals/inbox?scope=saved", getToken, referringListSchema, fallback, earlySaved),
      ]);
      return { fresh: fresh.requests, completed: completed.requests, saved: saved.requests };
    }
  }
  const bundle = started ?? await getList("/api/referrer/home-bundle?parts=inbox", getToken, referringBundleSchema, "We could not load your referrer conversations");
  if (!isVerifiedReferrer(bundle.access)) return { fresh: [], completed: [], saved: [] };
  setPrefetchHint(true);
  if (!bundle.inboxNew || !bundle.inboxCompleted) return fetchReferringRows(getToken);
  const saved = bundle.inboxSaved ? bundle.inboxSaved.requests : await fetchSavedRows(getToken);
  return { fresh: bundle.inboxNew.requests, completed: bundle.inboxCompleted.requests, saved };
}

type ReferringBundle = z.infer<typeof referringBundleSchema>;
/** How long the bundle index.html started at page load stays usable; the referrer home uses the same 15 s. */
export const INBOX_PREFETCH_MAX_AGE_MS = 15_000;
/** BUG-2975: how long the verdict check waits for a pending page-load bundle before letting the access check answer. */
const PEEK_BUNDLE_GRACE_MS = 1000;
const REFERRER_BUNDLE_FALLBACK = "We could not load your referrer conversations";
type StartedInbox = { at: number; bundle: Promise<ReferringBundle | null>; rowsTaken: boolean; settled: boolean; value: ReferringBundle | null };
let started: StartedInbox | undefined;

/** The early promise's answer if it settles within the grace; null while it is still pending. */
async function settledSoon<T>(promise: Promise<T>, graceMs: number): Promise<{ value: T } | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise.then(value => ({ value })),
      new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), graceMs); }),
    ]);
  } finally { if (timer !== undefined) clearTimeout(timer); }
}

/**
 * BUG-2178: index.html starts `/api/referrer/home-bundle?parts=inbox` at page load in a browser that loaded a referrer
 * bundle before (the home hint), or right after an early access check says a verified, code-free referrer on a device
 * where someone signed in, so the inbox need not wait for the app, sign-in and the access check one after another.
 * Only a cookie-only session uses it (no WorkOS token): its cookie is the identity every other inbox read sends. The rows
 * read it once, so a later refetch asks the server; the access verdict may read it too. Null means "ask normally".
 * BUG-2975: when the rows are needed and the page-load request is still unanswered, the inbox asks the server directly
 * and uses whichever answer arrives first, so a stalled early request never holds the inbox.
 */
async function startedInboxBundle(getToken: TokenSource, forRows: boolean): Promise<ReferringBundle | null> {
  const holder = globalThis as unknown as { __swInboxBundle?: { at: number; response: Promise<Response | null> } };
  const fresh = holder.__swInboxBundle;
  if (fresh) {
    holder.__swInboxBundle = undefined;
    const record: StartedInbox = { at: fresh.at, bundle: Promise.resolve(null), rowsTaken: false, settled: false, value: null };
    record.bundle = readStartedInboxBundle(fresh.response).then(value => { record.settled = true; record.value = value; return value; });
    started = record;
  }
  const current = started;
  if (!current || (forRows && current.rowsTaken) || Date.now() - current.at > INBOX_PREFETCH_MAX_AGE_MS) return null;
  if (forRows) current.rowsTaken = true;
  if ((await getToken()) !== null) return null;
  if (!forRows) {
    const early = await settledSoon(current.bundle, PEEK_BUNDLE_GRACE_MS);
    return early ? early.value : null;
  }
  const immediate = await settledSoon(current.bundle, 0);
  if (immediate) return immediate.value;
  const direct = getList("/api/referrer/home-bundle?parts=inbox", getToken, referringBundleSchema, REFERRER_BUNDLE_FALLBACK);
  const first = await Promise.race([
    current.bundle.then(value => value ? { ok: true as const, value } : { ok: false as const, empty: true }),
    direct.then(value => ({ ok: true as const, value }), error => ({ ok: false as const, error })),
  ]);
  if (first.ok) return first.value;
  if ("error" in first) {
    if (current.settled) { if (current.value) return current.value; throw first.error; }
    const early = await current.bundle;
    if (early) return early;
    throw first.error;
  }
  return await direct;
}

/** The early bundle's verdict for the access check, without using up the rows (BUG-2178). */
export function peekStartedInboxBundle(getToken: TokenSource): Promise<ReferringBundle | null> {
  return startedInboxBundle(getToken, false);
}

async function readStartedInboxBundle(response: Promise<Response | null>): Promise<ReferringBundle | null> {
  try {
    const answer = await response;
    // Null: the early access check said this session is no verified, code-free referrer, so nothing was requested.
    if (!answer) return null;
    // Signed out, or refused (a seeker, or a personal login that needs the work-email code): stop starting it early
    // in this browser until the next verified referrer bundle sets the hint again.
    if (answer.status === 401 || answer.status === 403) setPrefetchHint(false);
    if (!answer.ok) return null;
    const parsed = referringBundleSchema.safeParse(await answer.json());
    return parsed.success ? parsed.data : null;
  } catch { return null; }
}
