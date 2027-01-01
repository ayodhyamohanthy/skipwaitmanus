// FIRSTVISIT-seeker-email-steps (packet §2.4): switch-gated referred email, review pre-acceptance view,
// and allow-list/privacy rules. Red-first tests: the switch and review summary did not exist before this row.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { referrerReviewAskSummarySchema } from "../shared/referrerAskView";
import { registerPrivateReferralRoutes } from "./privateReferralRoutes";
import { buildReferrerReviewAskSummary, emailStepsEnabled } from "./referrerAskView";

type Mail = { to: string; subject: string; html: string };
const identities = new Map([
  ["seeker", { account: { id: 1, openId: "seeker" } }],
  ["employee", { account: { id: 2, openId: "employee" } }],
  ["outsider", { account: { id: 3, openId: "outsider" } }],
]);
const flush = () => new Promise(resolve => setTimeout(resolve, 0));

function appFor(overrides: Record<string, unknown> = {}) {
  const app = express(); app.use(express.json());
  const mails: Mail[] = [];
  const updates: Array<{ userId: number; input: unknown }> = [];
  registerPrivateReferralRoutes(app, {
    resolveIdentity: async req => identities.get(String(req.header("x-test-user"))), dataUrlToBuffer: () => Buffer.from("pdf"), sanitizeDocumentName: value => value,
    storagePut: async () => ({ key: "private/resume.pdf" }), storageGetSignedUrl: async () => "https://signed.example/resume.pdf", createReferralAttachment: async () => ({ id: 1, fileName: "resume.pdf", mimeType: "application/pdf", fileSize: 3 }), getAccessibleReferralAttachment: async () => undefined,
    saveVerifiedWorkEmail: async () => ({ workEmailDomain: "acme.com" }), createCompanyReferralRequest: async () => ({ requestId: 81, companyDomain: "acme.com", notifiedEmployees: 1 }), listCompanyReferralInbox: async () => [], claimCompanyReferralRequest: async () => ({ requestId: 81, claimed: true }), getClaimedCompanyReferralDetail: async () => undefined,
    listPublicCompanyOpportunities: async () => [], publishCompanyOpportunity: async () => ({ id: 1 }),
    prepareReferrerReviewEmailNotifications: async () => [], sendReferrerReviewEmail: async () => ({ sent: true, reason: "sent" }),
    resolveReferrerReviewEmailLink: async (userId: number, linkToken: string) => { if (userId !== 2 || linkToken !== "b".repeat(48)) throw new Error("This private review link is unavailable"); return { requestId: 81 }; },
    getBlockedReferralRequestIds: async () => new Set<number>(),
    updateReferralProgress: async (userId: number, input: unknown) => { updates.push({ userId, input }); const body = input as { status: string }; return body.status === "intro_made"
      ? { status: "intro_made" as const, changed: true, jobSeekerId: 1, companyDomain: "acme.com", roleTitle: "Product Designer" }
      : { status: body.status as "interview", changed: true, jobSeekerId: 1, companyDomain: "acme.com", roleTitle: "Product Designer" }; },
    getUserEmailById: async (userId: number) => userId === 1 ? "seeker@example.com" : null,
    sendEmail: async (input: Mail) => { mails.push(input); return { sent: true, reason: "sent" }; },
    ...overrides,
  } as Parameters<typeof registerPrivateReferralRoutes>[1]);
  return { app, mails, updates };
}

afterEach(() => { vi.unstubAllEnvs(); });

describe("FIRSTVISIT_EMAIL_STEPS_ENABLED switch", () => {
  it("is off unless the exact value is true", () => {
    expect(emailStepsEnabled({} as NodeJS.ProcessEnv)).toBe(false);
    expect(emailStepsEnabled({ FIRSTVISIT_EMAIL_STEPS_ENABLED: "false" } as NodeJS.ProcessEnv)).toBe(false);
    expect(emailStepsEnabled({ FIRSTVISIT_EMAIL_STEPS_ENABLED: "1" } as NodeJS.ProcessEnv)).toBe(false);
    expect(emailStepsEnabled({ FIRSTVISIT_EMAIL_STEPS_ENABLED: "true" } as NodeJS.ProcessEnv)).toBe(true);
  });
});

