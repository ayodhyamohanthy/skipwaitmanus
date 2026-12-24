import { z } from "zod";
import { jobFunctionSchema } from "./jobFunctions";
import { REFERRAL_LEVELS } from "./planFamily";

/** D-475: suggestions only; released by AUTOFILL-release (D-475, D-497); rollback is setting this back to false. */
export const RESUME_AUTOFILL_ENABLED = true;
export const RESUME_AUTOFILL_LIMITS = Object.freeze({
  bytes: 5 * 1024 * 1024,
  pages: 10,
  concurrentParsers: 2,
  textCharacters: 100_000,
  timeoutMs: 2_000,
  requestsPerHour: 20,
  skills: 12,
  highlights: 3,
  highlightCharacters: 240,
});

export const resumeAutofillInputSchema = z.strictObject({
  attachmentId: z.number().int().min(1).max(2_147_483_647),
});

export const resumeAutofillResponseSchema = z.strictObject({
  jobFunction: jobFunctionSchema.nullable(),
  levelBand: z.enum(REFERRAL_LEVELS).nullable(),
  yearsExperience: z.number().min(0).max(80).nullable(),
  topSkills: z.array(z.string().trim().min(1).max(60)).max(RESUME_AUTOFILL_LIMITS.skills)
    .refine(values => new Set(values.map(value => value.toLowerCase())).size === values.length),
  suggestedHighlights: z.array(z.string().trim().min(1).max(RESUME_AUTOFILL_LIMITS.highlightCharacters))
    .max(RESUME_AUTOFILL_LIMITS.highlights)
    .refine(values => new Set(values.map(value => value.toLowerCase())).size === values.length),
});
export type ResumeAutofillInput = z.infer<typeof resumeAutofillInputSchema>;
export type ResumeAutofillSuggestions = z.infer<typeof resumeAutofillResponseSchema>;
