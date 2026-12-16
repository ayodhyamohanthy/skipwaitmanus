// QA-final-safety (D-481, packet §2.2): pure contracts, redaction and admin gates for the manual Live QA
// safety mode. The browser runner is scripts/live-qa-safety.mjs.
//
// The mode acts only as the fixed D-393 demo seeker and referrer on https://skipwait.me at 1280 and 390:
// - the demo seeker files a QA-marked report about the demo referrer; an administrator may dismiss it;
// - the demo accounts block and unblock each other both ways, and while blocked a seeker's request
//   creates no notice for the blocked referrer (P0-block-delivery);
// - the demo seeker suggests a QA-named company; an administrator may reject it.
// Administrator decisions require a signed-in administrator demo (REVIEWER_ADMIN_PASSWORD) and fail closed
// without one; the QA-admin-demo-access row owns that production credential. Sandbox suggestions must not
// count in demand numbers; a row where votes is not zero is reported, never hidden.
// Nothing here logs, prints or persists a secret, email address or another user's admin data: summaries
// keep allowlisted booleans, counts, closed codes and fixture identifiers only.
import { z } from "zod";

export const CANONICAL_ORIGIN = "https://skipwait.me";
export const SEEKER_EMAIL = "seeker@reviewer.skipwait.me";
export const REFERRER_EMAIL = "referrer@reviewer.skipwait.me";
export const ADMIN_EMAIL = "admin@reviewer.skipwait.me";
export const SUMMARY_PATH = "live-qa/safety/summary.json";
export const CAPTURE_DIR = "live-qa/safety";
export const REPORT_REASON = "Spam or repeated asks";
export const ADMIN_PROBE_ID = 2_147_483_647;
export const QA_MARKER = "QA-safety";
export const RUN_ID_PATTERN = /^[A-Za-z0-9-]{4,40}$/;

export const VIEWPORTS = Object.freeze([
  Object.freeze({ label: "desktop", width: 1280, height: 900 }),
  Object.freeze({ label: "phone", width: 390, height: 844 }),
]);
export const VIEWPORT_LABELS = Object.freeze(VIEWPORTS.map(viewport => viewport.label));
export const PHASES = Object.freeze(["report", "block", "suggest", "admin"]);

const timestamp = z.string().refine(value => Number.isFinite(Date.parse(value)), "invalid_timestamp");
const positiveId = z.number().int().positive();

export const authMeSchema = z.object({
  id: positiveId,
  email: z.string(),
  role: z.string().nullable().optional(),
});

export const reportCreateResponseSchema = z.object({
  report: z.object({ id: positiveId, reference: z.string().min(1), urgent: z.boolean() }),
});
export const myReportsResponseSchema = z.object({
  reports: z.array(z.object({
    id: positiveId,
    reason: z.string(),
    status: z.string(),
    urgent: z.boolean().optional(),
    createdAt: timestamp.nullable().optional(),
  }).passthrough()),
});
export const adminReportRowSchema = z.object({
  id: positiveId,
  reporterUserId: positiveId.nullable().optional(),
  reportedUserId: positiveId.nullable().optional(),
  reason: z.string(),
  details: z.string().nullable().optional(),
  status: z.string(),
  urgent: z.boolean().optional(),
  createdAt: timestamp.nullable().optional(),
}).passthrough();
export const adminReportsResponseSchema = z.object({ reports: z.array(adminReportRowSchema) });
export const adminDecisionResponseSchema = z.object({
  id: positiveId,
  status: z.string(),
  reviewerId: positiveId,
});

export const blockCreateResponseSchema = z.object({
  blocked: z.literal(true),
  created: z.boolean(),
  id: positiveId,
  blockedUserId: positiveId,
});
export const blockListResponseSchema = z.object({
  blocks: z.array(z.object({
    id: positiveId,
    blockedUserId: positiveId,
    reason: z.string().nullable().optional(),
    createdAt: timestamp.nullable().optional(),
  }).passthrough()),
});
export const unblockResponseSchema = z.object({ unblocked: z.literal(true) });

export const suggestionCreateResponseSchema = z.object({
  suggestion: z.object({
    id: positiveId,
    companyName: z.string(),
    jobFunction: z.string().nullable().optional(),
    alreadyRecorded: z.boolean(),
  }),
});
export const mySuggestionsResponseSchema = z.object({
  suggestions: z.array(z.object({
    id: positiveId,
    companyName: z.string(),
    status: z.string(),
    createdAt: timestamp.nullable().optional(),
  }).passthrough()),
});
export const adminSuggestionRowSchema = z.object({
  id: positiveId,
  submitterUserId: positiveId.nullable().optional(),
  companyName: z.string(),
  status: z.string(),
  votes: z.number().int().nonnegative(),
  createdAt: timestamp.nullable().optional(),
}).passthrough();
export const adminSuggestionsResponseSchema = z.object({ suggestions: z.array(adminSuggestionRowSchema) });

