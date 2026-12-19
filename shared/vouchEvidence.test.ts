// VOUCH-contracts (D-572, packet docs/plans/VOUCH-evidence.md): pure shared contracts for the
// referrer evidence view. The switch is on since VOUCH-evidence (false is the one-line rollback);
// the copy is closed and honest (no score, rank,
// employment claim or promise); the brief and evidence shapes are strict; the intro-call helper
// only drafts an editable message for the next two business days in the sender's time zone.
import { describe, expect, it } from "vitest";
import {
  INTRO_CALL_BUTTON_LABEL,
  INTRO_CALL_BUTTON_NOTE,
  VOUCH_AI_BRIEF_EVIDENCE_MAX,
  VOUCH_AI_BRIEF_GAP_MAX,
  VOUCH_AI_BRIEF_INPUT_MAX_CHARS,
  VOUCH_AI_BRIEF_MAX_GAPS,
  VOUCH_AI_BRIEF_MAX_MATCHED,
  VOUCH_AI_BRIEF_MAX_TOKENS,
  VOUCH_AI_BRIEF_NOTE,
  VOUCH_AI_BRIEF_REQUIREMENT_MAX,
  VOUCH_AI_BRIEF_TIMEOUT_MS,
  VOUCH_AI_BRIEF_TITLE,
  VOUCH_AI_BRIEF_UNAVAILABLE,
  VOUCH_AI_CONSENT_LABEL,
  VOUCH_AI_CONSENT_NOTE,
  VOUCH_EMAIL_DOMAIN_MAX,
  VOUCH_EMPLOYER_CODE_PATH,
  VOUCH_EMPLOYERS_PATH,
  VOUCH_EMPLOYER_VERIFY_PATH,
  VOUCH_EMPLOYER_NAME_MAX,
  VOUCH_EVIDENCE_ENABLED,
  VOUCH_INTRO_CALL_MINUTES,
  VOUCH_MAX_PAST_EMPLOYERS_PER_REQUEST,
  VOUCH_MAX_VERIFIED_EMPLOYERS,
  VOUCH_PAST_EMPLOYER_NOTE,
  VOUCH_VERIFICATION_CODE_TTL_MINUTES,
  VOUCH_VERIFICATION_MAX_ATTEMPTS,
  VOUCH_VERIFICATION_RESEND_COOLDOWN_SECONDS,
  introCallSlots,
  suggestIntroCallDraft,
  vouchAiBriefSchema,
  vouchAiBriefViewSchema,
  vouchEmployerDomainSchema,
  vouchEmployerNameSchema,
  vouchEmployerPath,
  vouchEvidencePath,
  vouchEvidenceResponseSchema,
  vouchPastEmployerSchema,
  vouchWorkEmailSchema,
} from "./vouchEvidence";

const brief = (over: Record<string, unknown> = {}) => ({
  matched: [{ requirement: "5 years of TypeScript", evidence: "Built and shipped TypeScript services for six years." }],
  gaps: ["No Kubernetes experience shown in the resume."],
  ...over,
});

const evidence = (over: Record<string, unknown> = {}) => ({
  requestId: 41,
  pinnedWork: [{ title: "Billing migration", kind: "case_study", source: "Portfolio", url: "https://example.test/work" }],
  pastEmployers: [{ companyName: "Acme Corp", emailDomain: "acme.com", verifiedAt: "2026-12-18T10:00:00.000Z" }],
  aiBrief: { state: "ready", brief: brief() },
  ...over,
});

