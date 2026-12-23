import { z } from "zod";
import { companyDomainSchema } from "./companies";

// FLYWHEEL-colleague-invite: one shared release switch; no reward or referral grant.
// Released by FLYWHEEL-colleague-invite-release (D-475, D-538); rollback is setting this back to false.
export const COLLEAGUE_INVITE_ENABLED = true;
export const COLLEAGUE_INVITE_PATH = "/api/referrer/colleague-invite";
export const colleagueInviteQuerySchema = z.strictObject({});
export const colleagueInviteResponseSchema = z.strictObject({
  companyDomain: companyDomainSchema,
  waitingCount: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
});
export type ColleagueInvite = z.infer<typeof colleagueInviteResponseSchema>;

/** Public work-email entry only: no inviter, request, recipient or reward token. */
export function colleagueInviteUrl(companyDomain: string): string {
  const url = new URL("/referrer", "https://skipwait.me");
  url.searchParams.set("company", companyDomainSchema.parse(companyDomain));
  return url.href;
}
