// D-054 (D-018, D-204 (3)): the aggregate server-side activation funnel the admin flow-health
// panel shows. Counts only: no person, email, request text or per-person row ever enters this
// contract. Visit comes from the `funnelDaily` counter (D-937) and drafted from the explicit
// `ask_draft.saved` activity rows (D-1325); an absent source keeps that step not measured rather
// than invented (D-086, D-153); web analytics is the owner-provisioned step (D-054).
import { z } from "zod";
import { isDemandEligibleSeeker } from "./companyDemand";
import { JOURNEY_DEVICES, JOURNEY_SOURCES, type JourneyDevice, type JourneySource } from "./journeyDimensions";

/**
 * D-054 addition (D-937): the closed step labels the server-side visit counter stores in
 * `funnelDaily`. The client sends one of these with a valid job-link preview; the server
 * validates it and never infers it from the request's Referer. `ask_link_valid` is a valid
 * preview from the ask composer and never marks `ask_drafted` measured.
 */
export const FUNNEL_COUNTER_STEPS = [
  "landing_link_valid", "ask_link_valid",
  // FUNNEL-drawer-open: the first steps the app itself reports on its own path, so the funnel can
  // finally see the person who signs up, opens the drawer and leaves. Closed labels only: no query
  // text, no person, nothing that depends on a consent decision. `search_executed` is counted
  // server-side in the jobs-results route; the other two come from the drawer through
  // POST /api/funnel/step (server/funnelStepRoutes.ts). KEYWORD-demand-funnel-step: `demand_saved`
  // comes from the "Refer me here" control through the same route, on a first save only.
  "search_executed", "ask_drawer_opened", "ask_drafted_from_search", "demand_saved",
] as const;
/**
 * FUNNEL-drawer-open: the subset of counter steps that mean "a valid job-link preview was counted
 * as a visit". The drawer steps are rows in the same table but they are not visits, so the visit
 * total and its source/device breakdown keep reading only these two labels.
 */
export const VISIT_COUNTER_STEPS = ["landing_link_valid", "ask_link_valid"] as const;
/**
 * ADMIN-funnel-drawer-counters (D-1365): the four self-reported counter steps the app writes on
 * its own path. They are rows in the same `funnelDaily` read as the visit counters but are not
 * visits, so their counts live in `drawerCounts` and never change the visit total.
 */
export const DRAWER_COUNTER_STEPS = ["search_executed", "ask_drawer_opened", "ask_drafted_from_search", "demand_saved"] as const;
export type DrawerCounterStep = (typeof DRAWER_COUNTER_STEPS)[number];
export type FunnelCounterStep = (typeof FUNNEL_COUNTER_STEPS)[number];
export const funnelCounterStepSchema = z.enum(FUNNEL_COUNTER_STEPS);
export const journeySourceSchema = z.enum(JOURNEY_SOURCES);
export const journeyDeviceSchema = z.enum(JOURNEY_DEVICES);

export const ACTIVATION_FUNNEL_STEPS = [
  "visit",
  "sign_in",
  "ask_drafted",
  "request_sent",
  "seen_by_referrer",
  "accepted",
  "referred",
] as const;
export type ActivationFunnelStepKey = (typeof ACTIVATION_FUNNEL_STEPS)[number];

/** The flow-health read looks back this many days, matching the sign-in code funnel. */
export const DEFAULT_ACTIVATION_FUNNEL_DAYS = 30;
const DAY_MS = 86_400_000;

/**
 * D-1495: the UTC day key (YYYY-MM-DD) of the first UTC midnight at or after `sinceMs`.
 * Exact midnight keeps that same day; a mid-day window start drops the partial boundary day so
 * the visit step's `funnelDaily` day rows count the same exact-instant window as every event step.
 */
export function funnelVisitWindowStartDay(sinceMs: number): string {
  return new Date(Math.ceil(sinceMs / DAY_MS) * DAY_MS).toISOString().slice(0, 10);
}

/**
 * Successful auth events that mean a person signed in (server/authEvents.ts AUTH_ACTIONS).
 * Admin/reviewer sign-ins, sign-out, step-up, password reset and code sends are not sign-ins.
 */
