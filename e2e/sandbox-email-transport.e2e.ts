// QA-sandbox-email-transport (D-516 within D-393/D-482/D-491): real-MySQL route proof for the dark transport's
// switched-on boundary. Only the provider envelope recipient changes for the two fixed sandbox accounts; the
// canonical email, code storage, D-406 link identity, verified aliases, canonical person and sessions keep the
// reviewer identity, and no Testmail address becomes an account, alias or employer.
import { and, eq, inArray, like, sql } from "drizzle-orm";
import express from "express";
import supertest from "supertest";
import { expect, test } from "playwright/test";
import { canonicalPeople, profiles, users, verifiedLoginAliases } from "../drizzle/schema";
import { SANDBOX_REFERRER_EMAIL, SANDBOX_SEEKER_EMAIL, isSandboxAccount } from "../shared/sandboxRequests";

const target = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
if (!["127.0.0.1", "localhost"].includes(target.hostname) || target.pathname !== "/skipwait") throw new Error("Sandbox email transport QA requires the local e2e database");
process.env.DATABASE_URL = target.href;
process.env.JWT_SECRET ||= "e2e-sandbox-email-transport-secret";

const NAMESPACE = "skipwaitqa";
const ON = { enabled: true, env: { TESTMAIL_NAMESPACE: NAMESPACE } };
const SINK = /^skipwaitqa\.qa-(seeker|referrer)@inbox\.testmail\.app$/;
const CODE = /Your skipwait\.me sign-in code is (\d{6})/;
const LINK = /https:\/\/skipwait\.me\/sign-in#email-link&[^\s]+/;

let savedProvider: { key?: string; from?: string } = {};
test.beforeAll(() => {
  savedProvider = { key: process.env.ZEPTOMAIL_API_KEY, from: process.env.ZEPTOMAIL_FROM_EMAIL };
  process.env.ZEPTOMAIL_API_KEY ||= "e2e-fake-zepto-key";
  process.env.ZEPTOMAIL_FROM_EMAIL ||= "noreply@skipwait.me";
});
test.afterAll(() => {
  if (savedProvider.key === undefined) delete process.env.ZEPTOMAIL_API_KEY; else process.env.ZEPTOMAIL_API_KEY = savedProvider.key;
  if (savedProvider.from === undefined) delete process.env.ZEPTOMAIL_FROM_EMAIL; else process.env.ZEPTOMAIL_FROM_EMAIL = savedProvider.from;
});

