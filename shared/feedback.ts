import { z } from "zod";

/** D-472/D-497: on since FEEDBACK-release; false is the rollback. The modal triggers, routes and admin inbox follow it. */
export { GIVE_FEEDBACK_ENABLED } from "./feedbackFlags";
export const FEEDBACK_TYPES = ["bug_report", "feature_request", "auth_and_billing", "referral_or_company_issue", "general_feedback"] as const;
export const feedbackTypeSchema = z.enum(FEEDBACK_TYPES);
export type FeedbackType = z.infer<typeof feedbackTypeSchema>;
export interface FeedbackTypeCopy {
  readonly label: string;
  readonly helper: string;
  readonly bullets: readonly string[];
  readonly descriptionPlaceholder: string;
  readonly stepsPlaceholder?: string;
}
export const FEEDBACK_TYPE_COPY: Readonly<Record<FeedbackType, FeedbackTypeCopy>> = {
  bug_report: {
    label: "Bug Report",
    helper: "Please describe the issue in detail. The more actionable your feedback, the quicker our team can address your request. Some helpful information includes:",
    bullets: ["Steps to reproduce the issue", "Expected behavior", "Actual behavior", "Any error messages", "Any relevant information"],
    descriptionPlaceholder: "Describe the bug you encountered...",
    stepsPlaceholder: "Please list the steps to reproduce the issue",
  },
  feature_request: {
    label: "Feature Request",
    helper: "Please describe the feature you'd like to see. The more detailed the requirements, the easier it will be for our team to incorporate your ideas. Some helpful information includes:",
    bullets: ["What is missing in your workflow", "What you would like to see to address this gap in your workflow", "How this feature would help you and other users"],
    descriptionPlaceholder: "Describe the feature you would like to see...",
  },
  auth_and_billing: {
    label: "Auth and Billing",
    helper: "Please describe the sign-in, work-email verification, plan, or payment issue. Never include passwords, one-time codes, or full card numbers. Helpful details include:",
    bullets: ["Which email domain or sign-in method you used", "What happened vs. what you expected", "Any payment or request reference (for example Ref- or receipt id)"],
    descriptionPlaceholder: "Describe the sign-in or billing issue...",
  },
  referral_or_company_issue: {
    label: "Referral & Company Issue",
    helper: "Please describe the company, job listing, or referral flow issue so we can fix it:",
    bullets: ["Company name or job link", "What happened on the page", "What you expected to see"],
    descriptionPlaceholder: "Describe the referral or company issue...",
  },
  general_feedback: {
    label: "General Feedback", helper: "For any feedback that does not fit into the above categories.",
    bullets: [], descriptionPlaceholder: "Enter your feedback here...",
  },
};
export const feedbackStatusSchema = z.enum(["new", "triaged", "planned", "resolved", "archived"]);
export type FeedbackStatus = z.infer<typeof feedbackStatusSchema>;