export const ACTIVATION_SIGN_IN_ACTIONS = [
  "auth.password_sign_in",
  "auth.password_sign_up",
  "auth.social_sign_in",
  "auth.seeker_email_code",
  "auth.work_email_code_verified",
  "auth.passkey_sign_in",
] as const;

/**
 * ADMIN-funnel-seen-referrer (D-1405): referrer transitions that mean a verified referrer acted on
 * the request, so they imply the ask was seen even when no view activity row exists.
 */
export const SEEN_REFERRER_ACTIONS = ["claim", "approve", "review", "pass", "decline"] as const;
const SEEN_REFERRER_ACTION_SET: ReadonlySet<string> = new Set(SEEN_REFERRER_ACTIONS);

export const activationFunnelStepSchema = z.object({
  key: z.enum(ACTIVATION_FUNNEL_STEPS),
  label: z.string(),
  /** False when no server-side event exists for this step today (visit, ask drafted). */
  measured: z.boolean(),
  /** Whole count, or null when the step is not measured. */
  count: z.number().int().nonnegative().nullable(),
  /** Share of the previous request step, or null when the counts are not comparable. */
  conversionPct: z.number().int().nonnegative().nullable(),
});
export type ActivationFunnelStep = z.infer<typeof activationFunnelStepSchema>;

/** D-937: valid job-link preview counts by closed source and device labels. Counts only. */
export const activationFunnelVisitCountsSchema = z.object({
  total: z.number().int().nonnegative(),
  bySource: z.array(z.object({ source: journeySourceSchema, count: z.number().int().nonnegative() })),
  byDevice: z.array(z.object({ device: journeyDeviceSchema, count: z.number().int().nonnegative() })),
});
export type ActivationFunnelVisitCounts = z.infer<typeof activationFunnelVisitCountsSchema>;

/** D-1365: one drawer counter step with its closed source/device breakdown. Counts only. */
export const activationFunnelDrawerStepSchema = z.object({
  key: z.enum(DRAWER_COUNTER_STEPS),
  count: z.number().int().nonnegative(),
  bySource: z.array(z.object({ source: journeySourceSchema, count: z.number().int().nonnegative() })),
  byDevice: z.array(z.object({ device: journeyDeviceSchema, count: z.number().int().nonnegative() })),
});
export type ActivationFunnelDrawerStep = z.infer<typeof activationFunnelDrawerStepSchema>;
/** D-1365: the four drawer counter steps; `measured: true` means the `funnelDaily` read succeeded. */
export const activationFunnelDrawerCountsSchema = z.object({
  measured: z.literal(true),
  steps: z.array(activationFunnelDrawerStepSchema),
});
export type ActivationFunnelDrawerCounts = z.infer<typeof activationFunnelDrawerCountsSchema>;

function requestConversionPct(signedInAccounts: number, sendingAccounts: number): number | null {
  return signedInAccounts === 0 ? null : Math.round(100 * sendingAccounts / signedInAccounts);
}

export const activationFunnelSchema = z.object({
  windowDays: z.number().int().positive(),
  generatedAt: z.string(),
  steps: z.array(activationFunnelStepSchema),
  /** D-937: additive visit counts; absent or null on an older API answer keeps visit not measured. */
  visitCounts: activationFunnelVisitCountsSchema.nullable().optional(),
  /** D-1365: additive drawer counter counts; absent or null on an older answer means not measured. */
  drawerCounts: activationFunnelDrawerCountsSchema.nullable().optional(),
  /** D-1154: observed accounts only. Older replies have no matched cohort. */
  requestConversion: z.strictObject({
    signedInAccounts: z.number().int().nonnegative(),
    sendingAccounts: z.number().int().nonnegative(),
    conversionPct: z.number().int().min(0).max(100).nullable(),
  }).optional(),
}).refine(({ steps, requestConversion }) => {
  if (requestConversion === undefined) return true;
  const { signedInAccounts, sendingAccounts, conversionPct } = requestConversion;
  const withinMeasuredCount = (key: "sign_in" | "request_sent", accounts: number) => {
    const [step, duplicate] = steps.filter(row => row.key === key);
    return !duplicate && step?.measured === true && step.count !== null && accounts <= step.count;
  };
  return sendingAccounts <= signedInAccounts
    && withinMeasuredCount("sign_in", signedInAccounts)
    && withinMeasuredCount("request_sent", sendingAccounts)
    && conversionPct === requestConversionPct(signedInAccounts, sendingAccounts);
}, { path: ["requestConversion"], message: "Request conversion is inconsistent with the measured counts" });
export type ActivationFunnel = z.infer<typeof activationFunnelSchema>;