describe("VOUCH-evidence switch, limits and honest copy", () => {
  it("is on and pins the limits from the packet", () => {
    expect(VOUCH_EVIDENCE_ENABLED).toBe(true);
    expect(VOUCH_MAX_VERIFIED_EMPLOYERS).toBe(5);
    expect(VOUCH_MAX_PAST_EMPLOYERS_PER_REQUEST).toBe(3);
    expect(VOUCH_AI_BRIEF_MAX_MATCHED).toBe(3);
    expect(VOUCH_AI_BRIEF_MAX_GAPS).toBe(4);
    expect(VOUCH_AI_BRIEF_REQUIREMENT_MAX).toBe(160);
    expect(VOUCH_AI_BRIEF_EVIDENCE_MAX).toBe(240);
    expect(VOUCH_AI_BRIEF_GAP_MAX).toBe(160);
    expect(VOUCH_AI_BRIEF_INPUT_MAX_CHARS).toBe(12000);
    expect(VOUCH_AI_BRIEF_MAX_TOKENS).toBe(700);
    expect(VOUCH_AI_BRIEF_TIMEOUT_MS).toBe(12000);
    expect(VOUCH_EMPLOYER_NAME_MAX).toBe(160);
    expect(VOUCH_EMAIL_DOMAIN_MAX).toBe(255);
    expect(VOUCH_VERIFICATION_CODE_TTL_MINUTES).toBe(10);
    expect(VOUCH_VERIFICATION_MAX_ATTEMPTS).toBe(5);
    expect(VOUCH_VERIFICATION_RESEND_COOLDOWN_SECONDS).toBe(60);
    expect(VOUCH_INTRO_CALL_MINUTES).toBe(15);
  });

  it("keeps the exact honest copy and never claims employment, score, rank or a promise", () => {
    expect(VOUCH_PAST_EMPLOYER_NOTE).toBe("SkipWait confirmed control of an email address at this domain on this date. It does not confirm a job title, dates or current employment.");
    expect(VOUCH_AI_CONSENT_LABEL).toBe("Include an AI summary of my resume for this role");
    expect(VOUCH_AI_BRIEF_NOTE).toBe("Written by an AI model from the resume and job post. It can be wrong. The resume itself stays locked until you accept.");
    expect(INTRO_CALL_BUTTON_LABEL).toBe("Suggest a 15-min call");
    expect(INTRO_CALL_BUTTON_NOTE).toBe("Fills the message box. Nothing is sent until you press Send.");
    const copy = [
      VOUCH_PAST_EMPLOYER_NOTE, VOUCH_AI_CONSENT_LABEL, VOUCH_AI_CONSENT_NOTE, VOUCH_AI_BRIEF_TITLE,
      VOUCH_AI_BRIEF_NOTE, VOUCH_AI_BRIEF_UNAVAILABLE, INTRO_CALL_BUTTON_LABEL, INTRO_CALL_BUTTON_NOTE,
    ].join(" ");
    for (const banned of ["score", "rank", "verified employment", "worked at", "guarantee", "promise", "recommend"]) {
      expect(copy.toLowerCase()).not.toContain(banned);
    }
    expect(VOUCH_AI_BRIEF_TITLE.length).toBeGreaterThan(0);
    expect(VOUCH_AI_CONSENT_NOTE.length).toBeGreaterThan(0);
    expect(VOUCH_AI_BRIEF_UNAVAILABLE.length).toBeGreaterThan(0);
  });

  it("pins the evidence and employer route paths", () => {
    expect(vouchEvidencePath(41)).toBe("/api/company-referrals/41/evidence");
    expect(VOUCH_EMPLOYERS_PATH).toBe("/api/seeker/verified-employers");
    expect(VOUCH_EMPLOYER_CODE_PATH).toBe("/api/seeker/verified-employers/code");
    expect(VOUCH_EMPLOYER_VERIFY_PATH).toBe("/api/seeker/verified-employers/verify");
    expect(vouchEmployerPath(7)).toBe("/api/seeker/verified-employers/7");
    for (const bad of [0, -1, 1.5, 2147483648, Number.NaN]) {
      expect(() => vouchEvidencePath(bad)).toThrow();
      expect(() => vouchEmployerPath(bad)).toThrow();
    }
  });
});