export const notificationSchema = z.object({
  id: positiveId,
  kind: z.string().nullable().optional(),
  refId: z.union([z.number().int(), z.string()]).nullable().optional(),
  title: z.string().optional(),
  body: z.string().optional(),
  category: z.string().optional(),
  createdAt: timestamp.nullable().optional(),
}).passthrough();
export const notificationsResponseSchema = z.object({ notifications: z.array(notificationSchema) });
export const inboxResponseSchema = z.object({
  requests: z.array(z.object({ id: positiveId }).passthrough()),
});
export const referralCreateResponseSchema = z.object({
  requestId: positiveId,
  companyDomain: z.string().optional(),
  coverageStatus: z.string().optional(),
  notifiedEmployees: z.number().int().nonnegative().optional(),
}).passthrough();
export const withdrawResponseSchema = z.object({
  withdrawn: z.literal(true),
  requestId: positiveId.optional(),
  status: z.string().optional(),
}).passthrough();

export class SafetyQaError extends Error {
  constructor(code) {
    super(code);
    this.name = "SafetyQaError";
    this.code = code;
  }
}

export class SafetyQaConfigError extends Error {
  constructor(missing = [], invalid = []) {
    super("Safety QA configuration is incomplete");
    this.name = "SafetyQaConfigError";
    this.missing = missing;
    this.invalid = invalid;
  }
}

/** Reads only the named workflow secrets; reports names, never values. */
export function safetyConfig(env = {}) {
  const missing = [];
  const invalid = [];
  const read = key => (typeof env[key] === "string" ? env[key] : "");
  const check = (key, required) => {
    const value = read(key);
    if (!value.trim()) {
      if (required) missing.push(key);
      return "";
    }
    if (value.length > 256 || /[\r\n]/.test(value)) {
      invalid.push(key);
      return "";
    }
    return value;
  };
  const seekerPassword = check("REVIEWER_SEEKER_PASSWORD", true);
  const referrerPassword = check("REVIEWER_REFERRER_PASSWORD", true);
  const adminPassword = check("REVIEWER_ADMIN_PASSWORD", false);
  if (missing.length || invalid.length) throw new SafetyQaConfigError(missing, invalid);
  return { seekerPassword, referrerPassword, adminPassword: adminPassword || null, adminProvided: Boolean(adminPassword) };
}

/** Replaces every supplied secret and every email-shaped string before text is printed or persisted. */
export function redactText(text, secrets = []) {
  let out = String(text ?? "");
  for (const secret of [...secrets].filter(value => typeof value === "string" && value.length > 0).sort((a, b) => b.length - a.length)) {
    out = out.split(secret).join("[redacted]");
  }
  return out.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[redacted-email]");
}

const requireRunId = runId => {
  if (typeof runId !== "string" || !RUN_ID_PATTERN.test(runId)) throw new SafetyQaError("run_id_invalid");
  return runId;
};

/** The single QA marker bound to one run; it appears in report details, block reasons and account rows. */
export function qaMarker(runId) {
  return `${QA_MARKER}-${requireRunId(runId)}`;
}

export function qaReportDetails(runId) {
  return `${qaMarker(runId)}: automated sandbox report about the demo referrer; no real person is involved.`;
}

export function qaSuggestionName(runId) {
  return `${QA_MARKER} ${requireRunId(runId)} Co`;
}

export function qaSuggestionWebsite(runId) {
  return `https://${qaMarker(runId).toLowerCase()}.example`;
}

export function qaBlockReason(runId) {
  return qaMarker(runId);
}

export function reportDismissPayload(runId) {
  return { status: "dismissed", note: `${qaMarker(runId)}: sandbox report dismissed during Live QA.` };
}

export function suggestionRejectPayload(runId) {
  return { status: "dismissed", note: `${qaMarker(runId)}: sandbox suggestion rejected during Live QA.` };
}

/**
 * Requires a signed-in administrator, both admin queues, and a decision route that accepts the chosen
 * dismissal (probed with a nonexistent id: 404 means the decision body is accepted; 400/409 does not).
 */