export type ActivationFunnelRequestRow = {
  id: number;
  jobSeekerId: number;
  status: string;
  coverageVisibleAt: Date | string | null;
  createdAt: Date | string;
  /** D-807: the real-ask scope fields the flow-health query already reads. */
  companyDomain?: string | null;
  role?: string | null;
  userSuspended?: boolean | null;
  personSuspended?: boolean | null;
  /** ADMIN-activation-operator-email-scope (D-40000000000): the seeker account's email, read only for the operator-domain check. */
  email?: string | null;
};
export type ActivationFunnelTransitionRow = {
  referralRequestId: number;
  action: string;
  resultingStatus: string;
  createdAt: Date | string;
  /** FUNNEL-ref-scope: the actor's joined account scope, as on sign-in and draft rows. */
  actorUserId?: number | null;
  role?: string | null;
  userSuspended?: boolean | null;
  personSuspended?: boolean | null;
  /** Read only for the operator-domain check. */
  email?: string | null;
};
/** FUNNEL-ref-scope: one referrer view activity row joined to the viewer account's scope. */
export type ActivationFunnelViewRow = {
  requestId: number;
  actorUserId?: number | null;
  role?: string | null;
  userSuspended?: boolean | null;
  personSuspended?: boolean | null;
  /** Read only for the operator-domain check. */
  email?: string | null;
};
export type ActivationFunnelAuthEventRow = {
  action: string;
  outcome: string;
  actorUserId?: number | null;
  metadata: string | null;
  createdAt: Date | string;
  /** ADMIN-activation-signin-scope (D-1000000000): the actor account's joined scope, as on draft saves. */
  role?: string | null;
  userSuspended?: boolean | null;
  personSuspended?: boolean | null;
  /** ADMIN-activation-operator-email-scope (D-40000000000): the actor account's email, read only for the operator-domain check. */
  email?: string | null;
};
/** ADMIN-funnel-ask-drafted (D-1325): one `ask_draft.saved` activity row joined to the saver's account flags. */
export type ActivationFunnelDraftSaveRow = {
  actorUserId: number | null;
  createdAt: Date | string;
  role?: string | null;
  userSuspended?: boolean | null;
  personSuspended?: boolean | null;
  /** ADMIN-activation-operator-email-scope (D-40000000000): the saver account's email, read only for the operator-domain check. */
  email?: string | null;
};
/** One `funnelDaily` row: a UTC day, closed labels and a whole count. No identifier. */
export type ActivationFunnelVisitRow = {
  day: Date | string;
  step: string;
  source: string;
  device: string;
  count: number;
};
export type ActivationFunnelInput = {
  windowDays?: number;
  nowMs?: number;
  sandboxSeekerId?: number | null;
  /** D-807: operator domains excluded from the request cohort (D-593/D-704). */
  operatorDomains?: readonly string[];
  requests: readonly ActivationFunnelRequestRow[];
  transitions: readonly ActivationFunnelTransitionRow[];
  authEvents: readonly ActivationFunnelAuthEventRow[];
  /** D-937: `funnelDaily` rows in the window; absent or null keeps the visit step not measured. */
  visitCounts?: readonly ActivationFunnelVisitRow[] | null;
  /** D-1325: `ask_draft.saved` activity rows in the window; absent or null keeps drafted not measured. */
  draftSaves?: readonly ActivationFunnelDraftSaveRow[] | null;
  /** D-1405: distinct cohort request ids a referrer opened (view activity rows), counts only. */
  viewedRequestIds?: readonly number[];
  /** FUNNEL-ref-scope: the same view activity rows with the viewer's joined account scope. */
  requestViews?: readonly ActivationFunnelViewRow[];
};

const STEP_LABELS: Readonly<Record<ActivationFunnelStepKey, string>> = {
  visit: "Valid job-link previews",
  ask_drafted: "Drafted a request",
  sign_in: "Signed in",
  request_sent: "Request sent",
  seen_by_referrer: "Seen by a verified referrer",
  accepted: "Accepted",
  referred: "Referred",
};