describe("VOUCH-evidence employer validators", () => {
  it("accepts a real company name and rejects empty, markup, control or over-length names", () => {
    for (const name of ["Acme Corp", "O'Reilly & Sons", "Nimbus Labs, Inc.", "  Globex  "]) {
      expect(vouchEmployerNameSchema.parse(name)).toBe(name.trim());
    }
    for (const bad of ["", "   ", "Acme <script>", "Acme > Corp", "Acme\u0000Corp", "Acme\nCorp", "x".repeat(VOUCH_EMPLOYER_NAME_MAX + 1)]) {
      expect(vouchEmployerNameSchema.safeParse(bad).success).toBe(false);
    }
  });

  it("normalizes a corporate domain and rejects consumer, malformed, IP or over-length domains", () => {
    expect(vouchEmployerDomainSchema.parse("Acme.COM.")).toBe("acme.com");
    expect(vouchEmployerDomainSchema.parse("mail.acme.co.in")).toBe("mail.acme.co.in");
    for (const bad of [
      "", "gmail.com", "yahoo.co.in", "not a domain", "acme", "https://acme.com", "user@acme.com",
      "127.0.0.1", "-acme.com", "acme-.com", `${"a".repeat(250)}.com`,
    ]) {
      expect(vouchEmployerDomainSchema.safeParse(bad).success).toBe(false);
    }
  });

  it("accepts a corporate work email and rejects consumer, malformed or over-length addresses", () => {
    expect(vouchWorkEmailSchema.parse("  Priya.Sharma@Acme.COM ")).toBe("priya.sharma@acme.com");
    for (const bad of [
      "", "priya@gmail.com", "priya@yahoo.co.uk", "priya", "priya@", "@acme.com", "priya@acme",
      "priya@127.0.0.1", `${"a".repeat(310)}@acme.com`, "priya sharma@acme.com",
    ]) {
      expect(vouchWorkEmailSchema.safeParse(bad).success).toBe(false);
    }
  });
});

describe("VOUCH-evidence brief and evidence schemas", () => {
  it("accepts a valid brief and rejects unknown keys, over-length fields, empty output and non-objects", () => {
    expect(vouchAiBriefSchema.parse(brief())).toEqual(brief());
    expect(vouchAiBriefSchema.safeParse(brief({ gaps: [] })).success).toBe(true);
    expect(vouchAiBriefSchema.safeParse({ matched: [], gaps: ["One gap."] }).success).toBe(true);
    for (const bad of [
      { matched: [], gaps: [] },
      { matched: [{ requirement: "x".repeat(VOUCH_AI_BRIEF_REQUIREMENT_MAX + 1), evidence: "ok" }], gaps: [] },
      { matched: [{ requirement: "ok", evidence: "x".repeat(VOUCH_AI_BRIEF_EVIDENCE_MAX + 1) }], gaps: [] },
      { matched: [], gaps: ["x".repeat(VOUCH_AI_BRIEF_GAP_MAX + 1)] },
      { matched: Array.from({ length: VOUCH_AI_BRIEF_MAX_MATCHED + 1 }, () => ({ requirement: "r", evidence: "e" })), gaps: [] },
      { matched: [], gaps: Array.from({ length: VOUCH_AI_BRIEF_MAX_GAPS + 1 }, () => "g") },
      brief({ extra: "private" }),
      brief({ matched: [{ requirement: "r", evidence: "e", score: 9 }] }),
      null, "text", 42, [],
    ]) {
      expect(vouchAiBriefSchema.safeParse(bad).success).toBe(false);
    }
  });

  it("keeps the four brief states strict and only ready carries a brief", () => {
    for (const state of ["not_requested", "pending", "unavailable"] as const) {
      expect(vouchAiBriefViewSchema.parse({ state })).toEqual({ state });
    }
    expect(vouchAiBriefViewSchema.parse({ state: "ready", brief: brief() })).toEqual({ state: "ready", brief: brief() });
    expect(vouchAiBriefViewSchema.safeParse({ state: "ready" }).success).toBe(false);
    expect(vouchAiBriefViewSchema.safeParse({ state: "pending", brief: brief() }).success).toBe(false);
    expect(vouchAiBriefViewSchema.safeParse({ state: "unknown" }).success).toBe(false);
  });

  it("accepts the strict evidence response and rejects unknown keys, too many employers or a bad brief", () => {
    expect(vouchEvidenceResponseSchema.parse(evidence())).toEqual(evidence());
    expect(vouchEvidenceResponseSchema.parse(evidence({ pastEmployers: [], aiBrief: { state: "not_requested" } })).pastEmployers).toEqual([]);
    const tooMany = Array.from({ length: VOUCH_MAX_PAST_EMPLOYERS_PER_REQUEST + 1 }, (_, i) => ({
      companyName: `Acme ${i}`, emailDomain: `acme${i}.com`, verifiedAt: "2026-12-18T10:00:00.000Z",
    }));
    for (const bad of [
      evidence({ extra: true }),
      evidence({ requestId: 0 }),
      evidence({ pastEmployers: tooMany }),
      evidence({ pastEmployers: [{ companyName: "Acme", emailDomain: "gmail.com", verifiedAt: "2026-12-18T10:00:00.000Z" }] }),
      evidence({ pastEmployers: [{ companyName: "Acme", emailDomain: "acme.com", verifiedAt: "2026-12-18 10:00" }] }),
      evidence({ aiBrief: { state: "ready", brief: { matched: [], gaps: [] } } }),
      evidence({ pinnedWork: [{ title: "x", kind: "unknown", source: null, url: null }] }),
    ]) {
      expect(vouchEvidenceResponseSchema.safeParse(bad).success).toBe(false);
    }
    expect(vouchPastEmployerSchema.safeParse({ companyName: "Acme", emailDomain: "acme.com", verifiedAt: "2026-12-18T10:00:00.000Z" }).success).toBe(true);
  });
});

