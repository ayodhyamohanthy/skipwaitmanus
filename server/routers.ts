import { z } from "zod";
import { COOKIE_NAME } from "@shared/const";
import { getSessionCookieOptions } from "./_core/cookies";
import { systemRouter } from "./_core/systemRouter";
import { adminProcedure, protectedProcedure, publicProcedure, router, SESSION_CHECK_UNAVAILABLE_MESSAGE } from "./_core/trpc";
import { noShowBanEnabled } from "./noShowGate";
import { TRPCError } from "@trpc/server";
import * as ai from "./ai";
import * as db from "./db";
import { sdk } from "./_core/sdk";
import { revokeReferrerStepUpsForSessionToken } from "./referrerStepUp";
import { publicCatalogJobs } from "./testCatalogJobs";
const publicListJobs = publicCatalogJobs(db.listJobs);

/** D-057-referrer-continuity.revocation: the session cookie, never a body value. */
const logoutSessionToken = (cookieHeader: string | undefined): string | undefined => cookieHeader?.match(/(?:^|;\s*)app_session_id=([^;]+)/)?.[1];

const profileInput = z.object({ accountType: z.enum(["job_seeker", "referrer"]), headline: z.string().max(180).optional(), location: z.string().max(120).optional(), bio: z.string().max(4000).optional(), company: z.string().max(160).optional(), currentTitle: z.string().max(160).optional(), resumeUrl: z.string().url().optional().or(z.literal("")), skills: z.string().max(4000).optional(), experience: z.string().max(8000).optional(), expertise: z.string().max(4000).optional(), referralCapacity: z.number().int().min(0).max(20).optional() });
const retiredPrivateWorkflow = () => { throw new TRPCError({ code: "FORBIDDEN", message: "Use the private company referral flow for this action" }); };
const disabledReferralList = async (): Promise<Awaited<ReturnType<typeof db.listReferralRequests>>> => retiredPrivateWorkflow();
const disabledReferralCreate = async (): Promise<Awaited<ReturnType<typeof db.createReferralRequest>>> => retiredPrivateWorkflow();
const disabledReferralReview = async (): Promise<Awaited<ReturnType<typeof db.reviewReferralRequest>>> => retiredPrivateWorkflow();
const disabledReferralStats = async (): Promise<Awaited<ReturnType<typeof db.getDashboardStats>>> => retiredPrivateWorkflow();
const disabledMessageList = async (): Promise<Awaited<ReturnType<typeof db.listMessages>>> => retiredPrivateWorkflow();
const disabledMessageSend = async (): Promise<Awaited<ReturnType<typeof db.sendMessage>>> => retiredPrivateWorkflow();
export const appRouter = router({
  system: systemRouter,
  auth: router({
    // D-1141: the no-show warning is switched by the same read that decides whether the no-show
    // endpoints exist, and it travels with the session the client already asks for, so the copy and
    // the rule cannot disagree and no extra request is made.
    // AUTH-session-transient-503: a presented session whose account or revocation store read failed is
    // unavailable (503, retryable), never a signed-out null; no cookie or an invalid session still answers null.
    me: publicProcedure.query(opts => {
      if (opts.ctx.authUnavailable) throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: SESSION_CHECK_UNAVAILABLE_MESSAGE });
      return opts.ctx.user ? { ...opts.ctx.user, noShowBan: noShowBanEnabled() } : null;
    }),
    // D-057-referrer-continuity.revocation (packet step 7): a real sign-out ends the durable
    // session chain and its pending proof. A cookie-only clear is reported as a failure, never
    // as success; no session cookie is already-signed-out and stays idempotent.
    logout: publicProcedure.mutation(async ({ ctx }) => {
      const token = logoutSessionToken(ctx.req?.headers?.cookie);
      if (token) {
        try {
          await revokeReferrerStepUpsForSessionToken(token);
          await sdk.revokeSession(token);
        } catch {
          throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Sign-out could not be completed. Please try again." });
        }
      }
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
      return { success: true } as const;
    }),
  }),
  profile: router({ level: protectedProcedure.query(({ ctx }) => db.getSeekerLevel(ctx.user.id)), setLevel: protectedProcedure.input(z.object({ level: z.number().int().min(1).max(10).nullable() })).mutation(({ ctx, input }) => db.setSeekerLevel(ctx.user.id, input.level)), mine: protectedProcedure.query(({ ctx }) => db.getProfileByUserId(ctx.user.id)), save: protectedProcedure.input(profileInput).mutation(({ ctx, input }) => db.saveProfile(ctx.user.id, input)) }),
  talentConsent: router({
    preview: protectedProcedure.query(() => db.getTalentConsentPreview()),
    state: protectedProcedure.query(({ ctx }) => db.getTalentConsentState(ctx.user.id)),
    grant: protectedProcedure.input(z.object({ policyVersion: z.string().max(32), disclosedFields: z.array(z.enum(["headline","location","skills","experience","expertise"])).min(1), source: z.string().min(1).max(80) })).mutation(({ ctx, input }) => db.grantTalentDiscoveryConsent(ctx.user.id, input)),
    revoke: protectedProcedure.input(z.object({ reason: z.string().max(255).optional() }).optional()).mutation(({ ctx, input }) => db.revokeTalentDiscoveryConsent(ctx.user.id, input?.reason)),
    accessHistory: protectedProcedure.query(({ ctx }) => db.listTalentAccessHistory(ctx.user.id)),
    revokeEmployer: protectedProcedure.input(z.object({ employerUserId: z.number().int().positive() })).mutation(({ ctx, input }) => db.revokeTalentEmployerAccess(ctx.user.id, input.employerUserId)),
  }),
  jobs: router({ list: publicProcedure.input(z.object({ query: z.string().optional(), company: z.string().optional(), location: z.string().optional(), seniority: z.string().optional() }).optional()).query(({ input }) => publicListJobs(input ?? {})) }),
  // Administrators only: members never see a referrer list or ranking; referrers stay anonymous until they accept.
  community: router({ listReferrers: adminProcedure.input(z.object({ query: z.string().optional(), company: z.string().optional(), role: z.string().optional() }).optional()).query(({ input }) => db.listReferrers(input ?? {})) }),
  savedRoles: router({ list: protectedProcedure.query(({ ctx }) => db.listSavedRoles(ctx.user.id)), set: protectedProcedure.input(z.object({ jobId: z.number().int().positive(), saved: z.boolean() })).mutation(({ ctx, input }) => db.setSavedRole(ctx.user.id, input.jobId, input.saved)) }),
  referrals: router({ listMine: protectedProcedure.query(disabledReferralList), create: protectedProcedure.input(z.any()).mutation(disabledReferralCreate), review: protectedProcedure.input(z.any()).mutation(disabledReferralReview), stats: protectedProcedure.query(disabledReferralStats) }),
  messaging: router({ list: protectedProcedure.query(disabledMessageList), send: protectedProcedure.input(z.any()).mutation(disabledMessageSend) }),
  notifications: router({ list: protectedProcedure.query(({ ctx }) => db.listNotifications(ctx.user.id)), markRead: protectedProcedure.input(z.object({ notificationId: z.number().int().positive() })).mutation(({ ctx, input }) => db.markNotificationRead(ctx.user.id, input.notificationId)) }),
  ai: router({
    copilot: protectedProcedure.input(z.object({ message: z.string().min(1).max(2000) })).mutation(async ({ ctx, input }) => ({ reply: await ai.runCareerCopilot({ message: input.message, context: await db.getAiWorkspaceContext(ctx.user.id), canonicalPersonId: ctx.user.canonicalPersonId }) })),
    briefing: protectedProcedure.query(async ({ ctx }) => ai.createProactiveBrief({ context: await db.getAiWorkspaceContext(ctx.user.id), canonicalPersonId: ctx.user.canonicalPersonId })),
    matchReferrers: adminProcedure.input(z.object({ jobTitle: z.string().min(1), company: z.string().min(1) })).mutation(async ({ ctx, input }) => ai.matchReferrers({ ...input, context: await db.getAiWorkspaceContext(ctx.user.id), canonicalPersonId: ctx.user.canonicalPersonId })),
    draftReferralPitch: protectedProcedure.input(z.object({ jobTitle: z.string().min(1), company: z.string().min(1), referrerName: z.string().min(1), notes: z.string().min(1).max(2000) })).mutation(async ({ ctx, input }) => ({ draft: await ai.draftReferralPitch({ ...input, profile: await db.getProfileByUserId(ctx.user.id), canonicalPersonId: ctx.user.canonicalPersonId }) })),
    draftHiringManagerEmail: protectedProcedure.input(z.object({ candidateName: z.string().min(1).max(120), targetRoleUrl: z.string().url().max(2048), accomplished: z.string().max(500).optional(), measuredBy: z.string().max(500).optional(), byDoing: z.string().max(500).optional() })).mutation(async ({ ctx, input }) => ({ draft: await ai.draftHiringManagerEmail({ ...input, canonicalPersonId: ctx.user.canonicalPersonId }) })),
    referralFit: protectedProcedure.input(z.object({ candidateName: z.string().min(1), jobTitle: z.string().min(1), company: z.string().min(1), personalPitch: z.string().min(1).max(4000) })).mutation(({ ctx, input }) => ai.summarizeReferralFit({ ...input, canonicalPersonId: ctx.user.canonicalPersonId })),
  }),
});
export type AppRouter = typeof appRouter;
