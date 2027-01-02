import express from "express";
import request from "supertest";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ resolve: vi.fn(), save: vi.fn(), createSessionToken: vi.fn(), recordAuthEvent: vi.fn(), inserts: [] as unknown[], updates: [] as unknown[] }));
const chain = (rows: unknown[] = []): any => new Proxy(() => undefined, { get: (_t, k) => k === "then" ? undefined : (...a: unknown[]) => { if (k === "values") m.inserts.push(a[0]); if (k === "set") m.updates.push(a[0]); return k === "limit" ? Promise.resolve(rows) : chain(rows); } });
// QA-FIXTURE-employer-claimed-item: the employer branch now calls the fixture grant, which reads the pack
// catalogue from ../db. The grant itself is exercised in employerQaFixture.test.ts; here it only has to exist
// so the sign-in path is the same one production runs, and the fake chain makes it a no-op.
vi.mock("../db", () => ({ resolveLoginIdentity: m.resolve, saveVerifiedWorkEmail: m.save, UNLOCK_CREDIT_PACKS: { starter: { credits: 10 } }, getDb: async () => ({ insert: () => chain(), select: () => chain(), update: () => chain() }) }));
vi.mock("./sdk", () => ({ sdk: { createSessionToken: m.createSessionToken }, SESSION_ACCESS_TTL_MS: 1000 }));
vi.mock("./cookies", () => ({ getSessionCookieOptions: () => ({}) }));
vi.mock("./trustedClientIp", () => ({ resolveTrustedClientIp: () => "203.0.113.9" }));
vi.mock("../authEvents", () => ({ recordAuthEvent: m.recordAuthEvent }));
import { hashReviewerPassword, registerReviewerLoginRoutes, verifyReviewerPassword } from "./reviewerLogin";

const app = () => { const a = express(); a.use(express.json()); registerReviewerLoginRoutes(a); return a; };
const post = (a: express.Express, email: string, password: string) => request(a).post("/api/auth/reviewer/sign-in").send({ email, password });
beforeEach(() => {
  m.inserts.length = 0; m.updates.length = 0; Object.values(m).forEach(f => typeof f === "function" && (f as any).mockReset());
  m.resolve.mockResolvedValue({ id: 9, openId: "reviewer_x", name: "Demo", suspended: false }); m.createSessionToken.mockResolvedValue("tok"); m.save.mockResolvedValue(undefined);
  vi.stubEnv("REVIEWER_LOGIN_ENABLED", "true");
  vi.stubEnv("REVIEWER_SEEKER_PASSWORD_HASH", hashReviewerPassword("seeker-pass-1"));
  vi.stubEnv("REVIEWER_EMPLOYER_PASSWORD_HASH", hashReviewerPassword("employer-pass-1"));
  vi.stubEnv("REVIEWER_ADMIN_PASSWORD_HASH", hashReviewerPassword("admin-pass-1"));
});
afterEach(() => vi.unstubAllEnvs());

