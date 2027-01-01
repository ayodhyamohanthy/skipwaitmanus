import { z } from "zod";
import { opportunityAskRuleAnswersSchema, opportunityAskRulesSchema } from "./opportunityAskRules";

/*
 * How a referrer sees the files on an ask (D-019(e); Terms and /ask: "The
 * referrer sees your role and note — not your name or resume — until they
 * accept").
 *
 * Before acceptance a file is "locked": its type and size only, so the card
 * can say how many files wait. Never the file name (resume file names
 * routinely carry the seeker's full name), never a link and never the file id
 * (nothing to try against GET /api/documents/:id, which refuses it anyway).
 *
 * After acceptance a file is "open": its name, and a link while the referrer's
 * document access is active (null once that access has ended).
 */

/** Wire value kept from the first locked shape; it means "opens after acceptance". */
export const LOCKED_ATTACHMENT_AVAILABILITY = "after_claim" as const;

export const lockedAskAttachmentSchema = z.object({
  mimeType: z.string().nullish(),
  fileSize: z.number().int().nonnegative().nullish(),
  availability: z.literal(LOCKED_ATTACHMENT_AVAILABILITY),
});

export const openAskAttachmentSchema = z.object({
  id: z.number().int().positive(),
  fileName: z.string(),
  mimeType: z.string().nullish(),
  fileSize: z.number().int().nonnegative().nullish(),
  url: z.string().nullish(),
});

/** Either shape; parsers read whichever the server sent and strip anything else. */
export const referrerAskAttachmentSchema = z.union([openAskAttachmentSchema, lockedAskAttachmentSchema]);

export type LockedAskAttachment = z.infer<typeof lockedAskAttachmentSchema>;
export type OpenAskAttachment = z.infer<typeof openAskAttachmentSchema>;
export type ReferrerAskAttachment = z.infer<typeof referrerAskAttachmentSchema>;

/** A stored attachment row as the referral store returns it (no storage key). */
export type AskAttachmentRow = { readonly id: number; readonly fileName: string; readonly mimeType?: string | null; readonly fileSize?: number | null };

export function toLockedAskAttachment(row: Pick<AskAttachmentRow, "mimeType" | "fileSize">): LockedAskAttachment {
  return { mimeType: row.mimeType, fileSize: row.fileSize, availability: LOCKED_ATTACHMENT_AVAILABILITY };
}

export function toOpenAskAttachment(row: AskAttachmentRow, documentAccessActive: boolean): OpenAskAttachment {
  return { id: row.id, fileName: row.fileName, mimeType: row.mimeType, fileSize: row.fileSize, url: documentAccessActive ? `/api/documents/${row.id}` : null };
}

export function isOpenAskAttachment(attachment: ReferrerAskAttachment): attachment is OpenAskAttachment {
  return "fileName" in attachment;
}

/**
 * ASK-resume-remove (D-1263): the seeker removed a resume from a live ask. The referrer's accepted
 * view carries `resumeRemoved: true` and says so, instead of showing a dead link or a stale copy.
 */
export const RESUME_REMOVED_LINE = "Resume removed by the seeker.";

/**
 * FIRSTVISIT-seeker-email-steps (packet §2.4): the allow-listed pre-acceptance summary shown on
 * /email-review/:token before Accept/Decline. Strict so a future internal column can never ride along;
 * role, company, the seeker's note and how many files wait locked. Never the seeker's name or file names.
 */
export const referrerReviewAskSummarySchema = z.strictObject({
  roleTitle: z.string().max(180).nullable(),
  companyDomain: z.string().max(160).nullable(),
  note: z.string().max(4000).nullable(),
  lockedFileCount: z.number().int().nonnegative(),
  // REFER-email-review-job-link (D-5700): the seeker's job posting URL, safe http(s) or null, so the review page can link it.
  targetRoleUrl: z.string().max(2048).nullable(),
});
export type ReferrerReviewAskSummary = z.infer<typeof referrerReviewAskSummarySchema>;

/**
 * REFER-email-review-rules (D-893, D-517 (4)): the poster's rules and the seeker's answers on the
 * review-link payload, so the review email page can show them and decline naming the rule the
 * seeker did not follow. Strict: only the rules, the answers and whether the rules still match
 * the version the seeker answered. Never seeker identity or file names.
 */