test("route sign-in through the role mailbox keeps the canonical reviewer identity and adds no Testmail alias", async () => {
  const db = await import("../server/db");
  const fx = await db.getDb();
  if (!fx) throw new Error("Local e2e MySQL is unavailable");
  const { registerSeekerEmailCodeRoutes } = await import("../server/_core/seekerEmailCode");
  const { registerReferrerOtpLoginRoutes } = await import("../server/_core/otpLogin");
  const { createWorkEmailOtpService, signInEmailMessage } = await import("../server/workEmailOtp");
  const { createTransactionalEmailSender } = await import("../server/emailDelivery");
  const { passwordEmailStanding } = await import("../server/passwordAccountLookup");

  // The two fixed D-393 accounts, provisioned through the real canonical resolver and profile paths.
  const provision = async (role: "seeker" | "referrer", email: string) => db.resolveLoginIdentity({
    provider: "reviewer", subject: email, openId: `reviewer_${role}`, email, emailVerified: true, name: `Demo ${role}`, loginMethod: "reviewer_password",
  });
  const seekerAccount = await provision("seeker", SANDBOX_SEEKER_EMAIL);
  const referrerAccount = await provision("referrer", SANDBOX_REFERRER_EMAIL);
  await fx.insert(profiles).values({ userId: seekerAccount.id, accountType: "job_seeker", isOnboarded: true }).onDuplicateKeyUpdate({ set: { accountType: "job_seeker", isOnboarded: true } });
  await db.saveVerifiedWorkEmail(referrerAccount.id, SANDBOX_REFERRER_EMAIL);

  const providerCalls: Array<{ to: string; body: string }> = [];
  const sender = createTransactionalEmailSender({
    fetchImpl: (async (_url: string, init?: { body?: string }) => {
      const body = String(init?.body ?? "");
      providerCalls.push({ to: JSON.parse(body).to?.[0]?.email_address?.address ?? "", body });
      return new Response(JSON.stringify({ request_id: `qa-${providerCalls.length}` }), { status: 200 });
    }) as unknown as typeof fetch,
    sandboxTransport: ON,
  });
  // The fake provider is the only stand-in; the code store, limits, resolver and sessions are the real ones.
  const service = createWorkEmailOtpService({
    sandboxTransport: ON,
    sendEmail: async input => sender({ to: input.to, ...signInEmailMessage(input, { enabled: true, origin: "https://skipwait.me" }) }),
  });
  const app = express();
  app.use(express.json());
  registerSeekerEmailCodeRoutes(app, { service, enabled: true, now: () => Date.now(), standing: passwordEmailStanding, sandboxTransport: ON });
  registerReferrerOtpLoginRoutes(app);
  const http = supertest(app);
  const post = (path: string, body: object) => http.post(path).set("Sec-Fetch-Site", "same-origin").send(body);
  const counts = async () => ({
    people: (await fx.select({ value: sql<number>`count(*)` }).from(canonicalPeople))[0]?.value ?? 0,
    users: (await fx.select({ value: sql<number>`count(*)` }).from(users))[0]?.value ?? 0,
    testmailAliases: (await fx.select({ value: sql<number>`count(*)` }).from(verifiedLoginAliases).where(like(verifiedLoginAliases.normalizedVerifiedEmail, "%testmail%")))[0]?.value ?? 0,
    testmailUsers: (await fx.select({ value: sql<number>`count(*)` }).from(users).where(like(users.email, "%testmail%")))[0]?.value ?? 0,
    testmailPeople: (await fx.select({ value: sql<number>`count(*)` }).from(canonicalPeople).where(like(canonicalPeople.normalizedVerifiedEmail, "%testmail%")))[0]?.value ?? 0,
  });
  const codeFrom = (body: string) => {
    const parsed = JSON.parse(body) as { textbody: string; subject: string };
    const code = CODE.exec(parsed.textbody)?.[1];
    const link = LINK.exec(parsed.textbody)?.[0];
    if (!code || !link) throw new Error("Missing code or sign-in link in the role mailbox message");
    // The D-406 link, subject and body keep the canonical reviewer identity, never the sink address.
    expect(parsed.subject).toBe(`${code} is your skipwait.me sign-in code`);
    expect(parsed.textbody).not.toContain("@inbox.testmail.app");
    return { code, link, text: parsed.textbody };
  };

  const before = await counts();
  // Standing really is the shared reviewer domain's referrer work email before the narrow exemption.
  expect(await passwordEmailStanding(SANDBOX_SEEKER_EMAIL)).toBe("referrer_work_email");

  const seekerSent = await post("/api/auth/workos/email-code/send", { email: SANDBOX_SEEKER_EMAIL });
  expect(seekerSent.status).toBe(200);
  expect(seekerSent.body).toEqual({ sent: true });
  // The referrer's own route uses the shipped service; its send is exercised with the same real store and limits.
  await expect(service.sendCode(SANDBOX_REFERRER_EMAIL, { plane: "r" })).resolves.toEqual({ sent: true, reason: "sent" });

  expect(providerCalls).toHaveLength(2);
  expect(providerCalls.map(call => call.to).sort()).toEqual([`${NAMESPACE}.qa-referrer@inbox.testmail.app`, `${NAMESPACE}.qa-seeker@inbox.testmail.app`]);
  for (const call of providerCalls) expect(call.to).toMatch(SINK);
  const seekerMail = providerCalls.find(call => call.to.includes("qa-seeker"));
  const referrerMail = providerCalls.find(call => call.to.includes("qa-referrer"));
  if (!seekerMail || !referrerMail) throw new Error("Missing role mailbox message");
  const seeker = codeFrom(seekerMail.body);
  const referrer = codeFrom(referrerMail.body);
  expect(decodeURIComponent(seeker.link)).toContain(`e=${SANDBOX_SEEKER_EMAIL}`);
  expect(decodeURIComponent(seeker.text)).toContain(`e=${SANDBOX_SEEKER_EMAIL}`);
  expect(decodeURIComponent(referrer.link)).toContain(`e=${SANDBOX_REFERRER_EMAIL}`);

  // Wrong role, lookalike address and the seeker route for the referrer account all refuse before identity work.
  expect((await post("/api/auth/workos/email-code/verify", { email: SANDBOX_SEEKER_EMAIL, code: referrer.code })).status).toBe(400);
  expect((await post("/api/auth/workos/email-code/verify", { email: SANDBOX_REFERRER_EMAIL, code: referrer.code })).status).toBe(403);
  expect((await post("/api/auth/workos/email-code/send", { email: "seeker+qa@reviewer.skipwait.me" })).status).toBe(403);
  expect((await post("/api/auth/workos/email-code/verify", { email: "seeker+qa@reviewer.skipwait.me", code: seeker.code })).status).toBe(403);
  expect((await post("/api/auth/otp/verify", { email: SANDBOX_REFERRER_EMAIL, code: seeker.code })).status).toBe(400);

  const seekerVerified = await post("/api/auth/workos/email-code/verify", { email: SANDBOX_SEEKER_EMAIL, code: seeker.code });
  expect(seekerVerified.status).toBe(200);
  expect(seekerVerified.body).toEqual({ signedIn: true });
  expect(seekerVerified.headers["set-cookie"]?.[0]).toContain("app_session_id=");
  expect((await post("/api/auth/workos/email-code/verify", { email: SANDBOX_SEEKER_EMAIL, code: seeker.code })).status).toBe(400);

  const referrerVerified = await post("/api/auth/otp/verify", { email: SANDBOX_REFERRER_EMAIL, code: referrer.code });
  expect(referrerVerified.status).toBe(200);
  expect(referrerVerified.body).toMatchObject({ signedIn: true, email: SANDBOX_REFERRER_EMAIL });
  expect(referrerVerified.headers["set-cookie"]?.[0]).toContain("app_session_id=");
  expect((await post("/api/auth/otp/verify", { email: SANDBOX_REFERRER_EMAIL, code: referrer.code })).status).toBe(400);

  const after = await counts();
  expect(after.people).toBe(before.people);
  expect(after.users).toBe(before.users);
  expect(after.testmailAliases).toBe(0);
  expect(after.testmailUsers).toBe(0);
  expect(after.testmailPeople).toBe(0);
  // Every alias carrying a fixed sandbox email still belongs to that same canonical reviewer person.
  const aliases = await fx.select().from(verifiedLoginAliases).where(inArray(verifiedLoginAliases.normalizedVerifiedEmail, [SANDBOX_SEEKER_EMAIL, SANDBOX_REFERRER_EMAIL]));
  for (const alias of aliases) expect([seekerAccount.canonicalPersonId, referrerAccount.canonicalPersonId]).toContain(alias.canonicalPersonId);
  expect((await fx.select().from(verifiedLoginAliases).where(and(eq(verifiedLoginAliases.provider, "email_code"), eq(verifiedLoginAliases.subject, SANDBOX_SEEKER_EMAIL))))[0])
    .toMatchObject({ canonicalUserId: seekerAccount.id, canonicalPersonId: seekerAccount.canonicalPersonId });
  expect((await fx.select().from(verifiedLoginAliases).where(and(eq(verifiedLoginAliases.provider, "work_email_otp"), eq(verifiedLoginAliases.subject, SANDBOX_REFERRER_EMAIL))))[0])
    .toMatchObject({ canonicalUserId: referrerAccount.id, canonicalPersonId: referrerAccount.canonicalPersonId });
  // The Testmail sink earned no sandbox classification, alias or employer authority.
  const sink = `${NAMESPACE}.qa-seeker@inbox.testmail.app`;
  expect(isSandboxAccount(sink)).toBe(false);
  expect(await fx.select().from(verifiedLoginAliases).where(eq(verifiedLoginAliases.normalizedVerifiedEmail, sink))).toEqual([]);
  expect(await fx.select().from(profiles).where(eq(profiles.workEmailDomain, "inbox.testmail.app"))).toEqual([]);
});