describe("reviewer sign-in", () => {
  it("hashes with scrypt and verifies only the right password", () => {
    const h = hashReviewerPassword("abc");
    expect(h.startsWith("scrypt$")).toBe(true);
    expect(verifyReviewerPassword("abc", h)).toBe(true);
    expect(verifyReviewerPassword("abd", h)).toBe(false);
    expect(verifyReviewerPassword("abc", undefined)).toBe(false);
  });
  it("is a 404 unless explicitly enabled", async () => {
    vi.stubEnv("REVIEWER_LOGIN_ENABLED", "");
    expect((await post(app(), "seeker@reviewer.skipwait.me", "seeker-pass-1")).status).toBe(404);
    expect(m.createSessionToken).not.toHaveBeenCalled();
  });
  it("signs the demo seeker in with the right password and lands on plans", async () => {
    const res = await post(app(), " Seeker@Reviewer.skipwait.me ", "seeker-pass-1");
    expect(res.status).toBe(200); expect(res.body).toEqual({ signedIn: true, role: "seeker", redirectTo: "/plans" });
    expect(m.resolve).toHaveBeenCalledWith(expect.objectContaining({ provider: "reviewer", email: "seeker@reviewer.skipwait.me" }));
    expect(res.headers["set-cookie"]?.[0]).toContain("tok");
  });
  it("rejects a wrong password, an unknown email and a real person's email with the same answer", async () => {
    const a = app();
    for (const [e, p] of [["seeker@reviewer.skipwait.me", "nope"], ["someone@gmail.com", "seeker-pass-1"], ["referrer@reviewer.skipwait.me", "x"]]) {
      const res = await post(a, e, p); expect(res.status).toBe(401); expect(res.body).toEqual({ error: "Email or password is not right." });
    }
    expect(m.createSessionToken).not.toHaveBeenCalled();
  });
  it("creates an approved demo employer account and no admin rights for the employer", async () => {
    const res = await post(app(), "employer@reviewer.skipwait.me", "employer-pass-1");
    expect(res.body.redirectTo).toBe("/employer");
    // QA-FIXTURE-employer-claimed-item: the reviewer employer is labelled a fixture in the column the admin
    // employer list already selects, so it cannot be mistaken for a real employer with real credits.
    expect(m.inserts).toContainEqual(expect.objectContaining({ approvalStatus: "approved", companyName: "Demo Employer - QA fixture (not a real company)" }));
    expect(m.updates).not.toContainEqual(expect.objectContaining({ role: "admin" }));
  });
  it("refuses the admin demo account unless REVIEWER_ALLOW_ADMIN is true (never on prod)", async () => {
    expect((await post(app(), "admin@reviewer.skipwait.me", "admin-pass-1")).status).toBe(401);
    vi.stubEnv("REVIEWER_ALLOW_ADMIN", "true");
    const res = await post(app(), "admin@reviewer.skipwait.me", "admin-pass-1");
    expect(res.status).toBe(200); expect(m.updates).toContainEqual({ role: "admin" });
  });
  // QA-admin-demo-access (D-542): the production admin QA demo needs both the release switch and the hash
  // derived by the protected reset from the owner's secret; missing either one refuses and grants nothing.
  it("refuses the admin demo with the switch on but no derived hash, and with a hash but the switch off", async () => {
    vi.stubEnv("REVIEWER_ALLOW_ADMIN", "true");
    vi.stubEnv("REVIEWER_ADMIN_PASSWORD_HASH", "");
    expect((await post(app(), "admin@reviewer.skipwait.me", "admin-pass-1")).status).toBe(401);
    expect(m.createSessionToken).not.toHaveBeenCalled();
    expect(m.updates).not.toContainEqual({ role: "admin" });
    vi.stubEnv("REVIEWER_ALLOW_ADMIN", "");
    expect((await post(app(), "admin@reviewer.skipwait.me", "admin-pass-1")).status).toBe(401);
    expect(m.updates).not.toContainEqual({ role: "admin" });
  });
  it("signs in only the fixed admin demo identity and never makes the founder an admin demo", async () => {
    vi.stubEnv("REVIEWER_ALLOW_ADMIN", "true");
    const res = await post(app(), "admin@reviewer.skipwait.me", "admin-pass-1");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ signedIn: true, role: "admin", redirectTo: "/admin" });
    expect(m.resolve).toHaveBeenCalledWith(expect.objectContaining({ provider: "reviewer", subject: "admin@reviewer.skipwait.me", email: "admin@reviewer.skipwait.me" }));
    expect(m.updates).toEqual([{ role: "admin" }]);
    for (const email of ["ayodhya@skipwait.me", "admin@skipwait.me"]) {
      expect((await post(app(), email, "admin-pass-1")).status).toBe(401);
    }
  });
  it("rate limits repeated failures", async () => {
    const a = app(); let last = 0;
    for (let i = 0; i < 9; i++) last = (await post(a, "seeker@reviewer.skipwait.me", "bad" + i)).status;
    expect(last).toBe(429);
    expect((await post(a, "seeker@reviewer.skipwait.me", "seeker-pass-1")).status).toBe(429);
  });
  // BUG-5755: several live QA jobs sign the same fixed demo seeker in at once, and a correct password is not a try to
  // stop. A burst of successful sign-ins must not lock the demo seeker out of its own QA run.
  it("does not rate limit a burst of successful demo seeker sign-ins (BUG-5755)", async () => {
    const a = app();
    for (let i = 0; i < 20; i++) expect((await post(a, "seeker@reviewer.skipwait.me", "seeker-pass-1")).status).toBe(200);
  });
  it("counts only failures toward the limit; a success between failures neither resets nor spends it (BUG-5755)", async () => {
    const a = app();
    for (let i = 0; i < 7; i++) expect((await post(a, "seeker@reviewer.skipwait.me", "bad" + i)).status).toBe(401);
    expect((await post(a, "seeker@reviewer.skipwait.me", "seeker-pass-1")).status).toBe(200);
    expect((await post(a, "seeker@reviewer.skipwait.me", "bad-8")).status).toBe(401);
    expect((await post(a, "seeker@reviewer.skipwait.me", "seeker-pass-1")).status).toBe(429);
  });
});

// ADMIN-activity-log (D-393): a demo sign-in and a wrong demo password each leave one auth row, never the password.
describe("reviewer sign-in events", () => {
  const events = () => m.recordAuthEvent.mock.calls.map(call => call[1]);
  it("records the demo sign-in for its account", async () => {
    await post(app(), "seeker@reviewer.skipwait.me", "seeker-pass-1");
    expect(events()).toEqual([{ action: "auth.reviewer_sign_in", outcome: "success", email: "seeker@reviewer.skipwait.me", method: "reviewer", plane: "reviewer", userId: 9 }]);
  });
  it("records a wrong password as a failure without the password", async () => {
    await post(app(), "seeker@reviewer.skipwait.me", "not-the-password");
    expect(events()).toEqual([expect.objectContaining({ action: "auth.reviewer_sign_in", outcome: "failure", reason: "wrong_password" })]);
    expect(JSON.stringify(events())).not.toContain("not-the-password");
  });
});

// P0-email-code-server (D-491 (2)): the demo sign-in's per-network limit counts the visitor's own address.
describe("reviewer sign-in limits per real visitor (P0-email-code-server)", () => {
  const proxied = () => { const a = express(); a.set("trust proxy", true); a.use(express.json()); registerReviewerLoginRoutes(a); return a; };
  it("fifteen wrong tries from one visitor leave another visitor's sign-in open", async () => {
    const server = proxied();
    const attempt = (ip: string, email: string, password: string) => request(server).post("/api/auth/reviewer/sign-in").set("X-Forwarded-For", ip).send({ email, password });
    for (let call = 0; call < 15; call += 1) expect((await attempt("198.51.100.1", `x${call}@example.com`, "wrong")).status).toBe(401);
    expect((await attempt("198.51.100.1", "y@example.com", "wrong")).status).toBe(429);
    const other = await attempt("198.51.100.2", "seeker@reviewer.skipwait.me", "seeker-pass-1");
    expect(other.status).toBe(200);
    expect(other.body).toEqual({ signedIn: true, role: "seeker", redirectTo: "/plans" });
  });
});
