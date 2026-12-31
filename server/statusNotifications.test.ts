import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { PASS_REOPENED_EMAIL_LINE } from "../shared/alertCopy";
import { registerPrivateReferralRoutes, type PrivateReferralRouteDeps } from "./privateReferralRoutes";

const identity = { account: { id: 7, openId: "workos_referrer" }, primaryEmail: { emailAddress: "referrer@example.com" } };

function baseDeps(overrides: Partial<PrivateReferralRouteDeps> = {}): PrivateReferralRouteDeps {
  return {
    resolveIdentity: async () => identity,
    dataUrlToBuffer: () => Buffer.alloc(0),
    sanitizeDocumentName: (fileName: string) => fileName,
    storagePut: async () => ({ key: "test-key" }),
    storageGetSignedUrl: async () => "https://signed.test/key",
    createReferralAttachment: async () => ({ id: 1, fileName: "resume.pdf", mimeType: "application/pdf", fileSize: 1 }),
    createCompanyReferralRequest: async () => ({ requestId: 1, companyDomain: "acme.com", notifiedEmployees: 1 }),
    listCompanyReferralInbox: async () => [],
    claimCompanyReferralRequest: async () => ({ requestId: 1, claimed: true, jobSeekerId: 42, companyDomain: "acme.com" }),
    getClaimedCompanyReferralDetail: async () => undefined,
    listPublicCompanyOpportunities: async () => [],
    publishCompanyOpportunity: async () => ({}),
    ...overrides,
  };
}

function buildApp(deps: PrivateReferralRouteDeps) {
  const app = express();
  app.use(express.json());
  registerPrivateReferralRoutes(app, { getBlockedReferralRequestIds: async () => new Set<number>(), ...deps });
  return app;
}

async function flushMicrotasks() { await new Promise(resolve => setImmediate(resolve)); }

