// SEARCH-full-description (D-465): public text/provenance contract, never a fetch input.
import { z } from "zod";
import { jobsResultsJobSchema } from "./jobsResults";

/** Source-controlled. On since SEARCH-full-description-release (D-465 (6), D-497); false is the rollback. */
export const JOB_FULL_DESCRIPTION_ENABLED = true;
export const JOB_DESCRIPTION_CACHE_TTL_MS = 900_000;
/** Text lengths count UTF-16 code units, matching JavaScript/Zod string lengths. */
export const JOB_DESCRIPTION_LIMITS = Object.freeze({
  maxBlocks: 256,
  maxListItems: 128,
  maxBlockTextChars: 16_000,
  maxListItemChars: 8_000,
  maxTotalTextChars: 100_000,
} as const);

export const jobDescriptionIdSchema = jobsResultsJobSchema.shape.id;
export const jobDescriptionParamsSchema = z.strictObject({
  id: z.string().max(16).regex(/^[1-9]\d*$/)
    .refine(value => value === value.trim(), "Expected a canonical positive decimal catalog ID")
    .transform(Number).pipe(jobDescriptionIdSchema),
});

// These are text nodes: preserve Unicode, comparison characters and literal markup.
// Conversion and rendering must never interpret a text value as executable HTML.
const textSchema = (max: number) => z.string().min(1).max(max)
  .refine(value => value.trim().length > 0, "Expected nonblank text");
export const jobDescriptionBlockSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("heading"), level: z.union([z.literal(2), z.literal(3), z.literal(4)]),
    text: textSchema(JOB_DESCRIPTION_LIMITS.maxBlockTextChars),
  }),
  z.strictObject({ type: z.literal("paragraph"), text: textSchema(JOB_DESCRIPTION_LIMITS.maxBlockTextChars) }),
  z.strictObject({
    type: z.literal("list"), ordered: z.boolean(),
    items: z.array(textSchema(JOB_DESCRIPTION_LIMITS.maxListItemChars)).min(1).max(JOB_DESCRIPTION_LIMITS.maxListItems),
  }),
]);
export type JobDescriptionBlock = z.infer<typeof jobDescriptionBlockSchema>;

export const jobDescriptionUnavailableReasonSchema = z.enum([
  "policy_disallowed", "source_unavailable", "unsupported_source", "posting_removed", "no_description",
  "invalid_content", "over_cap", "timeout", "busy",
]);
export type JobDescriptionUnavailableReason = z.infer<typeof jobDescriptionUnavailableReasonSchema>;

// Check the original value before the existing URL parser can normalize whitespace.
const sourceUrlSchema = z.string().refine(value => value === value.trim(), "Expected an unpadded careers link")
  .pipe(jobsResultsJobSchema.shape.applyUrl);
const timestampSchema = z.iso.datetime({ precision: 3 }).refine(value => {
  const milliseconds = Date.parse(value);
  return Number.isFinite(milliseconds) && new Date(milliseconds).toISOString() === value;
}, "Expected a valid canonical UTC millisecond timestamp");
const blocksSchema = z.array(jobDescriptionBlockSchema).min(1).max(JOB_DESCRIPTION_LIMITS.maxBlocks)
  .refine(blocks => blocks.reduce((total, block) => total + (block.type === "list"
    ? block.items.reduce((length, item) => length + item.length, 0)
    : block.text.length), 0) <= JOB_DESCRIPTION_LIMITS.maxTotalTextChars,
  "Description exceeds the total text limit");

/** Eligibility and provider policy must be rechecked by the server even for cached text. */
export const jobDescriptionResponseSchema = z.discriminatedUnion("state", [
  z.strictObject({
    state: z.literal("available"), jobId: jobDescriptionIdSchema,
    companyName: jobsResultsJobSchema.shape.companyName,
    // Same careers-link contract; this field alone authorizes no network request.
    sourceUrl: sourceUrlSchema,
    readAt: timestampSchema, expiresAt: timestampSchema, blocks: blocksSchema,
  }),
  z.strictObject({
    state: z.literal("unavailable"), jobId: jobDescriptionIdSchema, reason: jobDescriptionUnavailableReasonSchema,
  }),
]).superRefine((value, ctx) => {
  if (value.state !== "available") return;
  const readAt = Date.parse(value.readAt);
  const expiresAt = Date.parse(value.expiresAt);
  if (expiresAt <= readAt || expiresAt > readAt + JOB_DESCRIPTION_CACHE_TTL_MS) {
    ctx.addIssue({
      code: "custom", path: ["expiresAt"],
      message: "Expiration must follow the read time by at most fifteen minutes",
    });
  }
});
export type JobDescriptionResponse = z.infer<typeof jobDescriptionResponseSchema>;