export function adminReadiness({
  adminProvided = false,
  adminSignInStatus = null,
  identityOk = false,
  reportsStatus = null,
  suggestionsStatus = null,
  reportProbeStatus = null,
  suggestionProbeStatus = null,
} = {}) {
  if (!adminProvided) return { ready: false, code: "admin_credentials_missing" };
  if (adminSignInStatus !== 200) return { ready: false, code: "admin_sign_in_unavailable" };
  if (!identityOk) return { ready: false, code: "admin_identity_unverified" };
  if (reportsStatus !== 200 || suggestionsStatus !== 200) return { ready: false, code: "admin_access_unverified" };
  if (reportProbeStatus !== 404 || suggestionProbeStatus !== 404) return { ready: false, code: "admin_decision_probe_failed" };
  return { ready: true, code: null };
}

/** Finds the exact QA report row in the admin queue by its unique marker and reporter. */
export function adminReportRow(rows, { marker, seekerId } = {}) {
  if (!Array.isArray(rows) || typeof marker !== "string" || !marker) return null;
  return rows.find(row => {
    const parsed = adminReportRowSchema.safeParse(row);
    if (!parsed.success) return false;
    if (typeof parsed.data.details !== "string" || !parsed.data.details.includes(marker)) return false;
    return seekerId === undefined || parsed.data.reporterUserId === seekerId;
  }) ?? null;
}

/** Finds the exact QA suggestion row in the admin queue by its unique name and submitter. */
export function adminSuggestionRow(rows, { name, seekerId } = {}) {
  if (!Array.isArray(rows) || typeof name !== "string" || !name.trim()) return null;
  const wanted = name.trim().toLowerCase();
  return rows.find(row => {
    const parsed = adminSuggestionRowSchema.safeParse(row);
    if (!parsed.success || parsed.data.companyName.trim().toLowerCase() !== wanted) return false;
    return seekerId === undefined || parsed.data.submitterUserId === seekerId;
  }) ?? null;
}

/**
 * D-393: a sandbox seeker's suggestion must not count in demand numbers. Any other real seeker naming the
 * same company may add a vote, so this only rejects votes for the unique QA-named company above zero.
 */
export function sandboxSuggestionDemandProblems(row) {
  if (row === null || row === undefined) return ["suggestion_row_missing"];
  const parsed = adminSuggestionRowSchema.safeParse(row);
  if (!parsed.success) return ["suggestion_row_invalid"];
  return parsed.data.votes === 0 ? [] : ["sandbox_suggestion_counted_in_demand"];
}

/** True when the signed-in account is the fixed administrator demo identity with the admin role. */
export function adminIdentityOk(user) {
  const parsed = authMeSchema.safeParse(user);
  return parsed.success && parsed.data.email.trim().toLowerCase() === ADMIN_EMAIL && parsed.data.role === "admin";
}

/** New notifications are compared by id; any new ask notice or notice for this request reached the blocked side. */
export function blockedNoticeProblems({ beforeNotifications = [], afterNotifications = [], requestId, inboxIds = [] } = {}) {
  const problems = [];
  const beforeIds = new Set((Array.isArray(beforeNotifications) ? beforeNotifications : []).map(entry => entry?.id).filter(id => Number.isInteger(id)));
  const after = Array.isArray(afterNotifications) ? afterNotifications : [];
  const fresh = after.filter(entry => Number.isInteger(entry?.id) && !beforeIds.has(entry.id));
  if (fresh.some(entry => entry.kind === "ask_new")) problems.push("blocked_referrer_received_ask_notice");
  if (Number.isInteger(requestId) && fresh.some(entry => Number(entry.refId) === requestId)) problems.push("blocked_referrer_received_request_notice");
  if (Number.isInteger(requestId) && Array.isArray(inboxIds) && inboxIds.includes(requestId)) problems.push("blocked_referrer_inbox_lists_request");
  return [...new Set(problems)];
}

/** Blocks list problems for one direction: the expected block is present and omitted when unblocked. */
export function blockListProblems(blocks, { id, blockedUserId, expectBlocked } = {}) {
  const parsed = blockListResponseSchema.safeParse({ blocks });
  if (!parsed.success) return ["blocks_malformed"];
  const found = parsed.data.blocks.find(block => block.id === id && block.blockedUserId === blockedUserId);
  return expectBlocked ? (found ? [] : ["block_missing"]) : (found ? ["block_still_present"] : []);
}

const crossOriginAsset = /\.(?:css|js|mjs|woff2?|ttf|otf|eot|png|jpe?g|gif|webp|avif|svg|ico)(?:$)/i;
const unsafeUrlCharacters = /[\\\u0000-\u001f\u007f-\u009f]/u;

