import { getTableColumns } from "drizzle-orm";
import type { MySqlTable } from "drizzle-orm/mysql-core";
import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { jobs, personalReferralInvites, referralRequests, referralShareCards } from "../drizzle/schema";
import { draftSmartReferralPitch, smartPitchFallback } from "./ai";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";
import { getOrCreateReferralShareCard as createShareCardRow, getPublicReferralShareCard as readPublicShareCard, getReferralShareCardState as readShareCardState, revokeReferralShareCard as revokeShareCardRow } from "./db";
import { registerPrivateReferralRoutes } from "./privateReferralRoutes";

const dbMocks = vi.hoisted(() => ({ drizzle: vi.fn(), createPool: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: dbMocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: dbMocks.createPool }));

describe("Smart Pitch and referral share cards", () => {
  const originEnv = { PUBLIC_BASE_URL: process.env.PUBLIC_BASE_URL, WORKOS_REDIRECT_URI: process.env.WORKOS_REDIRECT_URI };
  beforeEach(() => { process.env.WORKOS_REDIRECT_URI = "https://skipwait.me/api/auth/workos/callback"; delete process.env.PUBLIC_BASE_URL; });
  afterEach(() => { for (const [key, value] of Object.entries(originEnv)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } });
  const identities = new Map([
    ["seeker", { account: { id: 1, openId: "workos-seeker" } }],
    ["referrer", { account: { id: 2, openId: "workos-referrer" } }],
    ["outsider", { account: { id: 3, openId: "workos-outsider" } }],
  ]);

  function appFor() {
    const app = express(); app.use(express.json());
    const tokens = ["a".repeat(32), "b".repeat(32), "c".repeat(32), "d".repeat(32)];
    let active = false;
    let currentToken: string | null = null;
    let issued = 0;
    let signedUrlCalls = 0;
    const createCalls: number[] = [];
    const revokeCalls: number[] = [];
    const authorize = (userId: number, requestId: number) => { if (requestId !== 901 || (userId !== 1 && userId !== 2)) throw new Error("You are not part of this private referral"); };
    registerPrivateReferralRoutes(app, {
      resolveIdentity: async req => identities.get(String(req.header("x-test-user"))), dataUrlToBuffer: () => Buffer.from("pdf"), sanitizeDocumentName: value => value,
      storagePut: async () => ({ key: "private/resume.pdf" }), storageGetSignedUrl: async () => { signedUrlCalls += 1; return "https://signed.example/private-resume.pdf"; },
      createReferralAttachment: async () => ({ id: 1, fileName: "resume.pdf", mimeType: "application/pdf", fileSize: 3 }), getAccessibleReferralAttachment: async () => undefined,
      saveVerifiedWorkEmail: async () => ({ workEmailDomain: "acme.com" }), createCompanyReferralRequest: async () => ({ requestId: 901, companyDomain: "acme.com", notifiedEmployees: 0 }), listCompanyReferralInbox: async () => [], claimCompanyReferralRequest: async () => ({ requestId: 901, claimed: true }), getClaimedCompanyReferralDetail: async () => undefined,
      listPublicCompanyOpportunities: async () => [], publishCompanyOpportunity: async () => ({ id: 1 }),
      getOwnedResumeAttachmentForPitch: async (userId, attachmentId) => { if (userId !== 1 || attachmentId !== 55) throw new Error("Your private resume is unavailable"); return { id: 55, fileKey: "private/seeker-resume.docx", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }; },
      draftSmartReferralPitch: async input => input.resumeMimeType === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ? smartPitchFallback(input) : "A private editable draft.",
      // The active token is kept across calls; a new token is issued only when no active card exists.
      getOrCreateReferralShareCard: async (userId, requestId) => {
        authorize(userId, requestId); createCalls.push(userId);
        if (active && currentToken) return { shareToken: currentToken, companyDomain: "acme.com", status: "approved", isActive: true, created: false };
        currentToken = tokens[issued++] ?? String(issued).repeat(32); active = true;
        return { shareToken: currentToken, companyDomain: "acme.com", status: "approved", isActive: true, created: true };
      },
      getReferralShareCardState: async (userId, requestId) => { authorize(userId, requestId); return active && currentToken ? { active: true, shareToken: currentToken } : { active: false, shareToken: null }; },
      revokeReferralShareCard: async (userId, requestId) => { authorize(userId, requestId); const revoked = active; active = false; revokeCalls.push(userId); return { revoked }; },
      getPublicReferralShareCard: async token => token === currentToken && active ? { companyDomain: "acme.com", status: "approved" } : token === tokens[0] && issued === 0 && !active ? { companyDomain: "acme.com", status: "approved" } : undefined,
    });
    return { app, createCalls, revokeCalls, signedUrlCalls: () => signedUrlCalls };
  }

  it("allows only a resume owner to obtain a draft and returns the editable fallback for a non-PDF without requesting a signed URL", async () => {
    const { app, signedUrlCalls } = appFor();
    const draft = await request(app).post("/api/smart-pitch").set("x-test-user", "seeker").send({ attachmentId: 55, targetRoleUrl: "https://careers.acme.com/jobs/design" });
    expect(draft.status).toBe(200); expect(draft.body.draft).toContain("opportunity at careers.acme.com"); expect(signedUrlCalls()).toBe(0); expect(JSON.stringify(draft.body)).not.toContain("private-resume");
    expect((await request(app).post("/api/smart-pitch").set("x-test-user", "referrer").send({ attachmentId: 55, targetRoleUrl: "https://careers.acme.com/jobs/design" })).status).toBe(403);
  });

  it("returns the local editable fallback whenever a resume cannot be analyzed", async () => {
    const fallback = smartPitchFallback({ companyDomain: "acme.com" });
    await expect(draftSmartReferralPitch({ companyDomain: "acme.com", targetRoleUrl: "https://careers.acme.com/jobs/design", resumeMimeType: "image/png" })).resolves.toBe(fallback);
  });

  it("limits social-card creation and revocation to accepted participants, while public resolution contains only company-level acceptance copy", async () => {
    const { app, createCalls, revokeCalls } = appFor();
    expect((await request(app).post("/api/referral-share-cards/901")).status).toBe(401);
    expect((await request(app).delete("/api/referral-share-cards/901")).status).toBe(401);
    expect((await request(app).post("/api/referral-share-cards/901").set("x-test-user", "outsider")).status).toBe(403);
    const created = await request(app).post("/api/referral-share-cards/901").set("x-test-user", "seeker");
    expect(created.status).toBe(201); expect(created.body).toMatchObject({ shareToken: "a".repeat(32), companyDomain: "acme.com", status: "accepted" }); expect(JSON.stringify(created.body)).not.toMatch(/seeker|referrer|requestId|queue/i); expect(createCalls).toEqual([1]);
    const publicCard = await request(app).get(`/api/referral-share-cards/public/${"a".repeat(32)}`);
    expect(publicCard.status).toBe(200); expect(publicCard.body).toEqual({ card: { companyDomain: "acme.com", status: "accepted" } }); expect(JSON.stringify(publicCard.body)).not.toMatch(/token|request|user|email|queue/i);
    const previewHtml = await request(app).get(`/share-card/${"a".repeat(32)}`);
    expect(previewHtml.status).toBe(200); expect(previewHtml.text).toContain('property="og:image"'); expect(previewHtml.text).toContain("Accepted at acme.com"); expect(previewHtml.text).not.toMatch(/seeker|referrer|requestId|queue/i);
    const previewImage = await request(app).get(`/api/referral-share-cards/public/${"a".repeat(32)}/image.png`);
    expect(previewImage.status).toBe(200); expect(previewImage.headers["content-type"]).toMatch(/image\/png/);
    // Server share previews ship the product token system, not a legacy palette:
    // paper (#f4f4f1), ink (#131311), and one signal red (#e8442e).
    const previewBrand = previewHtml.text;
    for (const banned of ["#0000ff", "#ededff", "#c2c2ff", "#e0e0ff", "#fffc52", "#0b57d0", "#dbeafe", "#f5f4ef", "#191713", "#3f3b33", "#625d52", "#e2ddd2", "#f9e4de"]) {
      expect(previewBrand).not.toContain(banned);
    }
    for (const expected of ["#f4f4f1", "#131311", "#e8442e"]) expect(previewBrand).toContain(expected);
    expect((await request(app).delete("/api/referral-share-cards/901").set("x-test-user", "outsider")).status).toBe(403);
    expect((await request(app).delete("/api/referral-share-cards/901").set("x-test-user", "referrer")).body).toEqual({ revoked: true }); expect(revokeCalls).toEqual([2]);
    expect((await request(app).get(`/api/referral-share-cards/public/${"a".repeat(32)}`)).status).toBe(404);
  });

  it("attributes public share-card joins to the sharer through their existing invite code", async () => {
    const { app } = appFor();
    const plain = await request(app).get(`/api/referral-share-cards/public/${"a".repeat(32)}`);
    expect(plain.body).toEqual({ card: { companyDomain: "acme.com", status: "accepted" } });
    expect(plain.body.card).not.toHaveProperty("inviteCode");
  });

  it("passes the sharer invite code through public resolution and the SSR join link without leaking internals", async () => {
    const app = express(); app.use(express.json());
    registerPrivateReferralRoutes(app, {
      resolveIdentity: async () => undefined, dataUrlToBuffer: () => Buffer.from("pdf"), sanitizeDocumentName: value => value,
      storagePut: async () => ({ key: "k" }), storageGetSignedUrl: async () => "https://signed.example/k",
      createReferralAttachment: async () => ({ id: 1, fileName: "r.pdf", mimeType: "application/pdf", fileSize: 1 }), getAccessibleReferralAttachment: async () => undefined,
      getPublicReferralShareCard: async () => ({ companyDomain: "acme.com", status: "approved", inviteCode: "r1-deadbeef" }),
    });
    const resolved = await request(app).get(`/api/referral-share-cards/public/${"b".repeat(32)}`);
    expect(resolved.status).toBe(200);
    expect(resolved.body).toEqual({ card: { companyDomain: "acme.com", status: "accepted", inviteCode: "r1-deadbeef" } });
    expect(JSON.stringify(resolved.body)).not.toMatch(/token|requestId|userId|email|queue/i);
    const page = await request(app).get(`/share-card/${"b".repeat(32)}`);
    expect(page.status).toBe(200);
    expect(page.text).toContain("/start?invite=r1-deadbeef");
    expect(page.text).toContain("Get your own referral");
  });

  it("builds the share-card URL from the configured public origin, never a spoofed request host", async () => {
    const prev = { PUBLIC_BASE_URL: process.env.PUBLIC_BASE_URL, WORKOS_REDIRECT_URI: process.env.WORKOS_REDIRECT_URI };
    process.env.WORKOS_REDIRECT_URI = "https://skipwait.me/api/auth/workos/callback"; delete process.env.PUBLIC_BASE_URL;
    try {
      const { app } = appFor();
      const res = await request(app).post("/api/referral-share-cards/901").set("x-test-user", "seeker").set("Host", "evil.example");
      expect(res.status).toBe(201); expect(res.body.shareUrl).toBe("https://skipwait.me/share-card/" + "a".repeat(32));
    } finally {
      for (const [key, value] of Object.entries(prev)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    }
  });

  it("reuses the active share link on every copy so earlier posts keep working", async () => {
    const { app } = appFor();
    const first = await request(app).post("/api/referral-share-cards/901").set("x-test-user", "seeker");
    expect(first.status).toBe(201);
    expect(first.body).toEqual({ shareToken: "a".repeat(32), shareUrl: "https://skipwait.me/share-card/" + "a".repeat(32), companyDomain: "acme.com", status: "accepted" });
    const second = await request(app).post("/api/referral-share-cards/901").set("x-test-user", "seeker");
    expect(second.status).toBe(200);
    expect(second.body).toEqual(first.body);
    // A link made by one participant stays the active link when copied again.
    const referrerCopy = await request(app).post("/api/referral-share-cards/901").set("x-test-user", "referrer");
    expect(referrerCopy.status).toBe(200);
    expect(referrerCopy.body.shareUrl).toBe(first.body.shareUrl);
  });

  it("turning the link off kills the old link and making it again gives a new one", async () => {
    const { app } = appFor();
    const first = await request(app).post("/api/referral-share-cards/901").set("x-test-user", "seeker");
    const oldToken = first.body.shareToken as string;
    expect((await request(app).get(`/api/referral-share-cards/public/${oldToken}`)).status).toBe(200);
    expect((await request(app).delete("/api/referral-share-cards/901").set("x-test-user", "seeker")).body).toEqual({ revoked: true });
    expect((await request(app).get(`/api/referral-share-cards/public/${oldToken}`)).status).toBe(404);
    expect((await request(app).get(`/share-card/${oldToken}`)).status).toBe(404);
    // Revoking again is safe and changes nothing.
    expect((await request(app).delete("/api/referral-share-cards/901").set("x-test-user", "seeker")).body).toEqual({ revoked: false });
    const again = await request(app).post("/api/referral-share-cards/901").set("x-test-user", "seeker");
    expect(again.status).toBe(201);
    expect(again.body.shareToken).toBe("b".repeat(32));
    expect(again.body.shareToken).not.toBe(oldToken);
    expect(again.body.shareUrl).not.toBe(first.body.shareUrl);
    expect((await request(app).get(`/api/referral-share-cards/public/${String(again.body.shareToken)}`)).status).toBe(200);
    expect((await request(app).get(`/api/referral-share-cards/public/${oldToken}`)).status).toBe(404);
  });

  it("GET reads the participant's own link state, private and with no internals", async () => {
    const { app } = appFor();
    expect((await request(app).get("/api/referral-share-cards/901")).status).toBe(401);
    expect((await request(app).get("/api/referral-share-cards/abc").set("x-test-user", "seeker")).status).toBe(400);
    expect((await request(app).get("/api/referral-share-cards/0").set("x-test-user", "seeker")).status).toBe(400);
    expect((await request(app).get("/api/referral-share-cards/901").set("x-test-user", "outsider")).status).toBe(403);
    const off = await request(app).get("/api/referral-share-cards/901").set("x-test-user", "seeker");
    expect(off.status).toBe(200);
    expect(off.headers["cache-control"]).toBe("private, no-store");
    expect(off.body).toEqual({ active: false, shareUrl: null });
    const created = await request(app).post("/api/referral-share-cards/901").set("x-test-user", "seeker");
    const on = await request(app).get("/api/referral-share-cards/901").set("x-test-user", "seeker");
    expect(on.status).toBe(200);
    expect(on.headers["cache-control"]).toBe("private, no-store");
    expect(on.body).toEqual({ active: true, shareUrl: created.body.shareUrl });
    for (const body of [off.body, on.body]) {
      expect(Object.keys(body).sort()).toEqual(["active", "shareUrl"]);
      expect(JSON.stringify(body)).not.toMatch(/acme|company|seeker|referrer|email|requestId|"id"|token/i);
    }
    expect((await request(app).delete("/api/referral-share-cards/901").set("x-test-user", "seeker")).status).toBe(200);
    expect((await request(app).get("/api/referral-share-cards/901").set("x-test-user", "seeker")).body).toEqual({ active: false, shareUrl: null });
  });

  it("GET answers a sanitized 500 when the store fails", async () => {
    const app = express(); app.use(express.json());
    registerPrivateReferralRoutes(app, {
      resolveIdentity: async req => identities.get(String(req.header("x-test-user"))), dataUrlToBuffer: () => Buffer.from("pdf"), sanitizeDocumentName: value => value,
      storagePut: async () => ({ key: "k" }), storageGetSignedUrl: async () => "https://signed.example/k",
      createReferralAttachment: async () => ({ id: 1, fileName: "r.pdf", mimeType: "application/pdf", fileSize: 1 }), getAccessibleReferralAttachment: async () => undefined,
      getReferralShareCardState: async () => { throw new Error("Database unavailable: secret connection detail"); },
    });
    const res = await request(app).get("/api/referral-share-cards/901").set("x-test-user", "seeker");
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: "We could not check your share link" });
    expect(JSON.stringify(res.body)).not.toMatch(/Database|connection|secret/i);
  });
});

