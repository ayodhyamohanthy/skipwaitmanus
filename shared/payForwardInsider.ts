import { z } from "zod";

/** D-476: the UI release owns activation after versioned D-057 employment proof. */
export const PAY_FORWARD_INSIDER_ENABLED = false;
export const PAY_FORWARD_INSIDER_PATH = "/api/account/pay-forward-insider";

export const payForwardInsiderQuerySchema = z.strictObject({
  requestId: z.string().regex(/^[1-9]\d{0,9}$/).transform(Number)
    .pipe(z.number().int().positive().max(2_147_483_647)),
});
export type PayForwardInsiderQuery = z.infer<typeof payForwardInsiderQuerySchema>;

/** An invitation to verify, never verification, identity access or a public milestone. */
export const payForwardInsiderResponseSchema = z.strictObject({ eligible: z.boolean() });
export type PayForwardInsiderResponse = z.infer<typeof payForwardInsiderResponseSchema>;

/** Longest company name a copied milestone names before it is shortened. */
export const PAYFORWARD_MILESTONE_COMPANY_MAX = 80;

function cleanMilestoneCompany(value: string | null | undefined): string {
  const cleaned = (value ?? "")
    .replace(/[\u0000-\u001F\u007F-\u009F]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length <= PAYFORWARD_MILESTONE_COMPANY_MAX) return cleaned;
  return `${cleaned.slice(0, PAYFORWARD_MILESTONE_COMPANY_MAX - 1).trimEnd()}…`;
}

/**
 * The one-line milestone the seeker may copy for themselves. SkipWait never
 * posts or sends it, and it claims nothing about a referral or an outcome.
 */
export function payForwardMilestoneText(companyName: string | null | undefined): string {
  const company = cleanMilestoneCompany(companyName);
  return company
    ? `An insider opened the door for me at ${company}. Now I'm paying it forward on SkipWait.`
    : "An insider opened the door for me. Now I'm paying it forward on SkipWait.";
}