const MEASURED_STEPS: ReadonlySet<ActivationFunnelStepKey> = new Set<ActivationFunnelStepKey>(["sign_in", "request_sent", "seen_by_referrer", "accepted", "referred"]);
const SIGN_IN_ACTION_SET: ReadonlySet<string> = new Set(ACTIVATION_SIGN_IN_ACTIONS);
/**
 * D-644: older auth rows have no `plane` metadata. Only actions that are seeker-only by construction
 * count without a plane; work-email code is referrer-only, and password/passkey sign-ins are shared
 * by both planes so they are never guessed.
 */
const LEGACY_SEEKER_ONLY_SIGN_IN_ACTIONS: ReadonlySet<string> = new Set([
  "auth.social_sign_in",
  "auth.seeker_email_code",
  "auth.password_sign_up",
]);
const ACCEPTED_STATUSES: ReadonlySet<string> = new Set(["approved", "intro_made", "interview", "offer"]);

function timeOf(value: Date | string): number {
  return value instanceof Date ? value.getTime() : Date.parse(value);
}

/** A UTC day key (YYYY-MM-DD) for a DATE column value, or null when unreadable. */
function dayKeyOf(value: Date | string): string | null {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.toISOString().slice(0, 10) : null;
  const text = value.trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null;
}

function parseMetadata(raw: string | null): { reason?: string; emailKey?: string; maskedEmail?: string; plane?: string } | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== "object" || value === null) return null;
    const record = value as Record<string, unknown>;
    const text = (field: string) => (typeof record[field] === "string" && (record[field] as string).trim() ? (record[field] as string) : undefined);
    return { reason: text("reason"), emailKey: text("emailKey"), maskedEmail: text("maskedEmail"), plane: text("plane") };
  } catch {
    return null;
  }
}

/** An empty funnel (no database, or no rows in the window): every measured step is zero, never invented. */
export function emptyActivationFunnel(windowDays: number = DEFAULT_ACTIVATION_FUNNEL_DAYS, nowMs: number = Date.now()): ActivationFunnel {
  return buildActivationFunnel({ windowDays, nowMs, requests: [], transitions: [], authEvents: [] });
}

/**
 * ADMIN-activation-operator-email-scope (D-40000000000): an account whose email is on an operator
 * domain (skipwait.me, reviewer.skipwait.me, the admin mailbox domain or a subdomain of any of them)
 * is never a market seeker, the same rule as the sibling signup-attribution (D-400000000),
 * subscriber (D-1300000000) and wish-demand (D-300000000) account scope rules. A missing or
 * unreadable address is never matched here.
 */
export function isOperatorAccountEmail(email: string | null | undefined, operatorDomains: readonly string[]): boolean {
  const value = (email ?? "").trim().toLowerCase();
  const at = value.lastIndexOf("@");
  if (at <= 0 || at === value.length - 1) return false;
  const domain = value.slice(at + 1);
  return operatorDomains.some(entry => {
    const operator = entry.trim().toLowerCase();
    return operator.length > 0 && (domain === operator || domain.endsWith(`.${operator}`));
  });
}

type FunnelActorScopeRow = {
  role?: string | null;
  userSuspended?: boolean | null;
  personSuspended?: boolean | null;
  email?: string | null;
};

/**
 * FUNNEL-ref-scope (D-807, D-1000000000, D-40000000000): the same real-seeker account scope as
 * the request, sign-in and draft cohorts — an admin-role account, a suspended user or canonical
 * person, or an operator-domain address is never a market referrer either.
 */
export function isExcludedFunnelActor(row: FunnelActorScopeRow, operatorDomains: readonly string[]): boolean {
  return !isDemandEligibleSeeker(row) || isOperatorAccountEmail(row.email, operatorDomains);
}

/**
 * Build the aggregate funnel from the existing rows and events. The request steps are one cohort:
 * requests created in the window, sandbox excluded (D-393). "Referred" uses the baseline's own
 * definition (intro_made via progress or seeker_confirmed_referred, server/flowBaseline.ts).
 */
