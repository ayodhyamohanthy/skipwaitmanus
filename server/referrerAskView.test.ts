import { describe, expect, it } from "vitest";
import { isOpenAskAttachment, lockedAskAttachmentSchema, openAskAttachmentSchema, referrerAskAttachmentSchema, toLockedAskAttachment, toOpenAskAttachment } from "../shared/referrerAskView";
import { buildClaimedAskDetailView, claimResponseView } from "./referrerAskView";

/* Contract for what a referrer receives about an ask (shared/referrerAskView.ts + server/referrerAskView.ts, D-019(e)). */

const FILE = { id: 77, fileName: "Avery_Lee_Resume.pdf", mimeType: "application/pdf", fileSize: 2048 };
const ROW = { id: 501, title: "Product Designer", targetRoleUrl: "https://careers.acme.com/jobs/design-1", companyDomain: "acme.com", jobFunction: "Design", candidateMessage: "My note.", attachments: [{ ...FILE, fileKey: "private/avery.pdf" }] };
// What a careless store row might add; none of it may pass the allow-list.
const EXTRA = { candidateName: "Avery Lee", jobSeekerId: 7, seekerEmail: "avery@example.com", avatarUrl: "https://cdn.example/avery.png", linkedinUrl: "https://linkedin.com/in/avery", grantVersion: 2, grantExpiresAt: "2026-11-01" };

describe("attachment views", () => {
  it("a locked file is counted, never named, linked or identified by its file id", () => {
    const locked = toLockedAskAttachment(FILE);
    expect(locked).toEqual({ mimeType: "application/pdf", fileSize: 2048, availability: "after_claim" });
    expect(locked).not.toHaveProperty("id");
    expect(locked).not.toHaveProperty("fileName");
    expect(locked).not.toHaveProperty("url");
    expect(lockedAskAttachmentSchema.parse(locked)).toEqual(locked);
    expect(isOpenAskAttachment(referrerAskAttachmentSchema.parse(locked))).toBe(false);
  });

  it("an open file is named, and linked only while document access is active", () => {
    expect(toOpenAskAttachment(FILE, true)).toEqual({ ...FILE, url: "/api/documents/77" });
    expect(toOpenAskAttachment(FILE, false)).toEqual({ ...FILE, url: null });
    expect(isOpenAskAttachment(referrerAskAttachmentSchema.parse(toOpenAskAttachment(FILE, true)))).toBe(true);
  });

  it("parsing strips unknown keys and refuses a locked file without its marker", () => {
    expect(referrerAskAttachmentSchema.parse({ ...toLockedAskAttachment(FILE), fileKey: "private/avery.pdf" })).not.toHaveProperty("fileKey");
    expect(referrerAskAttachmentSchema.parse({ id: 77, availability: "after_claim" })).toEqual({ availability: "after_claim" });
    expect(lockedAskAttachmentSchema.safeParse({ mimeType: "application/pdf", fileSize: 1 }).success).toBe(false);
    expect(openAskAttachmentSchema.safeParse({ id: 77, url: "/api/documents/77" }).success).toBe(false);
    expect(openAskAttachmentSchema.safeParse({ id: -1, fileName: "a.pdf", url: null }).success).toBe(false);
  });
});