describe("seeker email when a referral is marked Referred", () => {
  it("sends nothing while the switch is off and keeps the progress response shape", async () => {
    vi.stubEnv("FIRSTVISIT_EMAIL_STEPS_ENABLED", "false");
    vi.stubEnv("PUBLIC_BASE_URL", "https://skipwait.me");
    const { app, mails } = appFor();
    const response = await request(app).post("/api/company-referrals/81/progress").set("x-test-user", "employee").send({ status: "intro_made" });
    await flush();
    expect(response.status).toBe(200);
    expect(response.body.progress).toEqual({ status: "intro_made", changed: true });
    expect(JSON.stringify(response.body)).not.toMatch(/jobSeekerId|companyDomain|roleTitle|seeker@example/);
    expect(mails).toEqual([]);
  });

  it("emails the seeker once with a direct conversation link when a referrer marks Referred and the switch is on", async () => {
    vi.stubEnv("FIRSTVISIT_EMAIL_STEPS_ENABLED", "true");
    vi.stubEnv("PUBLIC_BASE_URL", "https://skipwait.me");
    const { app, mails } = appFor();
    const response = await request(app).post("/api/company-referrals/81/progress").set("x-test-user", "employee").send({ status: "intro_made", referenceId: "TC-4410" });
    await flush();
    expect(response.status).toBe(200);
    expect(response.body.progress).toEqual({ status: "intro_made", changed: true });
    expect(mails).toHaveLength(1);
    expect(mails[0].to).toBe("seeker@example.com");
    expect(mails[0].subject).toBe("You've been referred at acme.com");
    expect(mails[0].html).toContain("https://skipwait.me/conversation/81");
    expect(mails[0].html).toContain("Open your referral conversation");
    expect(mails[0].html).not.toMatch(/\bcredit(s)?\b|\bask(s|ed)?\b/i);
  });

  it("does not email for a replay, another milestone, or when the seeker marks progress themselves", async () => {
    vi.stubEnv("FIRSTVISIT_EMAIL_STEPS_ENABLED", "true");
    vi.stubEnv("PUBLIC_BASE_URL", "https://skipwait.me");
    const replay = appFor({ updateReferralProgress: async () => ({ status: "intro_made", changed: false, jobSeekerId: 1, companyDomain: "acme.com" }) });
    expect((await request(replay.app).post("/api/company-referrals/81/progress").set("x-test-user", "employee").send({ status: "intro_made" })).status).toBe(200);
    await flush(); expect(replay.mails).toEqual([]);

    const later = appFor();
    expect((await request(later.app).post("/api/company-referrals/81/progress").set("x-test-user", "employee").send({ status: "interview" })).status).toBe(200);
    await flush(); expect(later.mails).toEqual([]);

    const self = appFor();
    expect((await request(self.app).post("/api/company-referrals/81/progress").set("x-test-user", "seeker").send({ status: "intro_made" })).status).toBe(200);
    await flush(); expect(self.mails).toEqual([]);
  });

  it("escapes the company domain in the referred email", async () => {
    vi.stubEnv("FIRSTVISIT_EMAIL_STEPS_ENABLED", "true");
    vi.stubEnv("PUBLIC_BASE_URL", "https://skipwait.me");
    const { app, mails } = appFor({ updateReferralProgress: async () => ({ status: "intro_made", changed: true, jobSeekerId: 1, companyDomain: "acme.com<img src=x>" }) });
    await request(app).post("/api/company-referrals/81/progress").set("x-test-user", "employee").send({ status: "intro_made" });
    await flush();
    expect(mails).toHaveLength(1);
    expect(mails[0].subject).toBe("You've been referred at acme.com<img src=x>");
    expect(mails[0].html).toContain("acme.com&lt;img src=x&gt;");
    expect(mails[0].html).not.toContain("<img");
  });
});