export function buildActivationFunnel(input: ActivationFunnelInput): ActivationFunnel {
  const windowDays = input.windowDays ?? DEFAULT_ACTIVATION_FUNNEL_DAYS;
  const nowMs = input.nowMs ?? Date.now();
  const since = nowMs - windowDays * DAY_MS;
  const inWindow = (value: Date | string): boolean => {
    const at = timeOf(value);
    return Number.isFinite(at) && at >= since && at <= nowMs;
  };

  // D-807: the request cohort is real asks only — operator domains (D-593/D-704) and admin or
  // suspended seekers (D-086/D-710) are excluded, the same rule as the coverage-gap table and the
  // D-018 baseline. D-40000000000: the same scope applies to the seeker's account email domain.
  const operatorDomainList = (input.operatorDomains ?? []).map(domain => domain.trim().toLowerCase()).filter(Boolean);
  const operator = new Set(operatorDomainList);
  const requests = input.requests.filter(row => row.jobSeekerId !== input.sandboxSeekerId && inWindow(row.createdAt)
    && !operator.has((row.companyDomain ?? "").trim().toLowerCase()) && !isOperatorAccountEmail(row.email, operatorDomainList) && isDemandEligibleSeeker(row));
  const requestIds = new Set(requests.map(row => row.id));

  // Sign-in: distinct seeker-plane people from successful auth events in the window (D-644). An event
  // with no account and no hashed/masked email is its own person and is never merged with another
  // anonymous event.
  const people = new Set<string>();
  const firstSignInByAccount = new Map<number, number>();
  input.authEvents.forEach((event, index) => {
    if (event.outcome !== "success" || !SIGN_IN_ACTION_SET.has(event.action) || !inWindow(event.createdAt)) return;
    const meta = parseMetadata(event.metadata);
    // A seeker email code with reason "check_email" is the send, not the verify (server/signInCodeFunnel.ts).
    if (event.action === "auth.seeker_email_code" && meta?.reason === "check_email") return;
    // D-644: this is the seeker activation funnel. A recorded plane must be "seeker"; referrer, admin
    // and reviewer sign-ins never count, and a legacy row without a plane counts only when the action
    // is seeker-only by construction.
    if (meta?.plane !== undefined) {
      if (meta.plane !== "seeker") return;
    } else if (!LEGACY_SEEKER_ONLY_SIGN_IN_ACTIONS.has(event.action)) {
      return;
    }
    // D-1000000000: the same real-seeker account scope as the request and draft cohorts (D-807,
    // D-1325) — an admin-role, suspended user or suspended canonical person is never live demand.
    // D-40000000000: an account on an operator email domain is never a market seeker either.
    if (event.actorUserId != null && (!isDemandEligibleSeeker(event) || isOperatorAccountEmail(event.email, operatorDomainList))) return;
    const key = event.actorUserId != null
      ? `user:${event.actorUserId}`
      : meta?.emailKey
        ? `email:${meta.emailKey}`
        : meta?.maskedEmail
          ? `masked:${meta.maskedEmail}`
          : `anon:${index}`;
    people.add(key);

    // D-1154: email and anonymous keys count above but never establish an account match.
    const id = event.actorUserId;
    if (id == null || !Number.isSafeInteger(id) || id <= 0 || id === input.sandboxSeekerId) return;
    const at = timeOf(event.createdAt);
    const first = firstSignInByAccount.get(id);
    if (first === undefined || at < first) firstSignInByAccount.set(id, at);
  });

  const senders = new Set<number>();
  for (const { jobSeekerId, createdAt } of requests) {
    const first = firstSignInByAccount.get(jobSeekerId);
    if (first !== undefined && timeOf(createdAt) >= first) senders.add(jobSeekerId);
  }

  const acceptedIds = new Set<number>();
  const referredIds = new Set<number>();
  // FUNNEL-accepted-status-scope: any in-window approval recorded for a cohort request is evidence,
  // from whichever actor took it. A request with evidence is counted from the evidence alone, so an
  // approval by an excluded account cannot come back through the request's current status; a
  // request with no approval evidence at all (imported or historical acceptance) keeps the status.
  const approvalEvidenceIds = new Set<number>();
  // D-1405: "Seen by a verified referrer" counts a referrer actually opening (view activity rows,
  // verified-employee guarded) or acting on the ask (claim/approve/review/pass/decline), never
  // visibility alone: `coverageVisibleAt` is set at creation for every covered ask.
  const seenIds = new Set<number>();
  for (const id of input.viewedRequestIds ?? []) {
    if (Number.isSafeInteger(id) && id > 0 && requestIds.has(id)) seenIds.add(id);
  }
  // FUNNEL-ref-scope: a view by an admin-role, suspended or operator-domain account never counts
  // as a market referrer seeing the ask; an actor-less view row counts as today.
  for (const view of input.requestViews ?? []) {
    if (!Number.isSafeInteger(view.requestId) || view.requestId <= 0 || !requestIds.has(view.requestId)) continue;
    if (view.actorUserId != null && isExcludedFunnelActor(view, operatorDomainList)) continue;
    seenIds.add(view.requestId);
  }
  for (const transition of input.transitions) {
    if (!requestIds.has(transition.referralRequestId) || !inWindow(transition.createdAt)) continue;
    const approval = (transition.action === "approve" || transition.action === "review") && transition.resultingStatus === "approved";
    if (approval) approvalEvidenceIds.add(transition.referralRequestId);
    // FUNNEL-ref-scope: a transition taken by an excluded account adds nothing to Seen, Accepted or
    // Referred; a transition with no actor account counts as today.
    if (transition.actorUserId != null && isExcludedFunnelActor(transition, operatorDomainList)) continue;
    if (SEEN_REFERRER_ACTION_SET.has(transition.action)) seenIds.add(transition.referralRequestId);
    if (approval) acceptedIds.add(transition.referralRequestId);
    if ((transition.action === "progress" || transition.action === "seeker_confirmed_referred") && transition.resultingStatus === "intro_made") referredIds.add(transition.referralRequestId);
  }

  // D-937: valid job-link preview counts by closed source and device. Absent rows keep the visit
  // step not measured (never zero); invalid labels and days outside the window are ignored.
  const visitRows = input.visitCounts ?? null;
  const visitMeasured = visitRows !== null;
  const sinceDay = funnelVisitWindowStartDay(since);
  const todayDay = new Date(nowMs).toISOString().slice(0, 10);
  const sourceTotals = new Map<JourneySource, number>();
  const deviceTotals = new Map<JourneyDevice, number>();
  const drawerTotals = new Map<DrawerCounterStep, { total: number; sourceTotals: Map<JourneySource, number>; deviceTotals: Map<JourneyDevice, number> }>();
  let visitTotal = 0;
  if (visitRows) {
    const visitStepSet: ReadonlySet<string> = new Set(VISIT_COUNTER_STEPS);
    const drawerStepSet: ReadonlySet<string> = new Set(DRAWER_COUNTER_STEPS);
    const sourceSet: ReadonlySet<string> = new Set(JOURNEY_SOURCES);
    const deviceSet: ReadonlySet<string> = new Set(JOURNEY_DEVICES);
    for (const row of visitRows) {
      const isVisit = visitStepSet.has(row.step);
      const isDrawer = drawerStepSet.has(row.step);
      if ((!isVisit && !isDrawer) || !sourceSet.has(row.source) || !deviceSet.has(row.device)) continue;
      const day = dayKeyOf(row.day);
      if (day === null || day < sinceDay || day > todayDay) continue;
      const count = Number.isFinite(row.count) && row.count > 0 ? Math.floor(row.count) : 0;
      if (count === 0) continue;
      const source = row.source as JourneySource;
      const device = row.device as JourneyDevice;
      if (isDrawer) {
        // D-1365: same closed validation and UTC-day window, kept separate from the visit total.
        const step = row.step as DrawerCounterStep;
        const entry = drawerTotals.get(step) ?? { total: 0, sourceTotals: new Map<JourneySource, number>(), deviceTotals: new Map<JourneyDevice, number>() };
        entry.total += count;
        entry.sourceTotals.set(source, (entry.sourceTotals.get(source) ?? 0) + count);
        entry.deviceTotals.set(device, (entry.deviceTotals.get(device) ?? 0) + count);
        drawerTotals.set(step, entry);
        continue;
      }
      visitTotal += count;
      sourceTotals.set(source, (sourceTotals.get(source) ?? 0) + count);
      deviceTotals.set(device, (deviceTotals.get(device) ?? 0) + count);
    }
  }
  const visitCounts: ActivationFunnelVisitCounts | null = visitMeasured
    ? {
        total: visitTotal,
        bySource: JOURNEY_SOURCES.filter(source => sourceTotals.has(source)).map(source => ({ source, count: sourceTotals.get(source) ?? 0 })),
        byDevice: JOURNEY_DEVICES.filter(device => deviceTotals.has(device)).map(device => ({ device, count: deviceTotals.get(device) ?? 0 })),
      }
    : null;
  // D-1365: the same funnelDaily read, same failure rule: absent rows mean not measured, never zero.
  const drawerCounts: ActivationFunnelDrawerCounts | null = visitMeasured
    ? {
        measured: true,
        steps: DRAWER_COUNTER_STEPS.map(key => {
          const entry = drawerTotals.get(key);
          const drawerSources = entry?.sourceTotals ?? new Map<JourneySource, number>();
          const drawerDevices = entry?.deviceTotals ?? new Map<JourneyDevice, number>();
          return {
            key,
            count: entry?.total ?? 0,
            bySource: JOURNEY_SOURCES.filter(source => drawerSources.has(source)).map(source => ({ source, count: drawerSources.get(source) ?? 0 })),
            byDevice: JOURNEY_DEVICES.filter(device => drawerDevices.has(device)).map(device => ({ device, count: drawerDevices.get(device) ?? 0 })),
          };
        }),
      }
    : null;

  // D-1325: distinct real-seeker accounts that saved an ask draft in the window. Absent rows keep
  // the drafted step not measured (never zero); sandbox, admin and suspended accounts are excluded
  // by the same rule as the request cohort, and one account saving twice counts once.
  const draftRows = input.draftSaves ?? null;
  const draftMeasured = draftRows !== null;
  const drafters = new Set<number>();
  if (draftRows) {
    for (const row of draftRows) {
      const id = row.actorUserId;
      if (id === null || !Number.isSafeInteger(id) || id <= 0 || id === input.sandboxSeekerId) continue;
      if (!isDemandEligibleSeeker(row) || isOperatorAccountEmail(row.email, operatorDomainList) || !inWindow(row.createdAt)) continue;
      // D-1530: drafters are the Signed in cohort — a save counts only when the account's first
      // observed in-window sign-in is at or before the save (the senders rule), so the share is 0-100%.
      const first = firstSignInByAccount.get(id);
      if (first === undefined || timeOf(row.createdAt) < first) continue;
      drafters.add(id);
    }
  }

  const counts: Record<ActivationFunnelStepKey, number | null> = {
    visit: visitMeasured ? visitTotal : null,
    sign_in: people.size,
    ask_drafted: draftMeasured ? drafters.size : null,
    request_sent: requests.length,
    seen_by_referrer: seenIds.size,
    // FUNNEL-accepted-status-scope: approval evidence decides when the request has any; the current
    // status is the fallback for a request with no approval evidence (imported/historical rows).
    accepted: requests.filter(row => acceptedIds.has(row.id) || (!approvalEvidenceIds.has(row.id) && ACCEPTED_STATUSES.has(row.status))).length,
    referred: requests.filter(row => referredIds.has(row.id)).length,
  };

  const steps: ActivationFunnelStep[] = [];
  let previous: number | null = null;
  for (const key of ACTIVATION_FUNNEL_STEPS) {
    const measured = key === "visit" ? visitMeasured : key === "ask_drafted" ? draftMeasured : MEASURED_STEPS.has(key);
    const count = measured ? counts[key] : null;
    const conversionPct = key !== "sign_in" && key !== "request_sent" && count !== null && previous !== null && previous > 0
      ? Math.round((count / previous) * 100) : null;
    steps.push({ key, label: STEP_LABELS[key], measured, count, conversionPct });
    if (measured && count !== null) previous = count;
  }
  const signedInAccounts = firstSignInByAccount.size;
  const sendingAccounts = senders.size;
  return {
    windowDays, generatedAt: new Date(nowMs).toISOString(), steps, visitCounts, drawerCounts,
    requestConversion: { signedInAccounts, sendingAccounts, conversionPct: requestConversionPct(signedInAccounts, sendingAccounts) },
  };
}
