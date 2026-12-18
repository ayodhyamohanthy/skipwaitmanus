// FIRSTVISIT-packet-contact (§2.8, D-019(e)): contract, accepted-view allow-list and POST boundary tests.
import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import {
  hasReferralContactInput, isSafeLinkedInUrl, referralContactErrors, referralContactFromInput,
  referralContactInputSchema, referralContactSchema,
} from "../shared/referrerAskView";

const state = vi.hoisted(() => ({ enabled: true }));
vi.mock("../shared/referralPacket", async () => ({
  ...await vi.importActual<typeof import("../shared/referralPacket")>("../shared/referralPacket"),
  get REFERRAL_PACKET_ENABLED() { return state.enabled; },
}));
import { companyReferralFingerprint } from "./db";
import { buildClaimedAskDetailView } from "./referrerAskView";
import { registerPrivateReferralRoutes } from "./privateReferralRoutes";

const IDEMPOTENCY_KEY = "00000000-0000-4000-8000-000000000001";
const JOB_URL = "https://careers.acme.com/jobs/design";
const attachment = { id: 77, ownerId: 1, fileName: "resume.pdf", fileKey: "private/resume.pdf", mimeType: "application/pdf", fileSize: 3 };

function setup() {
  const app = express();
  app.use(express.json());
  const createCompanyReferralRequest = vi.fn(async () => ({ requestId: 501, companyDomain: "acme.com", notifiedEmployees: 1 }));
  registerPrivateReferralRoutes(app, {
    resolveIdentity: async () => ({ account: { id: 1, openId: "workos-seeker" }, primaryEmail: { emailAddress: "seeker@example.com", verification: { status: "verified" } } }),
    dataUrlToBuffer: () => Buffer.from("%PDF-test"), sanitizeDocumentName: value => value,
    storagePut: async () => ({ key: "private/resume.pdf" }), storageGetSignedUrl: async () => "https://signed.example/resume.pdf",
    createReferralAttachment: async () => attachment, getAccessibleReferralAttachment: async () => undefined,
    saveVerifiedWorkEmail: async () => ({ workEmailDomain: "acme.com" }), createCompanyReferralRequest,
    listCompanyReferralInbox: async () => [], getUnclaimedCompanyReferralPreview: async () => undefined,
    claimCompanyReferralRequest: async (_userId, requestId) => ({ requestId, claimed: true }),
    getClaimedCompanyReferralDetail: async () => undefined, listPublicCompanyOpportunities: async () => [],
    publishCompanyOpportunity: async (userId, input) => ({ id: 92, userId, ...input }),
    getBlockedReferralRequestIds: async () => new Set<number>(), recordActivity: async () => undefined,
  });
  return { app, createCompanyReferralRequest };
}
const sendAsk = (app: express.Express, body: Record<string, unknown>) =>
  request(app).post("/api/company-referrals").set("Idempotency-Key", IDEMPOTENCY_KEY).send({ targetRoleUrl: JOB_URL, attachmentIds: [77], ...body });

const ROW = { id: 501, title: "Product Designer", targetRoleUrl: "https://careers.acme.com/jobs/design-1", companyDomain: "acme.com", jobFunction: "Design", candidateMessage: "My note.", status: "approved", referrerId: 2, revision: 2, candidateName: "Avery Lee", documentAccessActive: true, attachments: [{ id: 77, fileName: "Avery_CV.pdf", mimeType: "application/pdf", fileSize: 20 }] };
const CONTACT = { email: "avery@example.com", phone: "+1 415 555 0134", linkedin: "https://www.linkedin.com/in/avery-lee" };

