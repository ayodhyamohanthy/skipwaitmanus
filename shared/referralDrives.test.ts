import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  REFERRAL_DRIVES_ENABLED, REFERRAL_DRIVES_LIST_MAX, REFERRAL_DRIVE_MAX_ROLES, REFERRAL_DRIVE_TTL_DAYS,
  REFERRAL_DRIVE_TTL_MS, referralDriveCoHostJoinSchema, referralDriveCreateSchema,
  referralDriveExpiresAtFrom, referralDriveRoleSchema, referralDriveSlugSchema,
  publicReferralDriveSchema, publicReferralDrivesResponseSchema,
} from "./referralDrives";

const slug = "J7u_T5nW2pL9sH4bV6xQ8a";
const sharedRole = { title: "Ingénieur 平台 · مهندس", provenance: "employee_shared" as const };
const careerRole = { title: "Backend engineer", provenance: "career_portal_confirmed" as const, roleUrl: "https://careers.cedar-labs.com/jobs/42?locale=ja" };
const create = () => ({ title: "Équipe 東京 · فريق", teamSummary: "हम भरोसेमंद प्रणालियाँ बनाते हैं।\nRemote · São Paulo 🌍", roles: [sharedRole, careerRole], publishAttestation: true, idempotencyKey: "00000000-0000-4000-8000-000000000001" });
const publicDrive = () => ({
  slug, companyDomain: "cedar-labs.com", companyName: "Cèdre 東京", companyInitials: "CL", employeeVerified: true,
  title: create().title, teamSummary: create().teamSummary,
  roles: [{ ...sharedRole, id: 1, position: 1, roleUrl: null }, { ...careerRole, id: 2, position: 2 }],
  createdAt: "2026-12-01T00:00:00.123Z", publishedAt: "2026-12-01T01:00:00.123Z", expiresAt: "2026-12-31T01:00:00.123Z",
});

