import { z } from "zod";

/**
 * REFER-portal-kit (D-556, packet docs/plans/FEATURE-map-gaps.md): the accepted referral packet as one
 * paste-ready block for the employer's own referral form or a referral email to a recruiter. It rides the
 * internal programme (D-553): SkipWait submits nothing for the referrer, and the referral is then tracked
 * here through "Referred" and the ATS receipt proof.
 *
 * Presentation only. It reads the access-gated packet the conversation already holds, so it can never
 * show more than the packet does, and it never adds a field, an email or a résumé line of its own.
 */

/** The order referral forms ask: who they are, how to reach them, the role, how you know them, why. */
export const PORTAL_KIT_FIELD_ORDER = ["name", "email", "phone", "linkedin", "job", "relationship", "reasons"] as const;

/** Any packet: the live one today, and the one that also carries seeker-shared contact fields later. */
const sourceSchema = z.object({
  fields: z.array(z.object({
    key: z.string().min(1),
    label: z.string().trim().min(1),
    value: z.string().trim().min(1),
  })),
});
export type PortalKitSource = z.input<typeof sourceSchema>;

export const portalKitSchema = z.strictObject({
  copyAll: z.string().min(1),
  fieldCount: z.number().int().positive(),
  /** False until the seeker shares an email in this request; most referral forms ask for one. */
  emailShared: z.boolean(),
});
export type PortalKitData = z.infer<typeof portalKitSchema>;

const known: readonly string[] = PORTAL_KIT_FIELD_ORDER;
const rank = (key: string): number => {
  const index = known.indexOf(key);
  return index === -1 ? known.length : index;
};

/** One field as the form would want it typed: a question is answered after a space, a list goes under its label. */
export function portalKitLine(field: { label: string; value: string }): string {
  const label = field.label.trim();
  const value = field.value.trim();
  const separator = label.endsWith("?") ? "" : ":";
  return `${label}${separator}${value.includes("\n") ? "\n" : " "}${value}`;
}

export function buildPortalKit(packet: PortalKitSource | null | undefined): PortalKitData | null {
  if (!packet) return null;
  const parsed = sourceSchema.safeParse(packet);
  if (!parsed.success || parsed.data.fields.length === 0) return null;
  // A stable sort keeps the packet's own order inside a rank, so fields added later keep their place.
  const fields = parsed.data.fields
    .map((field, index) => ({ field, index }))
    .sort((a, b) => rank(a.field.key) - rank(b.field.key) || a.index - b.index)
    .map(({ field }) => field);
  return portalKitSchema.parse({
    copyAll: fields.map(portalKitLine).join("\n"),
    fieldCount: fields.length,
    emailShared: fields.some(field => field.key === "email"),
  });
}