describe("allow-listed pre-acceptance request summary", () => {
  const allowListed = { roleTitle: "Product Designer", companyDomain: "acme.com", note: "I led two launches.", lockedFileCount: 2, targetRoleUrl: null };

  it("builds only role, company, note and locked file count; never the seeker name or file names/ids", () => {
    const result = buildReferrerReviewAskSummary({
      id: 81,
      title: "  Product Designer  ",
      companyDomain: "acme.com",
      candidateMessage: "  I led two launches.  ",
      candidateName: "Ada Secret",
      attachments: [
        { id: 501, fileName: "Ada Resume.pdf", mimeType: "application/pdf", fileSize: 100 },
        { id: 502, fileName: "Portfolio.pdf", mimeType: "application/pdf", fileSize: 200 },
      ],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.view).toEqual(allowListed);
    const json = JSON.stringify(result.view);
    expect(json).not.toContain("Ada");
    expect(json).not.toContain("Resume");
    expect(json).not.toContain("fileKey");
    expect(Object.keys(result.view).sort()).toEqual(["companyDomain", "lockedFileCount", "note", "roleTitle", "targetRoleUrl"]);
    expect(referrerReviewAskSummarySchema.parse(result.view)).toEqual(allowListed);
  });

  // REFER-email-review-job-link (D-5700): the summary carries the job posting URL so the review page can link it.
  it("carries a safe http(s) targetRoleUrl and no other job field", () => {
    const result = buildReferrerReviewAskSummary({
      id: 81,
      title: "Product Designer",
      companyDomain: "acme.com",
      candidateMessage: "I led two launches.",
      targetRoleUrl: "https://careers.acme.com/jobs/design",
      candidateName: "Ada Secret",
      attachments: [
        { id: 501, fileName: "Ada Resume.pdf", mimeType: "application/pdf", fileSize: 100 },
        { id: 502, fileName: "Portfolio.pdf", mimeType: "application/pdf", fileSize: 200 },
      ],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.view).toEqual({ ...allowListed, targetRoleUrl: "https://careers.acme.com/jobs/design" });
    expect(Object.keys(result.view).sort()).toEqual(["companyDomain", "lockedFileCount", "note", "roleTitle", "targetRoleUrl"]);
    const json = JSON.stringify(result.view);
    expect(json).not.toContain("Ada");
    expect(json).not.toContain("Resume");
  });

  it.each(["javascript:alert(1)", "data:text/html,hi", "ftp://careers.acme.com/jobs/design", "not a link", "   "])(
    "turns a non-http(s) targetRoleUrl (%s) into null",
    where => {
      const result = buildReferrerReviewAskSummary({
        id: 81,
        title: "Product Designer",
        companyDomain: "acme.com",
        candidateMessage: "I led two launches.",
        targetRoleUrl: where,
        attachments: [{ id: 501 }],
      });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.view.targetRoleUrl).toBeNull();
    },
  );

  it("refuses extra fields and negative counts at the shared contract", () => {
    expect(referrerReviewAskSummarySchema.safeParse({ ...allowListed, candidateName: "Ada" }).success).toBe(false);
    expect(referrerReviewAskSummarySchema.safeParse({ ...allowListed, fileName: "Ada Resume.pdf" }).success).toBe(false);
    expect(referrerReviewAskSummarySchema.safeParse({ ...allowListed, lockedFileCount: -1 }).success).toBe(false);
  });

  it("serves the summary on GET /api/referrer-review-links/:token only while the switch is on", async () => {
    const resolve = async () => ({ requestId: 81, ask: allowListed });
    const off = appFor({ resolveReferrerReviewEmailLink: resolve });
    vi.stubEnv("FIRSTVISIT_EMAIL_STEPS_ENABLED", "false");
    const offResponse = await request(off.app).get(`/api/referrer-review-links/${"b".repeat(48)}`).set("x-test-user", "employee");
    expect(offResponse.status).toBe(200);
    expect(offResponse.body).toEqual({ review: { ready: true, requestId: 81, decisions: ["approved", "role_not_a_fit", "cannot_support", "timing"] } });
    expect(JSON.stringify(offResponse.body)).not.toContain("Product Designer");

    const on = appFor({ resolveReferrerReviewEmailLink: resolve });
    vi.stubEnv("FIRSTVISIT_EMAIL_STEPS_ENABLED", "true");
    const onResponse = await request(on.app).get(`/api/referrer-review-links/${"b".repeat(48)}`).set("x-test-user", "employee");
    expect(onResponse.status).toBe(200);
    expect(onResponse.body).toEqual({ review: { ready: true, requestId: 81, decisions: ["approved", "role_not_a_fit", "cannot_support", "timing"], ask: allowListed } });
    expect(onResponse.headers["cache-control"]).toBe("private, no-store");
    expect(JSON.stringify(onResponse.body)).not.toMatch(/candidateName|candidateMessage|fileName|fileId|Ada/);
  });

  it("keeps the summary out when the resolver returns none or the switch is off for the page API", async () => {
    const { app } = appFor();
    vi.stubEnv("FIRSTVISIT_EMAIL_STEPS_ENABLED", "true");
    const response = await request(app).get(`/api/referrer-review-links/${"b".repeat(48)}`).set("x-test-user", "employee");
    expect(response.status).toBe(200);
    expect(response.body.review).toEqual({ ready: true, requestId: 81, decisions: ["approved", "role_not_a_fit", "cannot_support", "timing"] });
  });
});
