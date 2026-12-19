// FIT-packet (D-553, packet docs/plans/DESK-strategy.md): the referrer's 30-second review facts.
//   GET /api/company-referrals/:requestId/fit-packet
// Composes only what the claimed-request detail already authorizes (assigned referrer, verified employee,
// not passed) with the seeker's profile function signals (never raw profile text) and the locked file's
// type and size (never its name before acceptance, D-019(e)). No score, no ranking, no invented fact.
import type { Express, Request, Response } from "express";
import { eq } from "drizzle-orm";
import { profiles, referralRequests, users } from "../drizzle/schema";
import { countWords } from "../shared/askQuality";
import {
  FIT_PACKET_NO_SCORE_NOTE, fitClaimedFacts, fitFieldMatch, fitPacketResponseSchema, fitVerifiedFacts,
  type FitPacketResponse,
} from "../shared/fitPacket";
import { normalizeReferralRoleTitle } from "../shared/referralTitle";
import { getClaimedCompanyReferralDetail, getDb } from "./db";
import { profileJobFunctions } from "./inboxEnrichment";

export type FitPacketAttachment = { fileName?: string | null; mimeType?: string | null; fileSize?: number | null };
export type FitPacketDetail = {
  id: number;
  title: string | null;
  targetRoleUrl: string | null;
  companyDomain: string;
  jobFunction: string | null;
  candidateMessage: string | null;
  candidateName?: string | null;
  attachments?: readonly FitPacketAttachment[];
};
export type FitPacketSeekerSignals = {
  emailPresent: boolean;
  currentTitle: string | null;
  headline: string | null;
  openTo: string | null;
};

/** Pure assembly of the strict packet from the authorized detail and the seeker's signals. */
export function buildFitPacket(input: { requestId: number; detail: FitPacketDetail; signals: FitPacketSeekerSignals }): FitPacketResponse {
  const { detail, signals } = input;
  const profileFunctions = profileJobFunctions({ currentTitle: signals.currentTitle, headline: signals.headline, openTo: signals.openTo });
  const noteWords = countWords(detail.candidateMessage ?? "");
  const attachments = detail.attachments ?? [];
  const resume = attachments.find(attachment => attachment.mimeType === "application/pdf") ?? attachments[0] ?? null;
  return fitPacketResponseSchema.parse({
    requestId: input.requestId,
    roleTitle: normalizeReferralRoleTitle(detail.title) ?? "Referral",
    companyDomain: detail.companyDomain.trim().toLowerCase(),
    verified: fitVerifiedFacts({
      emailPresent: signals.emailPresent,
      officialLink: Boolean(detail.targetRoleUrl?.trim()),
      resume: resume ? { mimeType: resume.mimeType, fileSize: resume.fileSize } : null,
      noteWords,
    }),
    claimed: fitClaimedFacts({ notePresent: noteWords > 0, resumePresent: Boolean(resume), profileFunctions }),
    match: fitFieldMatch({ roleFunction: detail.jobFunction, profileFunctions }),
    noScoreNote: FIT_PACKET_NO_SCORE_NOTE,
  });
}

export type FitPacketLoaderDeps = {
  getDetail: (userId: number, requestId: number) => Promise<FitPacketDetail | undefined>;
  loadSignals: (requestId: number) => Promise<FitPacketSeekerSignals>;
};

async function loadSignalsFromDb(requestId: number): Promise<FitPacketSeekerSignals> {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  const [request] = await db.select({ jobSeekerId: referralRequests.jobSeekerId }).from(referralRequests).where(eq(referralRequests.id, requestId)).limit(1);
  if (!request) throw new Error("Request unavailable");
  const [profile] = await db.select({ currentTitle: profiles.currentTitle, headline: profiles.headline, openTo: profiles.openTo }).from(profiles).where(eq(profiles.userId, request.jobSeekerId)).limit(1);
  const [account] = await db.select({ email: users.email }).from(users).where(eq(users.id, request.jobSeekerId)).limit(1);
  return {
    emailPresent: Boolean(account?.email?.trim()),
    currentTitle: profile?.currentTitle ?? null,
    headline: profile?.headline ?? null,
    openTo: profile?.openTo ?? null,
  };
}

const defaultLoaderDeps = (): FitPacketLoaderDeps => ({
  getDetail: (userId, requestId) => getClaimedCompanyReferralDetail(userId, requestId),
  loadSignals: loadSignalsFromDb,
});

/** The packet for one claimed request, or null when the request is not this referrer's to review. */
export async function getFitPacket(userId: number, requestId: number, overrides: Partial<FitPacketLoaderDeps> = {}): Promise<FitPacketResponse | null> {
  const deps = { ...defaultLoaderDeps(), ...overrides };
  const detail = await deps.getDetail(userId, requestId);
  if (!detail) return null;
  const signals = await deps.loadSignals(requestId);
  return buildFitPacket({ requestId, detail, signals });
}

export type FitPacketRouteDeps = {
  resolveIdentity: (req: Request) => Promise<{ account: { id: number } } | undefined>;
  loadFitPacket?: (userId: number, requestId: number) => Promise<FitPacketResponse | null>;
};

export function registerFitPacketRoutes(app: Express, deps: FitPacketRouteDeps): void {
  // The literal path is pinned by referrerSessionGate.test.ts; shared/fitPacket.ts pins the same shape for clients.
  app.get("/api/company-referrals/:requestId/fit-packet", async (req: Request, res: Response) => {
    res.set("Cache-Control", "private, no-store");
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in with your work email to review this request" });
      const requestId = Number(req.params.requestId);
      if (!Number.isInteger(requestId) || requestId <= 0) return res.status(404).json({ error: "This private request is not available to your verified employee account." });
      const load = deps.loadFitPacket ?? ((userId: number, id: number) => getFitPacket(userId, id));
      const packet = await load(identity.account.id, requestId);
      if (!packet) return res.status(404).json({ error: "This private request is not available to your verified employee account." });
      res.json(fitPacketResponseSchema.parse(packet));
    } catch {
      res.status(500).json({ error: "We could not load the fit packet" });
    }
  });
}