describe("referral drive contracts (D-177 / D-476)", () => {
  it("ships on without an environment read (rollback: false)", () => {
    expect(REFERRAL_DRIVES_ENABLED).toBe(true);
    const source = readFileSync(new URL("./referralDrives.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(/process\.env|import\.meta\.env/);
  });

  it("preserves global Unicode text and optional employee-shared links", () => {
    expect(referralDriveCreateSchema.parse(create())).toEqual(create());
    expect(referralDriveRoleSchema.parse({ ...sharedRole, roleUrl: null })).toEqual({ ...sharedRole, roleUrl: null });
    expect(referralDriveRoleSchema.parse({ ...sharedRole, roleUrl: careerRole.roleUrl }).roleUrl).toBe(careerRole.roleUrl);
    expect(publicReferralDriveSchema.parse(publicDrive())).toEqual(publicDrive());
    expect(publicReferralDriveSchema.safeParse({ ...publicDrive(), companyName: null, companyInitials: null }).success).toBe(true);
    expect(publicReferralDriveSchema.safeParse({ ...publicDrive(), companyDomain: "unlisted-employer.com" }).success).toBe(true);
  });

  it("uses precisely 30 elapsed UTC days without mutating the input clock", () => {
    expect(REFERRAL_DRIVE_TTL_DAYS).toBe(30);
    expect(REFERRAL_DRIVE_TTL_MS).toBe(30 * 24 * 60 * 60 * 1000);
    const now = new Date("2026-03-08T09:59:59.123Z");
    expect(referralDriveExpiresAtFrom(now).toISOString()).toBe("2026-04-07T09:59:59.123Z");
    expect(now.toISOString()).toBe("2026-03-08T09:59:59.123Z");
    expect(() => referralDriveExpiresAtFrom(new Date(NaN))).toThrow(RangeError);
  });

  it("requires 1–10 roles, explicit publication consent and an immutable-operation UUID", () => {
    expect(REFERRAL_DRIVE_MAX_ROLES).toBe(10);
    expect(referralDriveCreateSchema.safeParse({ ...create(), roles: Array.from({ length: 10 }, () => sharedRole) }).success).toBe(true);
    for (const change of [{ roles: [] }, { roles: Array.from({ length: 11 }, () => sharedRole) }, { publishAttestation: false }, { publishAttestation: undefined }, { idempotencyKey: "" }, { idempotencyKey: "retry me" }, { idempotencyKey: "00000000-0000-0000-0000-000000000000" }, { idempotencyKey: "ffffffff-ffff-ffff-ffff-ffffffffffff" }]) {
      const parsed = referralDriveCreateSchema.safeParse({ ...create(), ...change });
      expect(parsed.success, JSON.stringify(change)).toBe(false);
      if (!parsed.success) expect(parsed.error.issues.length).toBeGreaterThan(0);
    }
  });

  it.each([
    "00000000-0000-4000-8000-000000000001",
    "019b3420-1c00-7000-8000-000000000001",
  ])("preserves supported RFC UUID operation keys: %s", idempotencyKey => {
    expect(referralDriveCreateSchema.parse({ ...create(), idempotencyKey }).idempotencyKey).toBe(idempotencyKey);
  });

  it.each(["title", "teamSummary"] as const)("bounds %s without an ASCII-only restriction", field => {
    const cap = field === "title" ? 180 : 2000;
    expect(referralDriveCreateSchema.safeParse({ ...create(), [field]: "語".repeat(cap) }).success).toBe(true);
    for (const value of ["", " \n ", "語".repeat(cap + 1)]) {
      expect(referralDriveCreateSchema.safeParse({ ...create(), [field]: value }).success).toBe(false);
    }
    expect(referralDriveRoleSchema.safeParse({ ...sharedRole, title: "語".repeat(181) }).success).toBe(false);
  });

  it("requires honest provenance and a link for career-portal-confirmed roles", () => {
    for (const value of ["employee_only", "internal", "hiring_now", undefined]) {
      expect(referralDriveRoleSchema.safeParse({ ...sharedRole, provenance: value }).success).toBe(false);
    }
    for (const roleUrl of [undefined, null, ""]) {
      expect(referralDriveRoleSchema.safeParse({ ...careerRole, roleUrl }).success).toBe(false);
    }
  });

  it.each([
    "http://careers.cedar-labs.com/42", "//careers.cedar-labs.com/42", "javascript:alert(1)",
    "https://name:secret@cedar-labs.com/42", "https://cedar-labs.com:8443/42", "https://localhost/42",
    "https://127.0.0.1/42", "https://2130706433/42", "https://[::1]/42", "https://jobs.internal/42",
    "https://jobs.local/42", "https://jobs.test/42", "https://jobs.example/42", "https://jobs.onion/42",
    "https://cedar-labs.com\\@localhost/42", "https://%63edar-labs.com/42", "https://cedar-labs.com/\n42",
    `https://cedar-labs.com/${"x".repeat(2048)}`,
  ])("refuses unsafe public role URLs: %s", roleUrl => {
    expect(referralDriveRoleSchema.safeParse({ ...careerRole, roleUrl }).success).toBe(false);
    expect(referralDriveRoleSchema.safeParse({ ...sharedRole, roleUrl }).success).toBe(false);
  });

  it.each([
    "https://careers.пример.рф/вакансии?язык=русский",
    "https://careers.xn--e1afmkfd.xn--p1ai/вакансии?язык=русский",
  ])("preserves non-Latin TLD role URLs exactly: %s", roleUrl => {
    expect(new URL(roleUrl).hostname).toBe("careers.xn--e1afmkfd.xn--p1ai");
    expect(referralDriveRoleSchema.parse({ ...careerRole, roleUrl }).roleUrl).toBe(roleUrl);
    expect(referralDriveRoleSchema.parse({ ...sharedRole, roleUrl }).roleUrl).toBe(roleUrl);
  });

  it("preserves international HTTPS role URLs; company ownership still needs server proof", () => {
    const roleUrl = "https://careers.cèdre.com/職種/開発?言語=日本語";
    expect(referralDriveRoleSchema.parse({ ...careerRole, roleUrl }).roleUrl).toBe(roleUrl);
    expect(referralDriveRoleSchema.safeParse({ ...careerRole, roleUrl: "https://jobs.lever.co/cedar/42" }).success).toBe(true);
  });

  it.each(["companyId", "companyDomain", "creatorId", "canonicalPersonId", "coHosts", "email", "workEmail", "threadId", "recipients", "privateEvidence", "salary", "compensation", "bonus", "reward", "credit", "price", "rank", "employerEndorsed"])("refuses untrusted/private field %s at every boundary", field => {
    expect(referralDriveCreateSchema.safeParse({ ...create(), [field]: "private" }).success).toBe(false);
    expect(referralDriveRoleSchema.safeParse({ ...sharedRole, [field]: "private" }).success).toBe(false);
    expect(referralDriveCoHostJoinSchema.safeParse({ slug, [field]: "private" }).success).toBe(false);
    if (field !== "companyDomain") expect(publicReferralDriveSchema.safeParse({ ...publicDrive(), [field]: "private" }).success).toBe(false);
    expect(publicReferralDriveSchema.safeParse({ ...publicDrive(), roles: [{ ...publicDrive().roles[0], [field]: "private" }] }).success).toBe(false);
  });

  it("accepts only opaque slugs for co-host joins; canonical identity comes from the session", () => {
    expect(referralDriveCoHostJoinSchema.parse({ slug })).toEqual({ slug });
    for (const invalid of ["", "cedar-team", "../private", `${slug}/`, `${slug}?email=private`, "é".repeat(22), "a".repeat(65)]) {
      expect(referralDriveSlugSchema.safeParse(invalid).success).toBe(false);
    }
  });

  it("rejects inconsistent public IDs, ordered roles, verification and publication clocks", () => {
    const drive = publicDrive();
    for (const change of [
      { employeeVerified: false }, { companyDomain: "person@gmail.com" }, { companyDomain: "gmail.com" },
      { expiresAt: "2026-12-31T01:00:00.124Z" }, { publishedAt: "2026-11-30T00:00:00.123Z" },
      { roles: [{ ...drive.roles[0], id: 0 }] }, { roles: [{ ...drive.roles[0], position: 11 }] },
      { roles: [{ ...drive.roles[0], position: 2 }] }, { roles: [drive.roles[0], { ...drive.roles[1], id: 1 }] },
    ]) expect(publicReferralDriveSchema.safeParse({ ...drive, ...change }).success).toBe(false);
  });

  // WALL-front (D-569): GET /api/drives answers the live drives shown on the wall beside posts.
  it("validates the public live-drive list response and refuses private fields", () => {
    expect(REFERRAL_DRIVES_LIST_MAX).toBe(50);
    expect(publicReferralDrivesResponseSchema.parse({ drives: [publicDrive()] })).toEqual({ drives: [publicDrive()] });
    expect(publicReferralDrivesResponseSchema.parse({ drives: [] })).toEqual({ drives: [] });
    expect(publicReferralDrivesResponseSchema.safeParse({ drives: [publicDrive()], email: "private@cedar-labs.com" }).success).toBe(false);
    expect(publicReferralDrivesResponseSchema.safeParse({ drives: [publicDrive()], total: 1 }).success).toBe(false);
    expect(publicReferralDrivesResponseSchema.safeParse({ drives: [{ ...publicDrive(), coHosts: ["private"] }] }).success).toBe(false);
    expect(publicReferralDrivesResponseSchema.safeParse({ drives: Array.from({ length: REFERRAL_DRIVES_LIST_MAX + 1 }, () => publicDrive()) }).success).toBe(false);
    expect(publicReferralDrivesResponseSchema.safeParse({ drives: Array.from({ length: REFERRAL_DRIVES_LIST_MAX }, () => publicDrive()) }).success).toBe(true);
  });
});