describe("referral status email + in-app notifications", () => {
  it("sends a claim email to the seeker and records a status notification", async () => {
    const emails: Array<{ to: string; subject: string; html: string }> = [];
    const notifications: Array<{ userId: number; category: string; title: string; body: string }> = [];
    const app = buildApp(baseDeps({
      getUserEmailById: async userId => (userId === 42 ? "seeker@example.com" : null),
      sendEmail: async input => { emails.push(input); return { sent: true }; },
      createNotification: async (userId, category, title, body) => { notifications.push({ userId, category, title, body }); },
    }));
    const response = await request(app).post("/api/company-referrals/9/claim").send();
    await flushMicrotasks();
    expect(response.status).toBe(200);
    expect(response.body.claimed).toBe(true);
    expect(emails).toHaveLength(1);
    expect(emails[0].to).toBe("seeker@example.com");
    expect(emails[0].subject).toContain("acme.com");
    expect(notifications).toHaveLength(1);
    expect(notifications[0]).toMatchObject({ userId: 42, category: "status", title: "Your referral request was claimed" });
  });

  it("a claim answers without the seeker's account id and the fallback in-app notice says claimed, not accepted", async () => {
    const notifications: Array<{ userId: number; body: string }> = [];
    const app = buildApp(baseDeps({ createNotification: async (userId, _category, _title, body) => { notifications.push({ userId, body }); } }));
    const response = await request(app).post("/api/company-referrals/9/claim").send();
    await flushMicrotasks();
    expect(response.status).toBe(200);
    // D-019(e): the referrer gets no seeker account id before acceptance.
    expect(response.body).toEqual({ requestId: 1, claimed: true, companyDomain: "acme.com" });
    expect(notifications).toHaveLength(1);
    expect(notifications[0]).toMatchObject({ userId: 42 });
    expect(notifications[0]?.body).toContain("claimed your private request");
    expect(notifications[0]?.body).not.toContain("accepted");
  });

  it("notifies the seeker on a one-click decline without leaking the decline reason", async () => {
    const emails: Array<{ to: string; subject: string; html: string }> = [];
    const notifications: Array<{ userId: number; category: string; title: string }> = [];
    const app = buildApp(baseDeps({
      oneClickReviewReferralRequest: async () => ({ status: "declined", companyDomain: "acme.com", jobSeekerId: 42, declineReason: "role_not_a_fit" }),
      getUserEmailById: async () => "seeker@example.com",
      sendEmail: async input => { emails.push(input); return { sent: true }; },
      createNotification: async (userId, category, title) => { notifications.push({ userId, category, title }); },
    }));
    const response = await request(app).post("/api/company-referrals/9/one-click-review").send({ decision: "declined", declineReason: "role_not_a_fit" });
    await flushMicrotasks();
    expect(response.status).toBe(200);
    expect(response.body.status).toBe("declined");
    expect(emails).toHaveLength(1);
    expect(emails[0].subject).toContain("Update on your referral request");
    expect(emails[0].subject).toContain("acme.com");
    expect(emails[0].html).not.toContain("role_not_a_fit");
    expect(emails[0].html).toContain("remains visible to other verified employees");
    expect(notifications[0].title).toContain("Update on your referral request");
  });

  it("notifies the seeker on a one-click approval", async () => {
    const emails: Array<{ to: string; subject: string }> = [];
    const notifications: Array<{ title: string }> = [];
    const app = buildApp(baseDeps({
      oneClickReviewReferralRequest: async () => ({ status: "approved", companyDomain: "acme.com", jobSeekerId: 42 }),
      getUserEmailById: async () => "seeker@example.com",
      sendEmail: async input => { emails.push(input); return { sent: true }; },
      createNotification: async (_userId, _category, title) => { notifications.push({ title }); },
    }));
    const response = await request(app).post("/api/company-referrals/9/one-click-review").send({ decision: "approved", ethicsConfirmed: true, vouchBasis: "known_work" });
    await flushMicrotasks();
    expect(response.status).toBe(200);
    expect(emails[0].subject).toContain("Your referral was accepted");
    expect(notifications[0].title).toContain("Your referral request was accepted at acme.com");
  });

  it("keeps the route successful when the email dep throws (fire-and-forget isolation)", async () => {
    let sendAttempts = 0;
    const app = buildApp(baseDeps({
      oneClickReviewReferralRequest: async () => ({ status: "approved", companyDomain: "acme.com", jobSeekerId: 42 }),
      getUserEmailById: async () => "seeker@example.com",
      sendEmail: async () => { sendAttempts += 1; throw new Error("smtp down"); },
      createNotification: async () => { throw new Error("db down"); },
    }));
    const response = await request(app).post("/api/company-referrals/9/one-click-review").send({ decision: "approved", ethicsConfirmed: true, vouchBasis: "known_work" });
    await flushMicrotasks();
    expect(response.status).toBe(200);
    expect(response.body.status).toBe("approved");
    expect(sendAttempts).toBe(1);
  });
});