const REDACTED_PATH = "/:redacted";
const staticPaths = new Set(`
  / /start /request /requests /verify /ask /share-target /explore /alerts /notifications
  /onboarding /profile /work /referrer-home /invite /referrer-setup /safety /help /landed
  /sign-in /reviewer-sign-in /report /suggest-company /company/claim /for-companies
  /admin-review /app-states /emails /developers /assistants /skippy /agents /approve
  /connect-assistant /developer-console /forgot-password /reset-password /wallet
  /thread /messages /share /inbox /queue /settings /referrer /referrer/impact /premium
  /plans /billing /privacy /terms /refunds /shipping /cancellations /about /how-it-works
  /contact /pricing /support /guidelines /job-referral-platforms
  /what-is-skipwait /for-employees /how-to-apply-for-jobs /job-applying-platforms /skipwait-vs-job-boards /choosing-a-job-referral-platform /how-employees-refer-candidates /referral-request-message-template /how-to-ask-for-a-referral /how-to-get-a-referral-without-knowing-anyone /linkedin-referral-message-examples /referral-vs-cold-application /job-referral-platform-india /hi/job-referral-kaise-maange /hi/job-referral-platform /offline /wall /jobs
  /employer /employer/talent /employer/billing /employer/opportunities /post-opportunity
  /admin /admin/partners /admin/bonuses /admin/activity /admin/approvals /admin/payments
  /admin/catalog-sync /admin/privacy-requests /admin/flow-health /admin/token-recovery
  /admin/users /admin/schema /admin/smoke /admin/money-check /admin/skippie /admin/feedback
`.trim().split(/\s+/));
const dynamicPaths: readonly (readonly [RegExp, string])[] = [
  [/^\/(email-review|fast|share-card|r|p|conversation|thread|request-share|explore)\/[^/]+$/, "/$1/:redacted"],
  [/^\/refer\/[^/]+\/[^/]+$/, "/refer/:redacted/:redacted"],
  [/^\/company\/dashboard\/[^/]+$/, "/company/dashboard/:redacted"],
  [/^\/admin\/users\/[^/]+\/support$/, "/admin/users/:redacted/support"],
  [/^\/admin\/approvals\/[^/]+\/[^/]+$/, "/admin/approvals/:redacted/:redacted"],
  [/^\/reset-password\/.+$/, "/reset-password/:redacted"],
];
/** A template, never a URL or a public identifier. Encoded/ambiguous paths fail closed. */
export function scrubFeedbackPath(input: string): string {
  if (input.length > 8192 || !input.startsWith("/") || /[%\\\u0000-\u0020\u007f]/.test(input)) return REDACTED_PATH;
  const path = input.replace(/[?#][\s\S]*$/, "");
  if (path.includes("//") || path.split("/").some(segment => segment === "." || segment === "..")) return REDACTED_PATH;
  const normalized = path.length > 1 ? path.replace(/\/$/, "") : path;
  if (staticPaths.has(normalized)) return normalized;
  for (const [pattern, template] of dynamicPaths) {
    if (pattern.test(normalized)) return normalized.replace(pattern, template);
  }
  return REDACTED_PATH;
}
const errorNameSchema = z.enum([
  "Error", "TypeError", "RangeError", "ReferenceError", "SyntaxError", "URIError", "EvalError",
  "NetworkError", "AbortError", "ChunkLoadError", "TimeoutError",
]);
const viewportDimension = z.number().int().min(0).max(32768);
/** Size the strict input before redaction so oversized private input is never admitted. */
export const feedbackDiagnosticsSchema = z.strictObject({
  pathname: z.string().max(2048),
  viewport: z.strictObject({ width: viewportDimension, height: viewportDimension }),
  online: z.boolean(), releaseSha: z.string().regex(/^[a-fA-F0-9]{7,40}$/).nullable(),
  errors: z.array(errorNameSchema).max(5),
}).refine(value => new TextEncoder().encode(JSON.stringify(value)).length <= 2048, "Diagnostics exceed 2 KiB")
  .transform(value => ({ ...value, pathname: scrubFeedbackPath(value.pathname) }));
export type FeedbackDiagnostics = z.infer<typeof feedbackDiagnosticsSchema>;

const screenshotMimeSchema = z.enum(["image/png", "image/jpeg", "image/webp"]);
const MAX_SCREENSHOT_BYTES = 5_242_880;
export const feedbackScreenshotMetadataSchema = z.strictObject({
  mimeType: screenshotMimeSchema, byteSize: z.number().int().min(1).max(MAX_SCREENSHOT_BYTES),
});
export type FeedbackScreenshotMetadata = z.infer<typeof feedbackScreenshotMetadataSchema>;
export const feedbackScreenshotValidationSchema = z.discriminatedUnion("ok", [
  z.strictObject({ ok: z.literal(true), metadata: feedbackScreenshotMetadataSchema }),
  z.strictObject({ ok: z.literal(false), reason: z.enum(["mime_mismatch", "invalid_magic", "too_large", "empty"]) }),
]);
export type FeedbackScreenshotValidation = z.infer<typeof feedbackScreenshotValidationSchema>;
function hasBytes(bytes: Uint8Array, signature: readonly number[], offset = 0): boolean {
  return signature.every((byte, index) => bytes[offset + index] === byte);
}
function hasWebpSignature(bytes: Uint8Array): boolean {
  if (bytes.length < 26 || !hasBytes(bytes, [82, 73, 70, 70]) || !hasBytes(bytes, [87, 69, 66, 80], 8)) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(4, true) !== bytes.length - 8) return false;
  const chunkSize = view.getUint32(16, true);
  if (20 + chunkSize + chunkSize % 2 > bytes.length) return false;
  return (hasBytes(bytes, [86, 80, 56, 32], 12) && chunkSize >= 10) ||
    (hasBytes(bytes, [86, 80, 56, 76], 12) && chunkSize >= 5) ||
    (hasBytes(bytes, [86, 80, 56, 88], 12) && chunkSize === 10);
}
/** Declared MIME + container signature/length only; this does not decode or sanitize an image. */
export function validateFeedbackScreenshot(bytes: Uint8Array, mimeType: string): FeedbackScreenshotValidation {
  if (bytes.length === 0) return { ok: false, reason: "empty" };
  if (bytes.length > MAX_SCREENSHOT_BYTES) return { ok: false, reason: "too_large" };
  const detected = hasBytes(bytes, [137, 80, 78, 71, 13, 10, 26, 10]) ? "image/png" :
    hasBytes(bytes, [255, 216, 255]) ? "image/jpeg" : hasWebpSignature(bytes) ? "image/webp" : null;
  if (detected === null) return { ok: false, reason: "invalid_magic" };
  if (mimeType !== detected) return { ok: false, reason: "mime_mismatch" };
  return { ok: true, metadata: { mimeType: detected, byteSize: bytes.length } };
}

function plainText(maximum: number, minimum = 0) {
  return z.string().trim().refine(value => {
    const length = Array.from(value).length;
    return length >= minimum && length <= maximum;
  }, `Use ${minimum}–${maximum} Unicode characters`).refine(value =>
    !/<(?:!|\?|\/?[A-Za-z])/.test(value) && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value), "Use plain text without HTML or control characters");
}
const descriptionSchema = plainText(4000, 1);
const stepsSchema = plainText(4000);
const noteSchema = plainText(1000);
const emailSchema = z.string().trim().max(320).email();
const requestIdSchema = z.string().uuid();
const publicRefSchema = z.string().max(24).regex(/^FB-[1-9]\d{0,20}$/);
const idSchema = z.number().int().min(1).max(2_147_483_647);
function stepsMatch(type: FeedbackType, steps: string | null | undefined): boolean {
  return type === "bug_report" || steps === undefined || steps === null || steps === "";
}
/** Identity comes from the server session; upload UUIDs must be server-owned/bound. */
export const feedbackSubmissionSchema = z.strictObject({
  clientRequestId: requestIdSchema, feedbackType: feedbackTypeSchema,
  description: descriptionSchema, stepsToReproduce: stepsSchema.optional(),
  sendAsUser: z.boolean(), contactEmail: emailSchema.nullable().optional(),
  diagnostics: feedbackDiagnosticsSchema.nullable(), screenshotUploadId: requestIdSchema.nullable().optional(),
}).superRefine((value, ctx) => {
  if (!stepsMatch(value.feedbackType, value.stepsToReproduce)) ctx.addIssue({ code: "custom", path: ["stepsToReproduce"], message: "Steps apply only to Bug Report" });
  if (value.sendAsUser && value.contactEmail != null) ctx.addIssue({ code: "custom", path: ["contactEmail"], message: "Account contact comes from the verified session" });
});
export type FeedbackSubmission = z.infer<typeof feedbackSubmissionSchema>;
export const feedbackSubmissionResultSchema = z.strictObject({ ok: z.literal(true), publicRef: publicRefSchema });
export type FeedbackSubmissionResult = z.infer<typeof feedbackSubmissionResultSchema>;
/** Acknowledgment only: the opaque browser nonce is HttpOnly and never a JSON field. */
export const feedbackSessionResultSchema = z.strictObject({ ok: z.literal(true) });
export type FeedbackSessionResult = z.infer<typeof feedbackSessionResultSchema>;
/** Binary upload metadata mapped from checked headers; no client-supplied storage keys. */
export const feedbackScreenshotUploadRequestSchema = z.strictObject({
  clientRequestId: requestIdSchema.transform(value => value.toLowerCase()), sendAsUser: z.boolean(),
});
export type FeedbackScreenshotUploadRequest = z.infer<typeof feedbackScreenshotUploadRequestSchema>;
export const feedbackScreenshotUploadResultSchema = z.strictObject({ uploadId: requestIdSchema });
export type FeedbackScreenshotUploadResult = z.infer<typeof feedbackScreenshotUploadResultSchema>;