describe("claimed detail view (the ask assigned to this referrer)", () => {
  it.each(["pending", undefined])("before acceptance (status %s): no name, files locked, note kept", status => {
    const built = buildClaimedAskDetailView({ ...ROW, ...EXTRA, status, referrerId: 2, revision: 2, documentAccessActive: true });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.view).not.toHaveProperty("candidateName");
    expect(built.view.candidateMessage).toBe("My note.");
    expect(built.view.attachments).toEqual([toLockedAskAttachment(FILE)]);
    expect(JSON.stringify(built.view)).not.toMatch(/Avery|jobSeekerId|seekerEmail|avatar|linkedin|grantVersion|grantExpiresAt|fileKey|documentAccessActive/);
  });

  it.each(["approved", "intro_made", "interview", "offer"] as const)("after acceptance (%s): name, note and named, linked files", status => {
    const built = buildClaimedAskDetailView({ ...ROW, ...EXTRA, status, referrerId: 2, revision: 5, documentAccessActive: true });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.view).toMatchObject({ status, candidateName: "Avery Lee", candidateMessage: "My note.", referrerId: 2, revision: 5 });
    expect(built.view.attachments).toEqual([toOpenAskAttachment(FILE, true)]);
    expect(JSON.stringify(built.view)).not.toMatch(/jobSeekerId|seekerEmail|avatar|linkedin|grantVersion|grantExpiresAt|fileKey|documentAccessActive/);
  });

  it("after acceptance without active document access the files stay named but unlinked", () => {
    const built = buildClaimedAskDetailView({ ...ROW, status: "approved", referrerId: 2, candidateName: "Avery Lee", documentAccessActive: false });
    expect(built.ok && built.view.attachments).toEqual([toOpenAskAttachment(FILE, false)]);
    const missingFlag = buildClaimedAskDetailView({ ...ROW, status: "approved", referrerId: 2, candidateName: "Avery Lee" });
    expect(missingFlag.ok && missingFlag.view.attachments).toEqual([toOpenAskAttachment(FILE, false)]);
  });

  it("normalizes an unknown job function to null and fails closed on a malformed row", () => {
    const built = buildClaimedAskDetailView({ ...ROW, status: "pending", jobFunction: "Astrology" });
    expect(built.ok && built.view.jobFunction).toBeNull();
    expect(buildClaimedAskDetailView({ ...ROW, status: "hired" }).ok).toBe(false);
    expect(buildClaimedAskDetailView({ ...ROW, status: "pending", attachments: [{ id: 77 }] }).ok).toBe(false);
    expect(buildClaimedAskDetailView({ title: "No id" }).ok).toBe(false);
  });
});

describe("decision deadline (D-4700, D-038-A)", () => {
  const DUE = "2026-12-30T12:00:00.000Z";

  it("a pending row keeps the server-computed decisionDueAt", () => {
    const built = buildClaimedAskDetailView({ ...ROW, status: "pending", referrerId: 2, decisionDueAt: DUE });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.view.decisionDueAt).toBe(DUE);
  });

  it("a pending row without a deadline carries no decisionDueAt", () => {
    const built = buildClaimedAskDetailView({ ...ROW, status: "pending", referrerId: 2 });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.view).not.toHaveProperty("decisionDueAt");
  });

  it.each(["approved", "intro_made", "interview", "offer", "closed"] as const)("an accepted row (%s) never carries a decision deadline", status => {
    const built = buildClaimedAskDetailView({ ...ROW, status, referrerId: 2, candidateName: "Avery Lee", decisionDueAt: DUE });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.view).not.toHaveProperty("decisionDueAt");
  });
});

describe("claim response", () => {
  it("never carries the seeker's account id", () => {
    expect(claimResponseView({ requestId: 501, claimed: true, jobSeekerId: 7, companyDomain: "acme.com", revision: 2, replayed: false })).toEqual({ requestId: 501, claimed: true, companyDomain: "acme.com", revision: 2, replayed: false });
  });
});

describe("resume removed (ASK-resume-remove, D-1263)", () => {
  it("the accepted view says the resume was removed and lists no dead file", () => {
    const built = buildClaimedAskDetailView({ ...ROW, status: "approved", referrerId: 2, candidateName: "Avery Lee", attachments: [], resumeRemoved: true });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.view.resumeRemoved).toBe(true);
    expect(built.view.attachments).toEqual([]);
  });

  it("before acceptance the flag is never shown", () => {
    const built = buildClaimedAskDetailView({ ...ROW, status: "pending", referrerId: 2, attachments: [], resumeRemoved: true });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.view).not.toHaveProperty("resumeRemoved");
  });

  it("an ask with no removal carries no resumeRemoved flag", () => {
    const built = buildClaimedAskDetailView({ ...ROW, status: "approved", referrerId: 2, candidateName: "Avery Lee" });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.view.resumeRemoved).toBeUndefined();
  });
});

