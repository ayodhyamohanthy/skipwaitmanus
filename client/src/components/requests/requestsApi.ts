// Edge contracts and fetchers for the seeker Requests screen (kit v4 /requests).
// Every number the screen draws comes from one live endpoint:
//   GET /api/company-referrals/mine -> the seeker's asks and their open-ask
//   slots (server-counted after the expiry reconcile, shared/openAskSlots.ts)
// (Withdraw lives in the thread: client/src/lib/threadApi.ts.)
// Payloads are parsed here so a malformed response reads as an error, never as
// a fabricated count.
import { z } from "zod";
import { companyIdentityFieldsSchema } from "@shared/companies";
import { openAskSlotsSchema, type OpenAskSlots } from "@shared/openAskSlots";
import { referralStatuses } from "@shared/referral";
import { askInviteMineSchema } from "@shared/askInvites";
import { readApiJson } from "@/lib/apiResponse";
import { earlyOrRequest, takePrefetchedRequests } from "@/lib/requestsPrefetch";
import { askReconfirmResponseSchema } from "@shared/askReconfirm";
import { ASK_RECONFIRM_ERROR } from "@shared/moneyCopy";
import { bandedAskQuoteSchema, type BandedAskQuote } from "@shared/acceptedAskCost";
import {
  OPEN_REFERRAL_SEEKER_INTERESTS_PATH, openReferralDecisionResultSchema,
  openReferralSeekerInboxSchema, openReferralSeekerInterestDecisionPath,
  type OpenReferralDecisionInput, type OpenReferralDecisionResult, type OpenReferralSeekerInbox,
} from "@shared/openToReferrals";

export const OPEN_INBOX_LOAD_ERROR = "We could not load who is interested in you";
export const OPEN_INBOX_ACTION_ERROR = "We could not update that interest. Try again.";
export const QUOTE_LOAD_ERROR = "We could not load the cost. Try again.";

export class OpenReferralApiError extends Error {
  constructor(readonly code: string | null, message: string) {
    super(message);
    this.name = "OpenReferralApiError";
  }
}

/** Shared query key so the inbox tab and the page-level tab counts read one cache entry. */
export function openReferralInboxQueryKey(userId: number | string | null | undefined) {
  return ["open-referrals", "seeker-inbox", userId ?? "none"] as const;
}

export const LOAD_ERROR = "We could not load your referral requests";
export const NETWORK_ERROR = "We couldn’t reach skipwait.me. Check your connection and try again.";

const referralRequestSchema = z.object({
  id: z.number().int().positive(),
  title: z.string().nullish(),
  targetRoleUrl: z.string().nullish().transform(value => value ?? null),
  companyDomain: z.string(),
  ...companyIdentityFieldsSchema.shape,
  compensation: z.string().nullish(),
  status: z.enum(referralStatuses),
  referrerId: z.number().int().nullish().transform(value => value ?? null),
  // Revealed by the server only once a referrer has accepted (queue task 14); the
  // landed journey uses the given name and nothing here invents one.
  referrerName: z.string().nullish().transform(value => value ?? null),
  referrerTitle: z.string().nullish().transform(value => value ?? null),
  queueStatus: z.enum(["available_for_review", "waiting_for_coverage", "held_for_credit"]).nullish(),
  // D-061 window fields: a waiting ask counts 90 days from creation (and shows no countdown),
  // everything else 7 days from first visibility (pre-0095 rows: creation).
  waitingForCoverage: z.boolean().optional().catch(undefined),
  awaitingReconfirm: z.boolean().optional(),
  coverageVisibleAt: z.string().nullish().transform(value => value ?? null),
  // D-050: a personal-link ask its employee has not acted on still counts as unclaimed. Optional so a
  // payload from before the flag still parses; a malformed flag reads as not held (the server decides a withdraw).
  heldForReferrer: z.boolean().optional().catch(undefined),
  // P0-allocated-ask-stuck: an ask assigned to one referrer who has not claimed it, through a personal link or a
  // queue allocation (a D-034 delivery), still counts as unclaimed. Optional so a payload from before the flag parses.
  unclaimedAssignment: z.boolean().optional().catch(undefined),
  // D-090: optional, private BYOR status; older or malformed values do not discard the entire requests list.
  askInvite: askInviteMineSchema.optional().catch(undefined),
  // REFER-coverage-invite-sender (D-1004): the caller's own active company-coverage invite code on a waiting
  // request; optional so older or malformed payloads stay valid and simply hide the company-invite action.
  coverageInviteCode: z.string().optional().catch(undefined),
  referrerMessage: z.string().nullish().transform(value => value ?? null),
  unreadMessageCount: z.coerce.number().int().min(0).catch(0),
  createdAt: z.string(),
  updatedAt: z.string(),
  // FIRSTVISIT-inbox-alerts: latest anonymous pass time on this request; never who passed.
  passedAt: z.string().nullish().transform(value => value ?? null),
  attachmentCount: z.coerce.number().int().min(0).catch(0),
  expiresAt: z.string().nullish(),
});

export type ReferralRequest = z.infer<typeof referralRequestSchema>;