describe("share card token store (in-memory drizzle)", () => {
  const store = createInMemoryDrizzle();
  const full = (table: MySqlTable, values: Row): Row => ({ ...Object.fromEntries(Object.keys(getTableColumns(table)).map(key => [key, null])), ...values });
  const SEEKER = 7, REFERRER = 8, REQUEST = 901;
  const seed = (cards: Row[] = []) => {
    store.reset([
      [jobs, [full(jobs, { id: 11, company: "acme.com", title: "Product Designer" })]],
      [referralRequests, [full(referralRequests, { id: REQUEST, jobId: 11, jobSeekerId: SEEKER, referrerId: REFERRER, status: "approved" })]],
      [referralShareCards, cards],
      [personalReferralInvites, []],
    ]);
  };
  beforeEach(() => {
    vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
    dbMocks.createPool.mockResolvedValue({});
    dbMocks.drizzle.mockReturnValue(store.db);
  });
  afterEach(() => { vi.unstubAllEnvs(); });

  it("keeps the active token on every call", async () => {
    seed();
    const first = await createShareCardRow(SEEKER, REQUEST);
    expect(first.created).toBe(true);
    expect(first.shareToken).toMatch(/^[a-f0-9]{32}$/);
    const second = await createShareCardRow(SEEKER, REQUEST);
    expect(second.created).toBe(false);
    expect(second.shareToken).toBe(first.shareToken);
    expect(await readShareCardState(SEEKER, REQUEST)).toEqual({ active: true, shareToken: first.shareToken });
  });

  it("a revoke kills the old link and creating again gives a new token", async () => {
    seed();
    const first = await createShareCardRow(SEEKER, REQUEST);
    expect(await readPublicShareCard(first.shareToken)).toBeTruthy();
    expect(await revokeShareCardRow(SEEKER, REQUEST)).toEqual({ revoked: true });
    expect(await readShareCardState(SEEKER, REQUEST)).toEqual({ active: false, shareToken: null });
    expect(await readPublicShareCard(first.shareToken)).toBeUndefined();
    expect(await revokeShareCardRow(SEEKER, REQUEST)).toEqual({ revoked: false });
    const again = await createShareCardRow(SEEKER, REQUEST);
    expect(again.created).toBe(true);
    expect(again.shareToken).not.toBe(first.shareToken);
    expect(await readPublicShareCard(again.shareToken)).toBeTruthy();
    expect(await readPublicShareCard(first.shareToken)).toBeUndefined();
  });

  it("refuses a non-participant", async () => {
    seed();
    await expect(createShareCardRow(999, REQUEST)).rejects.toThrow(/not available to you/i);
    await expect(readShareCardState(999, REQUEST)).rejects.toThrow(/not available to you/i);
  });
});