describe("referral contact contract", () => {
  it("accepts empty (nothing shared) and valid trimmed contact fields, refusing invalid values", () => {
    expect(hasReferralContactInput({})).toBe(false);
    expect(referralContactErrors({})).toEqual({ email: null, phone: null, linkedin: null });
    expect(referralContactFromInput({})).toBeNull();
    expect(referralContactFromInput({ contactEmail: " avery@example.com ", contactPhone: " +1 415 555 0134 ", contactLinkedIn: " https://linkedin.com/in/avery " })).toEqual({ ...CONTACT, linkedin: "https://linkedin.com/in/avery" });
    expect(referralContactErrors({ contactEmail: "not-an-email" }).email).toBe("Enter a valid email address.");
    expect(referralContactErrors({ contactPhone: "call me" }).phone).toBe("Enter a valid phone number.");
    expect(referralContactErrors({ contactLinkedIn: "https://example.com/in/avery" }).linkedin).toMatch(/LinkedIn/);
    expect(isSafeLinkedInUrl("http://name:secret@linkedin.com/in/a")).toBe(false);
    expect(isSafeLinkedInUrl("https://linkedin.com.evil.example/in/a")).toBe(false);
    expect(referralContactInputSchema.safeParse({ contactEmail: "x@example.com", phone: "leak" }).success).toBe(false);
    expect(referralContactSchema.safeParse({ email: null, phone: null, linkedin: null }).success).toBe(false);
  });

  it("keeps contact details inside the accepted-view allow-list only when accepted and the switch is on", () => {
    const source = { ...ROW, candidateContact: CONTACT };
    state.enabled = true;
    const accepted = buildClaimedAskDetailView(source);
    expect(accepted.ok && accepted.view.candidateContact).toEqual(CONTACT);
    for (const status of ["pending", undefined]) {
      const pending = buildClaimedAskDetailView({ ...source, status });
      expect(pending.ok && JSON.stringify(pending.view)).not.toContain("avery@example.com");
      expect(pending.ok && pending.view).not.toHaveProperty("candidateContact");
    }
    state.enabled = false;
    const off = buildClaimedAskDetailView(source);
    expect(off.ok && off.view).not.toHaveProperty("candidateContact");
    expect(off.ok && JSON.stringify(off.view)).not.toContain("avery@example.com");
    state.enabled = true;
    expect(buildClaimedAskDetailView({ ...source, candidateContact: { ...CONTACT, email: "bad" } }).ok).toBe(false);
  });

  it("includes contact details in the idempotency fingerprint only when shared", () => {
    const base = { targetRoleUrl: JOB_URL, personalPitch: "A specific note.", attachmentIds: [77], idempotencyKey: IDEMPOTENCY_KEY };
    const without = companyReferralFingerprint(base, "acme.com");
    const withContact = companyReferralFingerprint({ ...base, contact: { contactEmail: "avery@example.com" } }, "acme.com");
    expect(withContact).not.toBe(without);
    expect(companyReferralFingerprint({ ...base, contact: { contactEmail: " avery@example.com " } }, "acme.com")).toBe(withContact);
    expect(companyReferralFingerprint({ ...base, contact: { contactEmail: "avery@example.com", contactPhone: "+1 415 555 0134" } }, "acme.com")).not.toBe(withContact);
  });
});

describe("POST /api/company-referrals contact boundary", () => {
  it("refuses contact fields while the packet switch is off, storing nothing", async () => {
    state.enabled = false;
    const { app, createCompanyReferralRequest } = setup();
    const response = await sendAsk(app, { contactEmail: "avery@example.com" });
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "Contact details are not available yet." });
    expect(createCompanyReferralRequest).not.toHaveBeenCalled();
    const plain = await sendAsk(app, {});
    expect(plain.status).toBe(201);
    expect(createCompanyReferralRequest.mock.calls[0][1]).not.toHaveProperty("contact");
  });

  it("refuses an invalid contact field with a plain message while the switch is on", async () => {
    state.enabled = true;
    const { app, createCompanyReferralRequest } = setup();
    const response = await sendAsk(app, { contactEmail: "bad", contactPhone: "+1 415 555 0134" });
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "Enter a valid email address." });
    expect(createCompanyReferralRequest).not.toHaveBeenCalled();
  });

  it("forwards trimmed valid contact details only when the seeker shared them", async () => {
    state.enabled = true;
    const { app, createCompanyReferralRequest } = setup();
    const response = await sendAsk(app, { contactEmail: " avery@example.com ", contactPhone: " +1 415 555 0134 ", contactLinkedIn: " https://www.linkedin.com/in/avery-lee " });
    expect(response.status).toBe(201);
    expect(createCompanyReferralRequest.mock.calls[0][1].contact).toEqual({
      contactEmail: "avery@example.com", contactPhone: "+1 415 555 0134", contactLinkedIn: "https://www.linkedin.com/in/avery-lee",
    });
    await sendAsk(app, {});
    expect(createCompanyReferralRequest.mock.calls[1][1]).not.toHaveProperty("contact");
  });
});