/** Same-origin app traffic is allowed; cross-origin subresources are read-only https assets; navigations stay canonical. */
export function allowedSafetyBrowserRequest({ method, url, navigation } = {}) {
  if (!["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"].includes(method) || typeof url !== "string" || typeof navigation !== "boolean") return false;
  let parsed;
  try { parsed = new URL(url); } catch { return false; }
  if (!["https:", "http:"].includes(parsed.protocol) || parsed.username || parsed.password || unsafeUrlCharacters.test(url)) return false;
  if (parsed.origin === CANONICAL_ORIGIN) return true;
  if (navigation || !["GET", "HEAD"].includes(method) || parsed.protocol !== "https:") return false;
  return crossOriginAsset.test(parsed.pathname) || (parsed.hostname === "fonts.googleapis.com" && /^\/css2?$/.test(parsed.pathname));
}

const artifactName = z.string().min(1).refine(value => !/[\\/\u0000-\u001f\u007f]|\.\./.test(value), "invalid_artifact");
const stepSchema = z.object({
  viewport: z.enum(VIEWPORT_LABELS),
  phase: z.enum(PHASES),
  step: z.string().min(1),
  status: z.literal(200),
  captures: z.array(artifactName).min(1),
  snapshots: z.array(artifactName).min(1),
  fails: z.array(z.string()).length(0),
});

/** Committed evidence required for a complete canonical run; any gap or failure code fails the run. */
export function completenessProblems(summary) {
  if (!summary || typeof summary !== "object") return ["Incomplete canonical safety QA evidence"];
  const fails = [];
  const sha = value => typeof value === "string" && /^[a-f0-9]{40}$/i.test(value);
  if (summary.mode !== "safety" || summary.origin !== CANONICAL_ORIGIN) fails.push("Not a canonical safety QA run");
  if (!sha(summary.release?.api) || !sha(summary.release?.web) || summary.stableRelease !== true) fails.push("Exact stable API and web releases were not proved");
  for (const role of ["seeker", "referrer"]) {
    const signIn = summary.signIn?.[role];
    if (signIn?.ok !== true || signIn?.identityVerified !== true || signIn?.status !== 200) fails.push(`The demo ${role} identity was not verified`);
  }
  const phases = summary.phases ?? {};
  if (phases.report?.status !== "verified") fails.push("The demo report was not verified");
  if (phases.suggest?.status !== "verified") fails.push("The demo company suggestion was not verified");
  if (phases.block?.status !== "verified" || phases.block?.directions?.seekerBlocksReferrer !== true || phases.block?.directions?.referrerBlocksSeeker !== true) {
    fails.push("The two-way block and unblock were not verified");
  }
  if (phases.block?.noticeSuppressed !== true) fails.push("No-notice delivery to the blocked referrer was not verified");
  const parsedSteps = [];
  for (const entry of Array.isArray(summary.steps) ? summary.steps : []) {
    const checked = stepSchema.safeParse(entry);
    if (!checked.success) return [...fails, "A safety QA step is incomplete"];
    parsedSteps.push(checked.data);
  }
  const artifacts = new Set();
  for (const entry of parsedSteps) for (const name of [...entry.captures, ...entry.snapshots]) {
    if (artifacts.has(name)) fails.push("Duplicate safety QA evidence artifact");
    artifacts.add(name);
  }
  const find = (viewport, step) => parsedSteps.filter(entry => entry.viewport === viewport && entry.step === step);
  for (const viewport of VIEWPORT_LABELS) {
    for (const step of ["report-form", "blocks-blocked", "blocks-unblocked", "suggest-sent"]) {
      if (find(viewport, step).length !== 1) fails.push(`Missing complete ${step} evidence at ${viewport}`);
    }
  }
  if (find("desktop", "report-received").length !== 1) fails.push("Missing desktop report-received evidence");
  if (find("desktop", "ask-sent").length !== 1) fails.push("Missing desktop blocked-request evidence");
  if (phases.admin?.status === "verified") {
    if (phases.report?.dismissed !== true || phases.suggest?.rejected !== true) fails.push("An administrator decision was not proved");
    if (phases.admin?.dismissSupported !== true || phases.admin?.rejectSupported !== true) fails.push("The administrator decision routes were not proved");
  } else if (phases.admin?.status === "blocked") {
    fails.push(`Administrator phases are blocked: ${phases.admin?.code ?? "admin_access_unverified"}`);
  } else {
    fails.push("The administrator phases were not accounted for");
  }
  if (typeof summary.failureCode === "string" && summary.failureCode) fails.push(`Safety QA failed closed: ${summary.failureCode}`);
  return fails;
}
