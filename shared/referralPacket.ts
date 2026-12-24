import { z } from "zod";
import { isPostApprovalReferralStatus, referralStatuses } from "./referral";
import { readStoredVouchBasis, VOUCH_QUESTION, vouchFormAnswer } from "./referralVouch";
import { referralContactSchema } from "./referrerAskView";

/** REFER-packet (D-456): released by REFER-packet-release (D-497); false is the one-line rollback. */
export const REFERRAL_PACKET_ENABLED = true;

const sourceSchema = z.object({
  id: z.number().int().positive(),
  status: z.enum(referralStatuses),
  referrerId: z.number().int().positive(),
  candidateName: z.string().nullish(),
  targetRoleUrl: z.string().nullish(),
  pitch: z.string().nullish(),
  /** REFER-honest-vouch: the accepting referrer's stored answer; anything outside the contract reads as unanswered. */
  vouchBasis: z.string().nullish(),
  /** FIRSTVISIT-packet-contact (§2.8): accepted-view allow-listed contact details only. */
  candidateContact: referralContactSchema.nullish(),
  attachments: z.array(z.object({
    id: z.number().int().positive(), fileName: z.string().min(1), url: z.string().nullish(),
  })),
});

export const referralPacketSchema = z.strictObject({
  fields: z.array(z.strictObject({
    key: z.enum(["name", "email", "phone", "linkedin", "job", "relationship", "reasons"]),
    label: z.string().min(1),
    value: z.string().min(1),
  })),
  resume: z.strictObject({
    fileName: z.string().min(1),
    url: z.string().regex(/^\/api\/documents\/[1-9]\d*$/),
  }).nullable(),
});
export type ReferralPacketData = z.infer<typeof referralPacketSchema>;

function safeJobLink(value: string | null | undefined): string | null {
  if (!value?.trim()) return null;
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password ? value.trim() : null;
  } catch { return null; }
}

/** Presentation only: consumes the existing accepted thread, never fetches or derives private contact fields.
 * Linked attachments are the current allow-list's only active-access witness; an empty list cannot prove it.
 */
export function buildReferralPacket(source: object, viewerId: number | null | undefined): ReferralPacketData | null {
  const parsed = sourceSchema.safeParse(source);
  if (!parsed.success || !Number.isSafeInteger(viewerId) || viewerId !== parsed.data.referrerId) return null;
  const data = parsed.data;
  if (!isPostApprovalReferralStatus(data.status) || data.status === "closed") return null;
  if (data.attachments.length === 0 || data.attachments.some(file => file.url !== `/api/documents/${file.id}`)) return null;
  const fields: ReferralPacketData["fields"] = [];
  const name = data.candidateName?.trim();
  const job = safeJobLink(data.targetRoleUrl);
  // Preserve the seeker's words; select at most two non-empty reasons, never generate a pitch.
  const reasons = data.pitch?.split(/\r?\n/).map(line => line.trim()).filter(Boolean).slice(0, 2).join("\n");
  if (name) fields.push({ key: "name", label: "Full name", value: name });
  const contact = referralContactSchema.safeParse(data.candidateContact);
  if (contact.success) {
    if (contact.data.email) fields.push({ key: "email", label: "Email", value: contact.data.email });
    if (contact.data.phone) fields.push({ key: "phone", label: "Phone", value: contact.data.phone });
    if (contact.data.linkedin) fields.push({ key: "linkedin", label: "LinkedIn", value: contact.data.linkedin });
  }
  if (job) fields.push({ key: "job", label: "Job link", value: job });
  // The employer form's own question, answered in the referrer's own words at acceptance (D-511); a legacy
  // acceptance has no answer, and none is invented.
  const vouch = readStoredVouchBasis(data.vouchBasis);
  if (vouch) fields.push({ key: "relationship", label: VOUCH_QUESTION, value: vouchFormAnswer(vouch) });
  if (reasons) fields.push({ key: "reasons", label: "Seeker’s reasons", value: reasons });
  const resume = data.attachments.find(file => /\.(pdf|docx?|png|jpe?g)$/i.test(file.fileName));
  return referralPacketSchema.parse({
    fields,
    resume: resume ? { fileName: resume.fileName, url: resume.url } : null,
  });
}