describe("VOUCH-evidence intro-call draft helper", () => {
  it("returns two 15-minute windows on the next two business days in the sender's time zone", () => {
    const friday = new Date("2026-12-18T12:00:00.000Z");
    const draft = suggestIntroCallDraft(friday, "en-US", "Asia/Kolkata");
    expect(draft.slots.map(slot => ({ date: slot.date, weekday: slot.weekday, day: slot.day, month: slot.month, time: slot.time, timeZone: slot.timeZone }))).toEqual([
      { date: "2026-12-21", weekday: "Mon", day: "21", month: "Dec", time: "10:00", timeZone: "Asia/Kolkata" },
      { date: "2026-12-22", weekday: "Tue", day: "22", month: "Dec", time: "15:00", timeZone: "Asia/Kolkata" },
    ]);
    expect(draft.message).toBe("Would a 15-minute intro call help? I can do Mon 21 Dec, 10:00 or Tue 22 Dec, 15:00 (Asia/Kolkata). I'll send a meeting link when you pick one.");
    expect(draft.message).not.toMatch(/sent|sending/i);
  });

  it("skips the weekend and uses the local calendar day at the time-zone boundary", () => {
    // Friday 23:30 UTC is already Saturday 05:00 in Asia/Kolkata, so the next two business days are Monday and Tuesday.
    const lateFriday = new Date("2026-12-18T23:30:00.000Z");
    const kolkata = introCallSlots(lateFriday, "en-US", "Asia/Kolkata");
    expect(kolkata.map(slot => slot.date)).toEqual(["2026-12-21", "2026-12-22"]);
    // Friday 20:00 UTC is still Friday 12:00 in America/Los_Angeles, so the next two business days are Monday and Tuesday too.
    const la = introCallSlots(new Date("2026-12-18T20:00:00.000Z"), "en-US", "America/Los_Angeles");
    expect(la.map(slot => slot.date)).toEqual(["2026-12-21", "2026-12-22"]);
    // Thursday 12:00 UTC in UTC: next two business days are Friday and Monday.
    const thursday = introCallSlots(new Date("2026-12-17T12:00:00.000Z"), "en-US", "UTC");
    expect(thursday.map(slot => slot.date)).toEqual(["2026-12-18", "2026-12-21"]);
  });

  it("localizes the weekday and month names and refuses an invalid time zone", () => {
    const draft = suggestIntroCallDraft(new Date("2026-12-18T12:00:00.000Z"), "de-DE", "Europe/Berlin");
    expect(draft.slots[0]?.date).toBe("2026-12-21");
    expect(draft.message).toContain("(Europe/Berlin)");
    expect(draft.message).toContain("10:00");
    expect(draft.message).toContain("15:00");
    expect(() => suggestIntroCallDraft(new Date("2026-12-18T12:00:00.000Z"), "en-US", "Not/AZone")).toThrow();
    expect(() => suggestIntroCallDraft(new Date("not-a-date"), "en-US", "UTC")).toThrow();
  });
});