// REFER-claimed-review-rules (D-7100, D-517 (4)): a pending rules request keeps the poster's rules and the
// seeker's answers on the claimed detail view, the same facts the queue preview and the review link read.
describe("rules facts on the claimed detail view (D-7100, D-517 (4))", () => {
  const RULES = [{ kind: "check" as const, text: "I have 3+ years of payments experience." }];
  const ANSWERS = [{ kind: "check" as const, met: true as const }];

  it("a pending rules request keeps the rules, the seeker's answers and whether they still match", () => {
    const built = buildClaimedAskDetailView({ ...ROW, ...EXTRA, status: "pending", referrerId: 2, rules: RULES, ruleAnswers: ANSWERS, rulesStillMatch: true });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.view.rules).toEqual(RULES);
    expect(built.view.ruleAnswers).toEqual(ANSWERS);
    expect(built.view.rulesStillMatch).toBe(true);
    // The allow-list still never carries the seeker's name, account id, email or file names.
    expect(JSON.stringify(built.view)).not.toMatch(/Avery|jobSeekerId|seekerEmail|avatar|linkedin|grantVersion|grantExpiresAt|fileKey|documentAccessActive/);
  });

  it("a plain pending request carries no rules fields", () => {
    const built = buildClaimedAskDetailView({ ...ROW, status: "pending", referrerId: 2 });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect("rules" in built.view).toBe(false);
    expect("ruleAnswers" in built.view).toBe(false);
    expect("rulesStillMatch" in built.view).toBe(false);
  });

  it("keeps the stored answers readable when the poster edited the rules after the request", () => {
    const built = buildClaimedAskDetailView({ ...ROW, status: "pending", referrerId: 2, rules: null, ruleAnswers: ANSWERS, rulesStillMatch: false });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.view.rules).toBeNull();
    expect(built.view.ruleAnswers).toEqual(ANSWERS);
    expect(built.view.rulesStillMatch).toBe(false);
  });

  it("a row without a pending status carries no rules fields", () => {
    const built = buildClaimedAskDetailView({ ...ROW, referrerId: 2, rules: RULES, ruleAnswers: ANSWERS, rulesStillMatch: true });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect("rules" in built.view).toBe(false);
    expect("ruleAnswers" in built.view).toBe(false);
    expect("rulesStillMatch" in built.view).toBe(false);
  });

  it.each(["approved", "intro_made", "interview", "offer", "closed"] as const)("an accepted row (%s) never carries the rules facts", status => {
    const built = buildClaimedAskDetailView({ ...ROW, status, referrerId: 2, candidateName: "Avery Lee", rules: RULES, ruleAnswers: ANSWERS, rulesStillMatch: true });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect("rules" in built.view).toBe(false);
    expect("ruleAnswers" in built.view).toBe(false);
    expect("rulesStillMatch" in built.view).toBe(false);
  });

  it("fails closed on malformed rules facts", () => {
    expect(buildClaimedAskDetailView({ ...ROW, status: "pending", rules: "nope", ruleAnswers: ANSWERS, rulesStillMatch: true }).ok).toBe(false);
  });

  // RULES-post-release-truth (D-517 (4), D-71000): an accepted rules request tells the accepted referrer
  // the request stays with its poster alone (only a boolean; the rules text still never rides along).
  it("an accepted rules request carries rulesPost: true and still no rules text", () => {
    const built = buildClaimedAskDetailView({ ...ROW, status: "approved", referrerId: 2, candidateName: "Avery Lee", askRulesVersion: "rules-v1", rules: RULES, ruleAnswers: ANSWERS, rulesStillMatch: true });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.view.rulesPost).toBe(true);
    expect("rules" in built.view).toBe(false);
    expect("ruleAnswers" in built.view).toBe(false);
    expect("rulesStillMatch" in built.view).toBe(false);
    expect(JSON.stringify(built.view)).not.toContain("rules-v1");
  });

  it("a plain accepted request, and a pending rules request, carry no rulesPost", () => {
    const plain = buildClaimedAskDetailView({ ...ROW, status: "approved", referrerId: 2, candidateName: "Avery Lee" });
    expect(plain.ok && "rulesPost" in plain.view).toBe(false);
    const blank = buildClaimedAskDetailView({ ...ROW, status: "approved", referrerId: 2, candidateName: "Avery Lee", askRulesVersion: "   " });
    expect(blank.ok && "rulesPost" in blank.view).toBe(false);
    const pending = buildClaimedAskDetailView({ ...ROW, status: "pending", referrerId: 2, askRulesVersion: "rules-v1" });
    expect(pending.ok && "rulesPost" in pending.view).toBe(false);
  });
});