export const referrerReviewRulesSchema = z.strictObject({
  rules: opportunityAskRulesSchema.nullable(),
  ruleAnswers: opportunityAskRuleAnswersSchema.nullable(),
  rulesStillMatch: z.boolean(),
});
export type ReferrerReviewRules = z.infer<typeof referrerReviewRulesSchema>;

/**
 * FIRSTVISIT-packet-contact (packet §2.8, D-019(e)): the seeker chooses email,
 * phone and LinkedIn (email defaults to the sign-in email) when sending. They
 * are stored nullable and only the accepted-view allow-list may reveal them.
 */
export const REFERRAL_CONTACT_EMAIL_MAX = 320;
export const REFERRAL_CONTACT_PHONE_MAX = 40;
export const REFERRAL_CONTACT_LINKEDIN_MAX = 500;

export const referralContactEmailSchema = z.string().trim().max(REFERRAL_CONTACT_EMAIL_MAX).email();
export const referralContactPhoneSchema = z.string().trim().min(5).max(REFERRAL_CONTACT_PHONE_MAX)
  .regex(/^[+0-9().\-\s]+$/, "Enter a valid phone number.").refine(value => (value.match(/\d/g)?.length ?? 0) >= 5, "Enter a valid phone number.");
export const referralContactLinkedInSchema = z.string().trim().max(REFERRAL_CONTACT_LINKEDIN_MAX).refine(isSafeLinkedInUrl, "Enter your LinkedIn profile link.");

export function isSafeLinkedInUrl(value: string): boolean {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password
      && (host === "linkedin.com" || host.endsWith(".linkedin.com"));
  } catch { return false; }
}

/** The allow-listed accepted-view contact shape; at least one value is present. */
export const referralContactSchema = z.strictObject({
  email: referralContactEmailSchema.nullable(),
  phone: referralContactPhoneSchema.nullable(),
  linkedin: referralContactLinkedInSchema.nullable(),
}).refine(value => Boolean(value.email || value.phone || value.linkedin), "Empty contact");
export type ReferralContact = z.infer<typeof referralContactSchema>;

export type ReferralContactInput = {
  contactEmail?: string | null;
  contactPhone?: string | null;
  contactLinkedIn?: string | null;
};

export type ReferralContactErrors = { email: string | null; phone: string | null; linkedin: string | null };

const cleanContactValue = (value: unknown): string | undefined => typeof value === "string" && value.trim() ? value.trim() : undefined;

/** Empty values are "not shared"; present invalid fields each return one plain message. */
export function referralContactErrors(input: ReferralContactInput): ReferralContactErrors {
  const email = cleanContactValue(input.contactEmail);
  const phone = cleanContactValue(input.contactPhone);
  const linkedin = cleanContactValue(input.contactLinkedIn);
  const emailResult = email === undefined ? null : referralContactEmailSchema.safeParse(email);
  const phoneResult = phone === undefined ? null : referralContactPhoneSchema.safeParse(phone);
  const linkedinResult = linkedin === undefined ? null : referralContactLinkedInSchema.safeParse(linkedin);
  return {
    email: emailResult && !emailResult.success ? "Enter a valid email address." : null,
    phone: phoneResult && !phoneResult.success ? "Enter a valid phone number." : null,
    linkedin: linkedinResult && !linkedinResult.success ? "Enter your LinkedIn profile link (linkedin.com/in/…)." : null,
  };
}

export function hasReferralContactInput(input: ReferralContactInput): boolean {
  return [input.contactEmail, input.contactPhone, input.contactLinkedIn].some(value => cleanContactValue(value) !== undefined);
}

/** Returns the trimmed, validated view or null when empty/invalid; errors are reported separately. */
export function referralContactFromInput(input: ReferralContactInput): ReferralContact | null {
  if (Object.values(referralContactErrors(input)).some(Boolean)) return null;
  const email = cleanContactValue(input.contactEmail) ?? null;
  const phone = cleanContactValue(input.contactPhone) ?? null;
  const linkedin = cleanContactValue(input.contactLinkedIn) ?? null;
  const parsed = referralContactSchema.safeParse({ email, phone, linkedin });
  return parsed.success ? parsed.data : null;
}

export const referralContactInputSchema = z.strictObject({
  contactEmail: referralContactEmailSchema.nullish(),
  contactPhone: referralContactPhoneSchema.nullish(),
  contactLinkedIn: referralContactLinkedInSchema.nullish(),
});
