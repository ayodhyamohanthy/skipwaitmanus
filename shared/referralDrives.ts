// D-177 / D-476: public-by-consent employee drives, never employee-only vacancies.
// These are syntax/privacy contracts, not employee or employer-ownership proof.
import { z } from "zod";
import { companyDomainSchema, companyIdentityFieldsSchema } from "./companies";

export { REFERRAL_DRIVES_ENABLED } from "./clientRouteFlags";
export const REFERRAL_DRIVE_TTL_DAYS = 30;
export const REFERRAL_DRIVE_TTL_MS = REFERRAL_DRIVE_TTL_DAYS * 24 * 60 * 60 * 1000;
export const REFERRAL_DRIVE_MAX_ROLES = 10;
/** WALL-front (D-569): the most live drives one public listing answers. */
export const REFERRAL_DRIVES_LIST_MAX = 50;

/** Application-supplied UTC clock; independent of calendar/DST and request timers. */
export function referralDriveExpiresAtFrom(now: Date): Date {
  const expiresAt = new Date(now.getTime() + REFERRAL_DRIVE_TTL_MS);
  if (!Number.isFinite(now.getTime()) || !Number.isFinite(expiresAt.getTime())) {
    throw new RangeError("A referral drive needs a valid publication time");
  }
  return expiresAt;
}

/** Server-generated opaque slug (at least 128 random bits), never a company slug. */
export const referralDriveSlugSchema = z.string().regex(/^[A-Za-z0-9_-]{22,64}$/, "Use the complete drive link");
export type ReferralDriveSlug = z.infer<typeof referralDriveSlugSchema>;

const text = (max: number) => z.string().trim().min(1).max(max);
const LOCAL_HOST = /(?:^|\.)(?:localhost|local|internal|invalid|test|example|onion|lan|home|arpa)$/i;
const PUBLIC_HOST = /^(?=.{4,255}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.(?:[a-z]{2,63}|xn--[a-z0-9](?:[a-z0-9-]{0,57}[a-z0-9])?)$/i;
const roleUrlSchema = z.string().min(1).max(2048).refine(value => {
  if (/[\s\\\u0000-\u001f\u007f]/.test(value)) return false;
  try {
    const url = new URL(value);
    const authority = value.match(/^https:\/\/([^/?#]+)/i)?.[1];
    return !!authority && !/[%@]/.test(authority) && url.protocol === "https:"
      && !url.username && !url.password && !url.port
      && PUBLIC_HOST.test(url.hostname) && !LOCAL_HOST.test(url.hostname);
  } catch { return false; }
}, "Use a public HTTPS job link without credentials or a private host");

export const referralDriveProvenanceSchema = z.enum(["career_portal_confirmed", "employee_shared"]);
export type ReferralDriveProvenance = z.infer<typeof referralDriveProvenanceSchema>;
const careerRoleSchema = z.strictObject({
  title: text(180), provenance: z.literal("career_portal_confirmed"), roleUrl: roleUrlSchema,
});
const sharedRoleSchema = z.strictObject({
  title: text(180), provenance: z.literal("employee_shared"), roleUrl: roleUrlSchema.nullable().optional(),
});

/** Backend must resolve any supplied link to the verified employee's company.
 * No link is required for employee-shared opportunities; no private email evidence. */
export const referralDriveRoleSchema = z.discriminatedUnion("provenance", [careerRoleSchema, sharedRoleSchema]);
export type ReferralDriveRole = z.infer<typeof referralDriveRoleSchema>;

/** Actor, company domain and directory enrichment all come from server proof.
 * UUID is immutable per canonical creator; conflicting retries must be refused. */
export const referralDriveCreateSchema = z.strictObject({
  title: text(180), teamSummary: text(2000),
  roles: z.array(referralDriveRoleSchema).min(1).max(REFERRAL_DRIVE_MAX_ROLES),
  publishAttestation: z.literal(true),
  // Match 0138's version/variant guard; z.uuid() also accepts nil/max sentinels.
  idempotencyKey: z.uuid().refine(value => /^[1-8]$/.test(value.charAt(14)) && /^[89ab]$/i.test(value.charAt(19)), "Use a versioned RFC UUID"),
});
export type ReferralDriveCreate = z.infer<typeof referralDriveCreateSchema>;

/** A slug identifies a drive, never grants co-hosting or request access.
 * Backend rechecks the canonical person's work-email proof and exact company. */
export const referralDriveCoHostJoinSchema = z.strictObject({ slug: referralDriveSlugSchema });
export type ReferralDriveCoHostJoin = z.infer<typeof referralDriveCoHostJoinSchema>;

const roleIdentity = { id: z.number().int().positive().max(4_294_967_295), position: z.number().int().min(1).max(REFERRAL_DRIVE_MAX_ROLES) };
export const publicReferralDriveRoleSchema = z.discriminatedUnion("provenance", [
  careerRoleSchema.extend(roleIdentity),
  sharedRoleSchema.extend({ ...roleIdentity, roleUrl: roleUrlSchema.nullable() }),
]);
export type PublicReferralDriveRole = z.infer<typeof publicReferralDriveRoleSchema>;

/** Strict public allow-list: no actor IDs, emails, co-host list or money fields.
 * Optional name/mark enrich a verified domain, never require a listed company.
 * employeeVerified is employee proof, not employer approval or endorsement.
 * Backend hides unpublished, expired and no-longer-authorized drives. */
export const publicReferralDriveSchema = z.strictObject({
  slug: referralDriveSlugSchema, companyDomain: companyDomainSchema,
  ...companyIdentityFieldsSchema.shape, employeeVerified: z.literal(true),
  title: text(180), teamSummary: text(2000),
  roles: z.array(publicReferralDriveRoleSchema).min(1).max(REFERRAL_DRIVE_MAX_ROLES),
  createdAt: z.iso.datetime(), publishedAt: z.iso.datetime(), expiresAt: z.iso.datetime(),
}).superRefine((drive, ctx) => {
  if (new Set(drive.roles.map(role => role.id)).size !== drive.roles.length
    || drive.roles.some((role, index) => role.position !== index + 1)) {
    ctx.addIssue({ code: "custom", path: ["roles"], message: "Drive roles need distinct IDs in consecutive position order" });
  }
  if (Date.parse(drive.publishedAt) < Date.parse(drive.createdAt)
    || Date.parse(drive.expiresAt) - Date.parse(drive.publishedAt) !== REFERRAL_DRIVE_TTL_MS) {
    ctx.addIssue({ code: "custom", path: ["expiresAt"], message: "A drive lasts exactly 30 days from publication" });
  }
});
export type PublicReferralDrive = z.infer<typeof publicReferralDriveSchema>;

/** GET /api/drives (WALL-front, D-569): the live drives listed beside wall posts. */
export const publicReferralDrivesResponseSchema = z.strictObject({
  drives: z.array(publicReferralDriveSchema).max(REFERRAL_DRIVES_LIST_MAX),
});
export type PublicReferralDrivesResponse = z.infer<typeof publicReferralDrivesResponseSchema>;