// A slots payload that is missing or malformed reads as "not loaded", never as a count.
const requestListSchema = z.object({
  requests: z.array(referralRequestSchema).optional().transform(value => value ?? []),
  // Sample empty states: only a literal false from the server marks a first-timer; an old or
  // malformed payload (undefined) never shows sample rows.
  hasEverAsked: z.boolean().optional().catch(undefined),
  slots: openAskSlotsSchema.nullish().catch(null).transform(value => value ?? null),
});

export type MyRequestsPayload = { requests: ReferralRequest[]; hasEverAsked?: boolean; slots: OpenAskSlots | null };

type TokenSource = () => Promise<string | null | undefined>;

async function authedFetch(url: string, getToken: TokenSource, early: Promise<Response | null> | null = null): Promise<Response> {
  const token = await getToken();
  try {
    return await earlyOrRequest(early, () => fetch(url, { credentials: "include", headers: token ? { Authorization: `Bearer ${token}` } : {} }));
  } catch {
    throw new Error(NETWORK_ERROR);
  }
}

function serverMessage(payload: Record<string, unknown>, fallback: string): string {
  return typeof payload.error === "string" && payload.error ? payload.error : fallback;
}

export async function fetchMyRequests(getToken: TokenSource): Promise<MyRequestsPayload> {
  // PERF-requests-usable (Refs #2665): the early answer index.html started at page load, taken once.
  const response = await authedFetch("/api/company-referrals/mine", getToken, takePrefetchedRequests("mine"));
  const payload = await readApiJson<Record<string, unknown>>(response, LOAD_ERROR);
  if (!response.ok) throw new Error(serverMessage(payload, LOAD_ERROR));
  const parsed = requestListSchema.safeParse(payload);
  if (!parsed.success) throw new Error(LOAD_ERROR);
  return parsed.data;
}

export async function reconfirmRequest(requestId: number, getToken: TokenSource): Promise<void> {
  const token = await getToken();
  const response = await fetch(`/api/company-referrals/${requestId}/reconfirm`, {
    method: "POST", credentials: "include",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: "{}",
  });
  if (!response.ok) throw new Error(ASK_RECONFIRM_ERROR);
  const result = askReconfirmResponseSchema.safeParse(await readApiJson(response, ASK_RECONFIRM_ERROR));
  if (!result.success || result.data.requestId !== requestId) throw new Error(ASK_RECONFIRM_ERROR);
}

/** OPEN-interest-inbox: strict contract parsing; an error never reads as an empty list. */
export async function fetchOpenReferralInbox(getToken: TokenSource): Promise<OpenReferralSeekerInbox> {
  // PERF-requests-usable (Refs #2665): the early answer index.html started at page load, taken once.
  const response = await authedFetch(OPEN_REFERRAL_SEEKER_INTERESTS_PATH, getToken, takePrefetchedRequests("interests"));
  const payload = await readApiJson<Record<string, unknown>>(response, OPEN_INBOX_LOAD_ERROR);
  if (!response.ok) throw new OpenReferralApiError(typeof payload.code === "string" ? payload.code : null, serverMessage(payload, OPEN_INBOX_LOAD_ERROR));
  const parsed = openReferralSeekerInboxSchema.safeParse(payload);
  if (!parsed.success) throw new OpenReferralApiError(null, OPEN_INBOX_LOAD_ERROR);
  return parsed.data;
}

export async function decideOpenReferralInterest(
  interestRef: string, input: OpenReferralDecisionInput, getToken: TokenSource,
): Promise<OpenReferralDecisionResult> {
  const token = await getToken();
  let response: Response;
  try {
    response = await fetch(openReferralSeekerInterestDecisionPath(interestRef), {
      method: "POST", credentials: "include",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(input),
    });
  } catch {
    throw new OpenReferralApiError(null, NETWORK_ERROR);
  }
  const payload = await readApiJson<Record<string, unknown>>(response, OPEN_INBOX_ACTION_ERROR);
  if (!response.ok) throw new OpenReferralApiError(typeof payload.code === "string" ? payload.code : null, serverMessage(payload, OPEN_INBOX_ACTION_ERROR));
  const parsed = openReferralDecisionResultSchema.safeParse(payload);
  if (!parsed.success) throw new OpenReferralApiError(null, OPEN_INBOX_ACTION_ERROR);
  return parsed.data;
}

export async function fetchAskQuoteForRole(catalogJobId: number, getToken: TokenSource): Promise<BandedAskQuote> {
  const response = await authedFetch(`/api/company-referrals/quote?catalogJobId=${encodeURIComponent(String(catalogJobId))}`, getToken);
  const payload = await readApiJson<Record<string, unknown>>(response, QUOTE_LOAD_ERROR);
  if (!response.ok) throw new OpenReferralApiError(typeof payload.code === "string" ? payload.code : null, serverMessage(payload, QUOTE_LOAD_ERROR));
  const parsed = bandedAskQuoteSchema.safeParse(payload);
  if (!parsed.success) throw new OpenReferralApiError(null, QUOTE_LOAD_ERROR);
  return parsed.data;
}