const queryInteger = (maximum: number) => z.union([
  z.number(), z.string().regex(/^[1-9]\d{0,9}$/).transform(Number),
]).pipe(z.number().int().min(1).max(maximum));
export const feedbackAdminListQuerySchema = z.strictObject({
  limit: queryInteger(100).default(50), cursor: queryInteger(2_147_483_647).optional(),
  status: feedbackStatusSchema.optional(), feedbackType: feedbackTypeSchema.optional(),
});
export type FeedbackAdminListQuery = z.infer<typeof feedbackAdminListQuerySchema>;
const timestampSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
  .refine(value => Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value, "Use an exact UTC timestamp");
const contactSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("anonymous") }),
  z.strictObject({ kind: z.literal("verified_account"), email: emailSchema }),
  z.strictObject({ kind: z.literal("unverified_visitor"), email: emailSchema }),
]);
/** Private admin projection; screenshot bytes require a separate authenticated read. */
export const feedbackAdminItemSchema = z.strictObject({
  id: idSchema, publicRef: publicRefSchema, feedbackType: feedbackTypeSchema,
  description: descriptionSchema, stepsToReproduce: stepsSchema.nullable(), contact: contactSchema,
  diagnostics: feedbackDiagnosticsSchema.nullable(), screenshot: feedbackScreenshotMetadataSchema.nullable(),
  status: feedbackStatusSchema, adminNote: noteSchema.nullable(), reviewedAt: timestampSchema.nullable(),
  createdAt: timestampSchema, updatedAt: timestampSchema,
}).refine(value => stepsMatch(value.feedbackType, value.stepsToReproduce), "Steps apply only to Bug Report")
  .refine(value => value.updatedAt >= value.createdAt && (value.reviewedAt === null || (
    value.reviewedAt >= value.createdAt && value.reviewedAt <= value.updatedAt
  )), "Review/update dates must follow creation");