// REFER-claimed-review-seeker-email: a referrer's accept or pass on the /referrer?request=<id> email
// landing emails the seeker with the same subjects and bodies the one-click and email-link paths send.
describe("claimed review sends the sibling seeker emails", () => {
  type SentEmail = { to: string; subject: string; html: string };
  type SentNotice = { userId: number; category: string; title: string; body: string };
  function setup(result: Record<string, unknown>, overrides: Partial<PrivateReferralRouteDeps> = {}) {
    const emails: SentEmail[] = [];
    const notifications: SentNotice[] = [];
    const app = buildApp(baseDeps({
      reviewReferralRequest: async () => result as Awaited<ReturnType<NonNullable<PrivateReferralRouteDeps["reviewReferralRequest"]>>>,
      getUserEmailById: async userId => (userId === 42 ? "seeker@example.com" : null),
      sendEmail: async input => { emails.push(input); return { sent: true }; },
      createNotification: async (userId, category, title, body) => { notifications.push({ userId, category, title, body }); },
      ...overrides,
    }));
    return { app, emails, notifications };
  }
  const review = (app: express.Express, body: object) => request(app).post("/api/company-referrals/9/review").send(body);

  it("emails the seeker an approval and keeps only the public response fields", async () => {
    const { app, emails, notifications } = setup({ status: "approved", revision: 4, replayed: false, vouchBasis: "known_work", jobSeekerId: 42, companyDomain: "acme.com" });
    const response = await review(app, { decision: "approved", ethicsConfirmed: true, vouchBasis: "known_work" });
    await flushMicrotasks();
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: "approved", revision: 4, replayed: false, vouchBasis: "known_work" });
    expect(emails).toHaveLength(1);
    expect(emails[0].to).toBe("seeker@example.com");
    expect(emails[0].subject).toBe("Your referral was accepted — acme.com");
    expect(emails[0].html).toBe("<p>A verified employee at <strong>acme.com</strong> accepted your private referral request.</p>");
    expect(notifications).toHaveLength(0);
  });

  it("emails the seeker a plain pass that says the request remains visible and strips the notice facts", async () => {
    const { app, emails, notifications } = setup({ status: "passed", replayed: false, reopened: false, jobSeekerId: 42, companyDomain: "acme.com" });
    const response = await review(app, { decision: "declined", message: "Not a fit right now." });
    await flushMicrotasks();
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: "passed", replayed: false });
    expect(response.body).not.toHaveProperty("jobSeekerId");
    expect(response.body).not.toHaveProperty("companyDomain");
    expect(response.body).not.toHaveProperty("reopened");
    expect(emails).toHaveLength(1);
    expect(emails[0].subject).toBe("Update on your referral request — acme.com");
    expect(emails[0].html).toBe("<p>Your request at <strong>acme.com</strong> remains visible to other verified employees.</p>");
    expect(notifications).toEqual([{ userId: 42, category: "status", title: "Update on your referral request — acme.com", body: "The employee can't help right now. Your request stays active for other employees." }]);
  });

  it("emails the seeker a rules decline naming the poster's line", async () => {
    const line = "We only hire people with 5+ years of experience.";
    const { app, emails, notifications } = setup({ status: "declined", replayed: false, line, ruleIndex: 1, declineMessage: line, jobSeekerId: 42, companyDomain: "acme.com" });
    const response = await review(app, { decision: "declined", declineRuleIndex: 1 });
    await flushMicrotasks();
    expect(response.status).toBe(200);
    expect(response.body.status).toBe("declined");
    expect(response.body).not.toHaveProperty("declineMessage");
    expect(response.body).not.toHaveProperty("jobSeekerId");
    expect(response.body).not.toHaveProperty("companyDomain");
    expect(emails).toHaveLength(1);
    expect(emails[0].subject).toBe("Update on your referral request — acme.com");
    expect(emails[0].html).toBe(`<p>The poster declined your request at <strong>acme.com</strong>. ${line}</p>`);
    expect(notifications).toEqual([{ userId: 42, category: "status", title: "Update on your referral request — acme.com", body: `The poster declined your request. ${line}` }]);
  });

  it("emails the seeker a reopened pass with the sibling reopened line", async () => {
    const { app, emails, notifications } = setup({ status: "passed", replayed: false, reopened: true, jobSeekerId: 42, companyDomain: "acme.com" });
    const response = await review(app, { decision: "declined" });
    await flushMicrotasks();
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: "passed", replayed: false });
    expect(emails).toHaveLength(1);
    expect(emails[0].subject).toBe("Update on your referral request — acme.com");
    expect(emails[0].html).toBe(`<p>The employee who was reviewing your request at <strong>acme.com</strong> can't take it on right now. ${PASS_REOPENED_EMAIL_LINE}</p>`);
    expect(notifications[0].body).toBe("The employee can't help right now. Your request stays active for other employees.");
  });

  it("a replayed decision sends no second email", async () => {
    const { app, emails } = setup({ status: "approved", revision: 4, replayed: true, vouchBasis: "known_work", jobSeekerId: 42, companyDomain: "acme.com" });
    const response = await review(app, { decision: "approved", ethicsConfirmed: true, vouchBasis: "known_work" });
    await flushMicrotasks();
    expect(response.status).toBe(200);
    expect(emails).toHaveLength(0);
  });

  it("keeps the route successful when the email dep throws on a claimed review", async () => {
    let sendAttempts = 0;
    const { app } = setup({ status: "approved", revision: 4, replayed: false, vouchBasis: "known_work", jobSeekerId: 42, companyDomain: "acme.com" }, {
      sendEmail: async () => { sendAttempts += 1; throw new Error("smtp down"); },
      createNotification: async () => { throw new Error("db down"); },
    });
    const response = await review(app, { decision: "approved", ethicsConfirmed: true, vouchBasis: "known_work" });
    await flushMicrotasks();
    expect(response.status).toBe(200);
    expect(response.body.status).toBe("approved");
    expect(sendAttempts).toBe(1);
  });
});
