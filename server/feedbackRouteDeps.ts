// FEEDBACK-api (D-472): shared dependency contracts for the feedback routes.
// Routes stay mountable and testable without a live database, R2 or WorkOS.
import type { Request } from "express";
import type { FeedbackSessionOptions } from "./feedbackSession";
import type { ResolvedIdentityLike } from "./feedbackIdentity";
import type { FeedbackActor, FeedbackStore } from "./feedbackStoreTypes";
import type { FeedbackAdminStatus, FeedbackAdminStatusResult, FeedbackScreenshotUploadRequest } from "../shared/feedback";

export type FeedbackUploadResult =
  | { readonly ok: true; readonly uploadId: string }
  | { readonly ok: false; readonly status: 400 | 413 | 503; readonly error: string };

export interface FeedbackScreenshotService {
  /** Validates checked bytes, admits the multipart operation and stores one screenshot for the actor. */
  upload(input: FeedbackScreenshotUploadRequest, bytes: Uint8Array, mimeType: string, actor: FeedbackActor, now: Date): Promise<FeedbackUploadResult>;
  /** Short-lived signed HTTPS URL for an admin, or null when the feedback has no readable screenshot. */
  adminUrl(feedbackId: number): Promise<string | null>;
}

export interface FeedbackStatusWriter {
  write(feedbackId: number, input: FeedbackAdminStatus, actor: FeedbackActor, now: Date): Promise<FeedbackAdminStatusResult | null>;
}

export interface FeedbackRouteDeps {
  /** Existing WorkOS/dev session identity resolver; never trusts body identity. */
  resolveIdentity: (req: Request) => Promise<ResolvedIdentityLike | undefined>;
  /** Source switch; default reads GIVE_FEEDBACK_ENABLED at call time. */
  enabled?: () => boolean;
  /** Lazily constructed persistence facade; returning null answers 503 before any write. */
  getStore?: () => Promise<Pick<FeedbackStore, "submit" | "list"> | null>;
  getStatusWriter?: () => Promise<FeedbackStatusWriter | null>;
  /** Screenshot service; absent means screenshot upload answers 503 until the settlement store is wired. */
  screenshots?: FeedbackScreenshotService | null;
  /** Operational audit for admin triage actions; failures never break the response. */
  recordActivity?: (entry: { actorUserId?: number; action: string; outcome: "success" | "failure" | "denied"; resourceType?: string; resourceId?: string | number }) => unknown;
  session?: FeedbackSessionOptions;
  now?: () => Date;
  /** Per-IP submission limiter; injectable for tests. */
  rateLimiter?: { check(ip: string): number | null };
}