export type FeedbackAdminItem = z.infer<typeof feedbackAdminItemSchema>;
/** Descending id keyset pages; nextCursor is the final returned id or null. */
export const feedbackAdminListResultSchema = z.strictObject({
  items: z.array(feedbackAdminItemSchema).max(100), nextCursor: idSchema.nullable(),
}).refine(value => {
  let previous = Number.POSITIVE_INFINITY;
  for (const item of value.items) {
    if (item.id >= previous) return false;
    previous = item.id;
  }
  return value.nextCursor === null || value.nextCursor === value.items.at(-1)?.id;
}, "Use descending unique ids and the last returned id as the cursor");
export type FeedbackAdminListResult = z.infer<typeof feedbackAdminListResultSchema>;
export const feedbackAdminStatusSchema = z.strictObject({
  clientRequestId: requestIdSchema, status: feedbackStatusSchema, adminNote: noteSchema.nullable().optional(),
});
export type FeedbackAdminStatus = z.infer<typeof feedbackAdminStatusSchema>;
/** Immutable committed-result projection; reviewer identity stays in the private store. */
export const feedbackAdminStatusResultSchema = z.strictObject({
  ok: z.literal(true), status: feedbackStatusSchema, adminNote: noteSchema.nullable(), reviewedAt: timestampSchema,
});
export type FeedbackAdminStatusResult = z.infer<typeof feedbackAdminStatusResultSchema>;
export const feedbackAdminScreenshotResultSchema = z.strictObject({
  url: z.string().refine(value => {
    if (!value.startsWith("https://") || /[\s\u0000-\u001f\u007f\\#]/.test(value)) return false;
    try {
      const url = new URL(value);
      const authority = value.slice(8).split(/[/?#]/)[0] ?? "";
      return url.protocol === "https:" && !url.username && !url.password && !authority.includes("@") && !url.hash;
    } catch { return false; }
  }, "Use an HTTPS URL without credentials or a fragment"),
});
export type FeedbackAdminScreenshotResult = z.infer<typeof feedbackAdminScreenshotResultSchema>;
