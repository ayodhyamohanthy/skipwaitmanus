import type { MySql2Database } from "drizzle-orm/mysql2";
import type { userFeedback, feedbackScreenshotUploads, users } from "../drizzle/schema";
import type { FeedbackSubmission, FeedbackSubmissionResult, FeedbackAdminListQuery, FeedbackAdminListResult } from "../shared/feedback";

export type FeedbackDatabase = MySql2Database;
export type FeedbackRow = typeof userFeedback.$inferSelect;
export type FeedbackUploadRow = typeof feedbackScreenshotUploads.$inferSelect;
export type FeedbackInsert = typeof userFeedback.$inferInsert;
type AccountRow = typeof users.$inferSelect;
/** The route supplies a random nonce HMAC and verified server identity, never body identity. */
export interface FeedbackActor {
  actorDigest: FeedbackRow["actorDigest"];
  account: (Pick<AccountRow, "canonicalPersonId"> & {
    userId: AccountRow["id"];
    verifiedEmail: FeedbackRow["contactEmail"];
  }) | null;
}
export type FeedbackStoreErrorCode = "invalid_submission" | "identity_required" | "account_unavailable" |
  "conflict" | "rate_limited" | "invalid_screenshot" | "storage_unavailable";
export class FeedbackStoreError extends Error {
  constructor(readonly code: FeedbackStoreErrorCode) { super(code); this.name = "FeedbackStoreError"; }
}
export interface FeedbackStore {
  submit(input: FeedbackSubmission, actor: FeedbackActor, now: Date): Promise<FeedbackSubmissionResult>;
  /** Authorization and private/no-store auditing belong to the administrator route. */
  list(query: FeedbackAdminListQuery): Promise<FeedbackAdminListResult>;
}
