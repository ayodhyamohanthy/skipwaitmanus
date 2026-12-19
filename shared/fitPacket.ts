// FIT-packet (D-553, packet docs/plans/DESK-strategy.md): the referrer's 30-second review facts.
// One strict shape for the read endpoint and the review card. It separates what SkipWait checked from
// what the seeker stated, and compares only the role's field with the seeker's stated profile field
// (FIRSTVISIT-fit-honest). No score, no ranking, no invented fact (D-006, D-040, D-176).
import { z } from "zod";
import { JOB_FUNCTIONS, displayJobFunction, parseJobFunction, type JobFunction } from "./jobFunctions";

/** The one read endpoint for a claimed request's fit packet. */
export const fitPacketPath = (requestId: number) => `/api/company-referrals/${requestId}/fit-packet`;

export const FIT_PACKET_NO_SCORE_NOTE = "No score, no ranking. SkipWait shows only what it checked and what the seeker stated.";
export const FIT_PACKET_VOUCH_NOTE = "Your honest vouch answer is recorded with your decision.";

const signedId = z.number().int().min(1).max(2147483647);
const jobFunctionSchema = z.enum(JOB_FUNCTIONS);

export const FIT_VERIFIED_KEYS = ["email", "official_link", "resume_file", "note"] as const;
export const FIT_CLAIMED_KEYS = ["note", "resume", "profile"] as const;

export const fitVerifiedFactSchema = z.strictObject({
  key: z.enum(FIT_VERIFIED_KEYS),
  label: z.string().trim().min(1).max(160),
});
export type FitVerifiedFact = z.infer<typeof fitVerifiedFactSchema>;

export const fitClaimedFactSchema = z.strictObject({
  key: z.enum(FIT_CLAIMED_KEYS),
  label: z.string().trim().min(1).max(200),
});
export type FitClaimedFact = z.infer<typeof fitClaimedFactSchema>;

export const fitMatchSchema = z.strictObject({
  state: z.enum(["same", "different", "unknown"]),
  roleFunction: jobFunctionSchema.nullable(),
  profileFunctions: z.array(jobFunctionSchema).max(10),
  label: z.string().trim().min(1).max(120),
  detail: z.string().trim().min(1).max(300),
});
export type FitMatch = z.infer<typeof fitMatchSchema>;

export const fitPacketResponseSchema = z.strictObject({
  requestId: signedId,
  roleTitle: z.string().trim().min(1).max(180),
  companyDomain: z.string().trim().min(1).max(160),
  verified: z.array(fitVerifiedFactSchema).max(8),
  claimed: z.array(fitClaimedFactSchema).max(8),
  match: fitMatchSchema,
  noScoreNote: z.literal(FIT_PACKET_NO_SCORE_NOTE),
});
export type FitPacketResponse = z.infer<typeof fitPacketResponseSchema>;

/** Listed functions only, "Other" excluded, order kept, duplicates removed. */
function knownFunctions(values: readonly (string | null | undefined)[]): Exclude<JobFunction, "Other">[] {
  const out: Exclude<JobFunction, "Other">[] = [];
  for (const value of values) {
    const parsed = displayJobFunction(parseJobFunction(value));
    if (parsed && !out.includes(parsed)) out.push(parsed);
  }
  return out;
}

/**
 * Deterministic field comparison: the role's field against the seeker's stated profile field.
 * It measures the field only; it never scores, ranks or guesses.
 */
export function fitFieldMatch(input: { roleFunction: string | null | undefined; profileFunctions: readonly (string | null | undefined)[] }): FitMatch {
  const roleFunction = displayJobFunction(parseJobFunction(input.roleFunction));
  const profileFunctions = knownFunctions(input.profileFunctions);
  if (!roleFunction || profileFunctions.length === 0) {
    return {
      state: "unknown",
      roleFunction,
      profileFunctions,
      label: "Not enough information to compare the field",
      detail: "The role or the seeker's stated profile does not name a field. SkipWait does not guess.",
    };
  }
  if (profileFunctions.includes(roleFunction)) {
    return {
      state: "same",
      roleFunction,
      profileFunctions,
      label: `Same field: ${roleFunction}`,
      detail: `The role and the seeker's stated profile are both ${roleFunction}. This compares the field only, not seniority or skills.`,
    };
  }
  return {
    state: "different",
    roleFunction,
    profileFunctions,
    label: "Different field",
    detail: `The role is ${roleFunction}; the seeker's stated profile is ${profileFunctions.join(", ")}. This compares the field only.`,
  };
}

function fileTypeLabel(mimeType: string | null | undefined): string {
  if (mimeType === "application/pdf") return "PDF";
  if (mimeType === "image/png") return "PNG";
  if (mimeType === "image/jpeg") return "JPEG";
  return "file";
}

function fileSizeLabel(fileSize: number | null | undefined): string | null {
  if (typeof fileSize !== "number" || !Number.isFinite(fileSize) || fileSize <= 0) return null;
  if (fileSize >= 1024 * 1024) return `${Math.round(fileSize / (1024 * 1024))} MB`;
  return `${Math.max(1, Math.round(fileSize / 1024))} KB`;
}

/** What SkipWait checked: account email, official role link, the attached file's type and size, the note's length. */
export function fitVerifiedFacts(input: {
  emailPresent: boolean;
  officialLink: boolean;
  resume: { mimeType?: string | null; fileSize?: number | null } | null;
  noteWords: number;
}): FitVerifiedFact[] {
  const facts: FitVerifiedFact[] = [];
  if (input.emailPresent) facts.push({ key: "email", label: "Account email verified" });
  if (input.officialLink) facts.push({ key: "official_link", label: "Official role link checked" });
  if (input.resume) {
    const size = fileSizeLabel(input.resume.fileSize);
    facts.push({ key: "resume_file", label: `Resume attached (${fileTypeLabel(input.resume.mimeType)}${size ? `, ${size}` : ""})` });
  }
  if (input.noteWords > 0) facts.push({ key: "note", label: `Request note included (${input.noteWords} ${input.noteWords === 1 ? "word" : "words"})` });
  return facts;
}

/** What the seeker stated: their note, their resume's contents and their self-reported profile field. */
export function fitClaimedFacts(input: { notePresent: boolean; resumePresent: boolean; profileFunctions: readonly (string | null | undefined)[] }): FitClaimedFact[] {
  const facts: FitClaimedFact[] = [];
  if (input.notePresent) facts.push({ key: "note", label: "The note is the seeker's own words" });
  if (input.resumePresent) facts.push({ key: "resume", label: "What the resume says is the seeker's claim; SkipWait does not verify it" });
  const functions = knownFunctions(input.profileFunctions);
  facts.push({ key: "profile", label: functions.length ? `Stated profile field: ${functions.join(", ")} (self-reported)` : "Stated profile field: not given" });
  return facts;
}
