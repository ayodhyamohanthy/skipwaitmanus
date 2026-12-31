import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { resolveMx } from "node:dns/promises";
import { drizzle } from "drizzle-orm/mysql2";
import type { Pool } from "mysql2/promise";
import { getDb } from "./db";
import { workEmailStorageKeys } from "./workEmailKey";
import { OTP_HMAC_SINCE, OTP_RESEND_COOLDOWN_SECONDS, OtpLockedError, createWorkEmailOtpService, hashCode, isValidOtpLoginEmail, isValidWorkEmailOtpEmail, limiterKey, otpEmailMessage, reportOtpSend, signInEmailMessage, workEmailConfirmMessage } from "./workEmailOtp";
import { parseEmailSignInHash } from "../shared/emailSignIn";

vi.mock("./db", async () => {
  const { isCorporateEmailDomain } = await import("../shared/const");
  return { getDb: vi.fn(), isWorkEmailDomain: isCorporateEmailDomain };
});
vi.mock("node:dns/promises", () => ({ resolveMx: vi.fn(), resolve4: vi.fn() }));

beforeEach(() => {
  vi.mocked(getDb).mockResolvedValue(null);
  vi.mocked(resolveMx).mockResolvedValue([{ exchange: "mail.acme.com", priority: 10 }]);
});
afterEach(() => { vi.useRealTimers(); vi.clearAllMocks(); });

function connectedDatabase() {
  const query = vi.fn(async (_query: { sql: string }, _params: unknown[]) => [{ affectedRows: 1, insertId: 1 }, []]);
  const db = drizzle({ client: { query } as unknown as Pool });
  vi.mocked(getDb).mockResolvedValue(db);
  return { query, db };
}

/** The code row's own insert, told apart from the send record's insert (P0-email-code-server writes one per send). */
const codeInserts = (query: ReturnType<typeof connectedDatabase>["query"]) =>
  query.mock.calls.filter(call => String(call[0]?.sql ?? "").includes("workEmailOtpCodes"));

describe("work email OTP validation", () => {
  it("accepts only plausible company addresses and rejects malformed or consumer ones", () => {
    expect(isValidWorkEmailOtpEmail("ref@acme.com")).toBe(true);
    expect(isValidWorkEmailOtpEmail("REF@ACME.COM")).toBe(true);
    // Referrer-plane OTP is work-email-only: consumer inboxes never receive codes.
    expect(isValidWorkEmailOtpEmail("seeker@gmail.com")).toBe(false);
    expect(isValidWorkEmailOtpEmail("person@outlook.com")).toBe(false);
    expect(isValidWorkEmailOtpEmail("not-an-email")).toBe(false);
    expect(isValidWorkEmailOtpEmail("")).toBe(false);
    expect(isValidWorkEmailOtpEmail("a@b")).toBe(false);
  });

  it("seeker plane accepts consumer mailboxes while the referrer plane stays work-email-only", () => {
    // FOUNDER-LOCKED login rule: job seekers sign in with personal email, referrers with work email only.
    expect(isValidOtpLoginEmail("asha@gmail.com", { seeker: true })).toBe(true);
    expect(isValidOtpLoginEmail("a.sha+jobs@gmail.com", { seeker: true })).toBe(true);
    expect(isValidOtpLoginEmail("person@outlook.com", { seeker: true })).toBe(true);
    expect(isValidOtpLoginEmail("ref@acme.com", { seeker: true })).toBe(true);
    expect(isValidOtpLoginEmail("not-an-email", { seeker: true })).toBe(false);
    expect(isValidOtpLoginEmail("", { seeker: true })).toBe(false);
    expect(isValidOtpLoginEmail("asha@gmail.com")).toBe(false);
    expect(isValidOtpLoginEmail("ref@acme.com")).toBe(true);
  });

  it("hashes codes with the email salt so identical codes differ per address", () => {
    expect(hashCode("a@acme.com", "123456")).not.toBe(hashCode("b@acme.com", "123456"));
    expect(hashCode("a@acme.com", "123456")).toHaveLength(64);
  });
});

describe("work email OTP message", () => {
  it("leads the subject with the code so the phone can offer it without opening the email", () => {
    const message = otpEmailMessage("482913");
    expect(message.subject).toBe("482913 is your skipwait.me verification code");
    expect(message.subject.startsWith("482913")).toBe(true);
    expect(message.text).toContain("Your skipwait.me verification code is 482913.");
    expect(message.text).toContain("expires in 10 minutes");
  });
});

// D-1101: the seeker's emailed link carries the page that asked for sign-in; REFER-signin-email-link-return
// (D-10000000000000000000) does the same for the referrer sign-in link; the D-494 confirm link stays unchanged.
describe("D-1101 sign-in email returnTo", () => {
  const linkIn = (text: string) => text.match(/https?:\/\/\S+/)?.[0] ?? "";

  it("puts a seeker returnTo in the link query and leaves the fragment unchanged", () => {
    const message = signInEmailMessage({ to: "ana@gmail.com", code: "123456", seeker: true, returnTo: "/ask" }, { enabled: true, origin: "https://skipwait.me" });
    const url = new URL(linkIn(message.text));
    expect(url.search).toBe("?returnTo=%2Fask");
    expect(parseEmailSignInHash(url.hash)).toEqual({ email: "ana@gmail.com", code: "123456", plane: "s" });
    expect(message.html).toContain(linkIn(message.text).replace(/&/g, "&amp;"));
  });

  it("keeps the referrer link and the D-494 confirm link byte-identical without a returnTo", () => {
    const referrer = signInEmailMessage({ to: "ref@acme.com", code: "654321" }, { enabled: true, origin: "https://skipwait.me" });
    expect(linkIn(referrer.text)).toBe("https://skipwait.me/sign-in#email-link&e=ref%40acme.com&c=654321&p=r");
    const confirm = workEmailConfirmMessage("ref@acme.com", "654321", "Acme", { origin: "https://skipwait.me" });
    expect(linkIn(confirm.text)).toBe(linkIn(referrer.text));
  });

  it("puts a referrer returnTo in the sign-in link query and leaves its fragment and the confirm link unchanged", () => {
    const message = signInEmailMessage({ to: "ref@acme.com", code: "654321", returnTo: "/referrer?request=9" }, { enabled: true, origin: "https://skipwait.me" });
    const url = new URL(linkIn(message.text));
    expect(url.search).toBe("?returnTo=%2Freferrer%3Frequest%3D9");
    expect(parseEmailSignInHash(url.hash)).toEqual({ email: "ref@acme.com", code: "654321", plane: "r" });
    expect(message.html).toContain(linkIn(message.text).replace(/&/g, "&amp;"));
    const confirm = workEmailConfirmMessage("ref@acme.com", "654321", "Acme", { origin: "https://skipwait.me" });
    expect(linkIn(confirm.text)).toBe("https://skipwait.me/sign-in#email-link&e=ref%40acme.com&c=654321&p=r");
  });

  it("threads the seeker returnTo through sendCode to the sender", async () => {
    connectedDatabase();
    const sendEmail = vi.fn(async () => ({ sent: true, reason: "sent" }));
    await createWorkEmailOtpService({ sendEmail, now: () => 1_900_000_000_000 }).sendCode("ana@gmail.com", { seeker: true, returnTo: "/ask" });
    expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ to: "ana@gmail.com", seeker: true, returnTo: "/ask" }));
  });

  it("threads the referrer returnTo through sendCode to the sender", async () => {
    connectedDatabase();
    const sendEmail = vi.fn(async () => ({ sent: true, reason: "sent" }));
    await createWorkEmailOtpService({ sendEmail, now: () => 1_900_000_000_000 }).sendCode("ref@acme.com", { returnTo: "/referrer?request=9" });
    expect(sendEmail.mock.calls[0][0]).toMatchObject({ to: "ref@acme.com", returnTo: "/referrer?request=9" });
    expect(sendEmail.mock.calls[0][0]).not.toHaveProperty("seeker");
  });
});

describe("work email OTP delivery", () => {
  it("stores a code when delivery succeeds after nine seconds", async () => {
    vi.useFakeTimers();
    const { db, query } = connectedDatabase();
    const insert = vi.spyOn(db, "insert");
    const sendEmail = vi.fn(() => new Promise<{ sent: boolean; reason: string }>(resolve => {
      setTimeout(() => resolve({ sent: true, reason: "sent" }), 9_000);
    }));
    const pending = createWorkEmailOtpService({ sendEmail }).sendCode("ref@acme.com");
    await vi.advanceTimersByTimeAsync(9_000);
    expect(await pending).toEqual({ sent: true, reason: "sent" });
    expect(codeInserts(query)).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("uses a 30 second resend cooldown and reports how long to wait", async () => {
    expect(OTP_RESEND_COOLDOWN_SECONDS).toBe(30);
    const { query } = connectedDatabase();
    query.mockImplementation(async () => [{ affectedRows: 0, insertId: 0 }, []]);
    const result = await createWorkEmailOtpService({ sendEmail: vi.fn(async () => ({ sent: true, reason: "sent" })), now: () => 1_000_000 }).sendCode("ref@acme.com", { ip: "1.2.3.4" });
    expect(result.sent).toBe(false); expect(result.reason).toBe("rate_limited");
    expect(result.retryAfterSeconds).toBeGreaterThan(0); expect(result.retryAfterSeconds).toBeLessThanOrEqual(600);
  });

  it("refuses to check a code while the email and IP pair is locked, and says when it ends", async () => {
    const { query } = connectedDatabase();
    const until = new Date(5_000_000 + 10 * 60_000);
    query.mockImplementation(async (q: { sql: string }) => q.sql.includes("MAX(expiresAt)") ? [[{ until }], []] : [{ affectedRows: 1, insertId: 1 }, []]);
    const error = await createWorkEmailOtpService({ now: () => 5_000_000 }).verifyCode("ref@acme.com", "123456", { ip: "1.2.3.4" }).catch(reason => reason);
    expect(error).toBeInstanceOf(OtpLockedError);
    expect(error.retryAfterSeconds).toBe(600);
    expect(error.lockedUntil.getTime()).toBe(until.getTime());
    // The code itself was never looked up while locked.
    expect(query.mock.calls.some(([q]) => (q as { sql: string }).sql.includes("FROM workEmailOtpCodes"))).toBe(false);
  });

  it.each(["delivery_failed", "not_configured"])("does not store a code after %s", async reason => {
    const { db, query } = connectedDatabase();
    const insert = vi.spyOn(db, "insert");
    const sendEmail = vi.fn(async () => ({ sent: false, reason }));
    expect(await createWorkEmailOtpService({ sendEmail }).sendCode("ref@acme.com")).toEqual({ sent: false, reason });
    expect(codeInserts(query)).toHaveLength(0);
  });

  it("normalizes a rejected delivery promise without storing a code", async () => {
    const { db, query } = connectedDatabase();
    const insert = vi.spyOn(db, "insert");
    const sendEmail = vi.fn(async () => { throw new Error("network unavailable"); });
    await expect(createWorkEmailOtpService({ sendEmail }).sendCode("ref@acme.com")).resolves.toEqual({ sent: false, reason: "delivery_failed" });
    expect(codeInserts(query)).toHaveLength(0);
  });

  it("seeker send accepts a gmail address and stores the code, while the referrer plane still refuses it", async () => {
    const { db, query } = connectedDatabase();
    const insert = vi.spyOn(db, "insert");
    const sendEmail = vi.fn(async () => ({ sent: true, reason: "sent" }));
    const service = createWorkEmailOtpService({ sendEmail });
    await expect(service.sendCode("asha@gmail.com", { ip: "1.2.3.4", seeker: true })).resolves.toEqual({ sent: true, reason: "sent" });
    expect(sendEmail).toHaveBeenCalledWith({ to: "asha@gmail.com", code: expect.stringMatching(/^\d{6}$/), seeker: true });
    expect(codeInserts(query)).toHaveLength(1);
    const storedAfterSeekerSend = codeInserts(query).length;
    sendEmail.mockClear(); insert.mockClear();
    await expect(service.sendCode("asha@gmail.com", { ip: "1.2.3.4" })).resolves.toEqual({ sent: false, reason: "invalid_email" });
    expect(sendEmail).not.toHaveBeenCalled();
    expect(codeInserts(query)).toHaveLength(storedAfterSeekerSend);
  });

  it("seeker verify reaches the code store for a gmail address, referrer plane short-circuits it", async () => {
    const { query } = connectedDatabase();
    const service = createWorkEmailOtpService({ now: () => 5_000_000 });
    expect(await service.verifyCode("asha@gmail.com", "123456", { ip: "1.2.3.4", seeker: true })).toBe(false);
    const seekerLookedUp = query.mock.calls.some(([q]) => (q as { sql: string }).sql.includes("FROM workEmailOtpCodes"));
    expect(seekerLookedUp).toBe(true);
    query.mockClear();
    expect(await service.verifyCode("asha@gmail.com", "123456", { ip: "1.2.3.4" })).toBe(false);
    const referrerLookedUp = query.mock.calls.some(([q]) => (q as { sql: string }).sql.includes("FROM workEmailOtpCodes"));
    expect(referrerLookedUp).toBe(false);
  });

  it("does not leave a timeout running after immediate delivery", async () => {
    vi.useFakeTimers();
    connectedDatabase();
    const sendEmail = vi.fn(async () => ({ sent: true, reason: "sent" }));
    await expect(createWorkEmailOtpService({ sendEmail }).sendCode("ref@acme.com")).resolves.toEqual({ sent: true, reason: "sent" });
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("work email OTP service input contract", () => {
  it("rejects invalid input before any storage or delivery call", async () => {
    const sendEmail = vi.fn();
    const service = createWorkEmailOtpService({ sendEmail: sendEmail as never });
    const result = await service.sendCode("not-an-email");
    expect(result).toEqual({ sent: false, reason: "invalid_email" });
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("rejects malformed codes during verification without storage access", async () => {
    const service = createWorkEmailOtpService();
    expect(await service.verifyCode("ref@acme.com", "12")).toBe(false);
    expect(await service.verifyCode("not-an-email", "123456")).toBe(false);
  });
});

// D-100.otp-hmac: a six-digit code has a million values, so a stored SHA-256 of `email:code`
// is recoverable offline by anyone holding a row. The stored hash is an HMAC under a server key.
describe("work email OTP code hash (D-100.otp-hmac)", () => {
  const legacySha256 = (email: string, code: string) => createHash("sha256").update(`${email.toLowerCase()}:${code}`).digest("hex");
  const cutoff = Date.parse(OTP_HMAC_SINCE);

  function databaseWithCode(row: { codeHash: string; attempts?: number; createdAt: Date }) {
    const { query, db } = connectedDatabase();
    query.mockImplementation(async (q: { sql: string }) => {
      if (q.sql.includes("MAX(expiresAt)")) return [[{ until: null }], []];
      if (q.sql.includes("SELECT") && q.sql.includes("FROM workEmailOtpCodes")) return [[{ id: 7, codeHash: row.codeHash, attempts: row.attempts ?? 0, createdAt: row.createdAt }], []];
      return [{ affectedRows: 1, insertId: 1 }, []];
    });
    return { query, db };
  }
  const attemptCounted = (query: ReturnType<typeof connectedDatabase>["query"]) =>
    query.mock.calls.some(([q]) => /update `workEmailOtpCodes` set `attempts`/i.test((q as { sql: string }).sql));
  const consumed = (query: ReturnType<typeof connectedDatabase>["query"]) =>
    query.mock.calls.some(([q]) => /update `workEmailOtpCodes` set `consumedAt`/i.test((q as { sql: string }).sql));

  it("has a valid ISO cutoff for the legacy form", () => {
    expect(Number.isFinite(cutoff)).toBe(true);
    expect(new Date(cutoff).toISOString()).toBe(OTP_HMAC_SINCE);
  });

  it("stores a keyed HMAC, never SHA-256 of email:code, at the same 64-hex width", async () => {
    expect(hashCode("ref@acme.com", "123456")).not.toBe(legacySha256("ref@acme.com", "123456"));
    expect(hashCode("ref@acme.com", "123456")).toMatch(/^[0-9a-f]{64}$/);
    expect(hashCode("ref@acme.com", "123456", "key-a")).not.toBe(hashCode("ref@acme.com", "123456", "key-b"));
    expect(hashCode("REF@ACME.COM", "123456")).toBe(hashCode("ref@acme.com", "123456"));
    const { query } = connectedDatabase();
    const sendEmail = vi.fn(async (_input: { to: string; code: string }) => ({ sent: true, reason: "sent" }));
    await createWorkEmailOtpService({ sendEmail }).sendCode("ref@acme.com", { ip: "1.2.3.4" });
    const code = sendEmail.mock.calls[0][0].code;
    const insertCall = query.mock.calls.find(([q]) => /insert into `workEmailOtpCodes`/i.test((q as { sql: string }).sql));
    expect(insertCall).toBeDefined();
    const params = (insertCall?.[1] ?? []) as unknown[];
    const stored = params.find(value => typeof value === "string" && /^[0-9a-f]{64}$/.test(value));
    expect(stored).toBe(hashCode("ref@acme.com", code));
    expect(stored).not.toBe(legacySha256("ref@acme.com", code));
  });

  it("verifies the right code against an HMAC row and consumes it", async () => {
    const { query } = databaseWithCode({ codeHash: hashCode("ref@acme.com", "123456"), createdAt: new Date(cutoff + 60_000) });
    expect(await createWorkEmailOtpService({ now: () => cutoff + 120_000 }).verifyCode("ref@acme.com", "123456", { ip: "1.2.3.4" })).toBe(true);
    expect(consumed(query)).toBe(true);
    expect(attemptCounted(query)).toBe(false);
  });

  it("still verifies a legacy SHA-256 row created before the cutoff", async () => {
    const { query } = databaseWithCode({ codeHash: legacySha256("ref@acme.com", "123456"), createdAt: new Date(cutoff - 60_000) });
    expect(await createWorkEmailOtpService({ now: () => cutoff + 60_000 }).verifyCode("ref@acme.com", "123456", { ip: "1.2.3.4" })).toBe(true);
    expect(consumed(query)).toBe(true);
  });

  it("refuses a legacy-form hash on a row created after the cutoff and counts the attempt", async () => {
    const { query } = databaseWithCode({ codeHash: legacySha256("ref@acme.com", "123456"), createdAt: new Date(cutoff + 60_000) });
    expect(await createWorkEmailOtpService({ now: () => cutoff + 120_000 }).verifyCode("ref@acme.com", "123456", { ip: "1.2.3.4" })).toBe(false);
    expect(consumed(query)).toBe(false);
    expect(attemptCounted(query)).toBe(true);
  });

  it("a wrong code still counts an attempt on an HMAC row", async () => {
    const { query } = databaseWithCode({ codeHash: hashCode("ref@acme.com", "123456"), createdAt: new Date(cutoff + 60_000) });
    expect(await createWorkEmailOtpService({ now: () => cutoff + 120_000 }).verifyCode("ref@acme.com", "654321", { ip: "1.2.3.4" })).toBe(false);
    expect(consumed(query)).toBe(false);
    expect(attemptCounted(query)).toBe(true);
  });
});

// P0-email-code-server (D-491): sign-in codes for everyone shared one container IP, a rate-limited verify read as a
// wrong code, only the newest code worked, and a failed send still spent the person's allowance.
describe("sign-in email codes after the P0 (D-491)", () => {
  type Call = { sql: string; params: unknown[] };
  const calls = (query: ReturnType<typeof connectedDatabase>["query"]): Call[] => query.mock.calls.map(([q, params]) => ({ sql: (q as { sql: string }).sql, params: (params ?? []) as unknown[] }));
  const usesKey = (query: ReturnType<typeof connectedDatabase>["query"], key: string) => calls(query).some(call => call.params.includes(key));
  const liveCodes = (rows: Array<{ id: number; code: string; attempts?: number }>, email = "ref@acme.com", createdAt = new Date(Date.parse(OTP_HMAC_SINCE) + 60_000)) => {
    const { query, db } = connectedDatabase();
    query.mockImplementation(async (q: { sql: string }) => {
      if (q.sql.includes("MAX(expiresAt)")) return [[{ until: null }], []];
      if (q.sql.includes("SELECT") && q.sql.includes("FROM workEmailOtpCodes")) return [rows.map(row => ({ id: row.id, codeHash: hashCode(email, row.code), attempts: row.attempts ?? 0, createdAt })), []];
      return [{ affectedRows: 1, insertId: 1 }, []];
    });
    return { query, db };
  };
  const at = Date.parse(OTP_HMAC_SINCE) + 120_000;

  it("keeps no per-IP bucket for an unknown address, so unknown callers never share one limit", async () => {
    const { query } = connectedDatabase();
    const service = createWorkEmailOtpService({ sendEmail: vi.fn(async () => ({ sent: true, reason: "sent" })), now: () => at });
    await service.sendCode("ref@acme.com", {});
    await service.sendCode("ref2@acme.com", { ip: "unknown" });
    expect(usesKey(query, limiterKey("ip10m", "unknown"))).toBe(false);
    await service.checkCode("ref@acme.com", "123456", { ip: "unknown" });
    expect(usesKey(query, limiterKey("verify-ip10m", "unknown"))).toBe(false);
    expect(usesKey(query, limiterKey("vlock-ip", "unknown"))).toBe(false);
    query.mockClear();
    await service.sendCode("ref3@acme.com", { ip: "198.51.100.7" });
    expect(usesKey(query, limiterKey("ip10m", "198.51.100.7"))).toBe(true);
  });

  it("allows five code emails to one address in ten minutes, still one each 30 seconds", async () => {
    const { query } = connectedDatabase();
    // Every window already holds a row, so each limit is checked by its capped increment.
    query.mockImplementation(async (q: { sql: string }) => [{ affectedRows: /insert ignore/i.test(q.sql) ? 0 : 1, insertId: 0 }, []]);
    await createWorkEmailOtpService({ sendEmail: vi.fn(async () => ({ sent: true, reason: "sent" })), now: () => at }).sendCode("ref@acme.com", { ip: "198.51.100.7" });
    const capOf = (key: string) => calls(query).find(call => /update `workEmailOtpRateLimits`/i.test(call.sql) && call.params[0] === key)?.params.at(-1);
    expect(capOf(limiterKey("email10m", "ref@acme.com"))).toBe(5);
    expect(capOf(limiterKey("email30s", "ref@acme.com"))).toBe(1);
  });

  it("gives back the address's allowance and cooldown when the email is not sent, never the IP or global counts", async () => {
    const { query } = connectedDatabase();
    const result = await createWorkEmailOtpService({ sendEmail: vi.fn(async () => ({ sent: false, reason: "delivery_failed" })), now: () => at }).sendCode("ref@acme.com", { ip: "198.51.100.7" });
    expect(result).toEqual({ sent: false, reason: "delivery_failed" });
    const refunded = calls(query).filter(call => /hitCount` - 1|hitCount - 1/.test(call.sql)).map(call => call.params[0]);
    expect(refunded.sort()).toEqual([limiterKey("email10m", "ref@acme.com"), limiterKey("email30s", "ref@acme.com")].sort());
    expect(refunded).not.toContain(limiterKey("ip10m", "198.51.100.7"));
    expect(refunded).not.toContain(limiterKey("global1h", "all"));
  });

  it("a rate-limited check answers rate_limited with its seconds, looks at no code and counts no failure", async () => {
    const { query } = connectedDatabase();
    query.mockImplementation(async (q: { sql: string }) => q.sql.includes("MAX(expiresAt)") ? [[{ until: null }], []] : [{ affectedRows: 0, insertId: 0 }, []]);
    const result = await createWorkEmailOtpService({ now: () => at }).checkCode("ref@acme.com", "123456", { ip: "198.51.100.7" });
    expect(result.status).toBe("rate_limited");
    expect(result.status === "rate_limited" && result.retryAfterSeconds).toBeGreaterThan(0);
    expect(calls(query).some(call => call.sql.includes("FROM workEmailOtpCodes"))).toBe(false);
    expect(usesKey(query, limiterKey("vfail-pair", "ref@acme.com|198.51.100.7"))).toBe(false);
    // The boolean form keeps its old answer for callers that only need yes or no.
    expect(await createWorkEmailOtpService({ now: () => at }).verifyCode("ref@acme.com", "123456", { ip: "198.51.100.7" })).toBe(false);
  });

  it("an older live code from a slow email still signs in, then every live code for the address is spent", async () => {
    const { query } = liveCodes([{ id: 9, code: "999999" }, { id: 8, code: "123456" }, { id: 7, code: "777777" }]);
    expect(await createWorkEmailOtpService({ now: () => at }).checkCode("ref@acme.com", "123456", { ip: "198.51.100.7" })).toEqual({ status: "ok" });
    const select = calls(query).find(call => call.sql.includes("FROM workEmailOtpCodes") && call.sql.includes("FOR UPDATE"));
    expect(select?.sql).toMatch(/LIMIT 3/);
    const spent = calls(query).filter(call => /update `workEmailOtpCodes` set `consumedAt`/i.test(call.sql));
    expect(spent).toHaveLength(1);
    expect(spent[0].sql).toMatch(/`email` in/i);
    expect(calls(query).some(call => /set `attempts`/i.test(call.sql))).toBe(false);
  });

  it("a wrong code counts one attempt on each live code and answers wrong", async () => {
    const { query } = liveCodes([{ id: 9, code: "999999" }, { id: 8, code: "888888", attempts: 2 }]);
    expect(await createWorkEmailOtpService({ now: () => at }).checkCode("ref@acme.com", "123456", { ip: "198.51.100.7" })).toEqual({ status: "wrong" });
    const counted = calls(query).filter(call => /update `workEmailOtpCodes` set `attempts`/i.test(call.sql));
    expect(counted).toHaveLength(1);
    expect(counted[0].params).toEqual(expect.arrayContaining([9, 8]));
    expect(calls(query).some(call => /set `consumedAt`/i.test(call.sql))).toBe(false);
  });

  it("a code that has used its five attempts no longer signs in, even when it is right", async () => {
    liveCodes([{ id: 8, code: "123456", attempts: 5 }]);
    expect(await createWorkEmailOtpService({ now: () => at }).checkCode("ref@acme.com", "123456", { ip: "198.51.100.7" })).toEqual({ status: "wrong" });
  });

  it("answers locked with the time it ends instead of throwing", async () => {
    const { query } = connectedDatabase();
    const until = new Date(at + 10 * 60_000);
    query.mockImplementation(async (q: { sql: string }) => q.sql.includes("MAX(expiresAt)") ? [[{ until }], []] : [{ affectedRows: 1, insertId: 1 }, []]);
    expect(await createWorkEmailOtpService({ now: () => at }).checkCode("ref@acme.com", "123456", { ip: "198.51.100.7" })).toEqual({ status: "locked", retryAfterSeconds: 600, lockedUntil: until });
  });

  it("logs one line per send with plane, provider time, outcome and request id, and nothing personal", async () => {
    connectedDatabase();
    const lines: unknown[] = [];
    let clock = at;
    const sendEmail = vi.fn(async () => { clock += 1_234; return { sent: true, reason: "sent", requestId: "zm-req-1" }; });
    await createWorkEmailOtpService({ sendEmail, now: () => clock, logSend: line => lines.push(line) }).sendCode("asha@gmail.com", { ip: "198.51.100.7", seeker: true });
    expect(lines).toEqual([{ event: "otp_send", plane: "s", latencyMs: 1_234, outcome: "sent", addressHash: workEmailStorageKeys("asha@gmail.com").write, requestId: "zm-req-1" }]);
    const code = (sendEmail.mock.calls[0] as unknown as [{ code: string }])[0].code;
    expect(JSON.stringify(lines)).not.toContain("asha");
    expect(JSON.stringify(lines)).not.toContain(code);
  });

  it("reports a send slower than five seconds, or one that failed, to Sentry with the same fields", () => {
    const log = vi.fn(), capture = vi.fn();
    reportOtpSend({ event: "otp_send", plane: "r", latencyMs: 900, outcome: "sent", requestId: "a" }, { log, capture });
    expect(log).toHaveBeenCalledOnce(); expect(capture).not.toHaveBeenCalled();
    reportOtpSend({ event: "otp_send", plane: "w", latencyMs: 5_001, outcome: "sent", requestId: "b" }, { log, capture });
    reportOtpSend({ event: "otp_send", plane: "r", latencyMs: 80, outcome: "delivery_failed" }, { log, capture });
    expect(capture).toHaveBeenCalledTimes(2);
    expect(capture.mock.calls[0][1]).toEqual({ event: "otp_send", plane: "w", latencyMs: 5_001, outcome: "sent", requestId: "b" });
    expect(String(log.mock.calls[0][0])).toBe(JSON.stringify({ event: "otp_send", plane: "r", latencyMs: 900, outcome: "sent", requestId: "a" }));
  });

  it("logs an address that never receives mail as suppressed, not as a failure, and does not page Sentry for it", async () => {
    connectedDatabase();
    const lines: Array<{ outcome: string }> = [];
    const result = await createWorkEmailOtpService({ sendEmail: vi.fn(async () => ({ sent: false, reason: "suppressed" })), now: () => at, logSend: line => lines.push(line) }).sendCode("ref@acme.com", { ip: "198.51.100.7" });
    expect(result).toEqual({ sent: false, reason: "delivery_failed" });
    expect(lines.map(line => line.outcome)).toEqual(["suppressed"]);
    const log = vi.fn(), capture = vi.fn();
    reportOtpSend({ event: "otp_send", plane: "s", latencyMs: 3, outcome: "suppressed" }, { log, capture });
    expect(log).toHaveBeenCalledOnce();
    expect(capture).not.toHaveBeenCalled();
  });
});

// QA-sandbox-email-transport (D-516): only the exact admitted sandbox accounts use the derived sink's domain for
// the MX/A check; the code email still carries the canonical recipient and ordinary deliverability is unchanged.
describe("sandbox email transport delivery check (D-516)", () => {
  const ON = { enabled: true, env: { TESTMAIL_NAMESPACE: "skipwaitqa" } };
  const at = 1_900_000_000_000;
  beforeEach(() => {
    vi.mocked(resolveMx).mockImplementation(async domain => domain === "inbox.testmail.app" || domain === "acme.com" ? [{ exchange: `mx.${domain}`, priority: 10 }] : []);
  });

  it("checks the sink domain for the exact sandbox seeker and keeps the canonical recipient and code path", async () => {
    connectedDatabase();
    const sendEmail = vi.fn(async () => ({ sent: true, reason: "sent" }));
    const service = createWorkEmailOtpService({ sendEmail, now: () => at, sandboxTransport: ON });
    await expect(service.sendCode(" Seeker@Reviewer.SkipWait.Me ", { ip: "198.51.100.7", seeker: true, plane: "s" })).resolves.toEqual({ sent: true, reason: "sent" });
    expect(vi.mocked(resolveMx)).toHaveBeenCalledWith("inbox.testmail.app");
    expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ to: "seeker@reviewer.skipwait.me", seeker: true }));
    expect(sendEmail.mock.calls[0]?.[0]?.code).toMatch(/^\d{6}$/);
    expect(JSON.stringify(sendEmail.mock.calls)).not.toContain("inbox.testmail.app");
    expect(JSON.stringify(sendEmail.mock.calls)).not.toContain("qa-");
  });

  it("admits the exact sandbox referrer through its own work-email shape check", async () => {
    connectedDatabase();
    const sendEmail = vi.fn(async () => ({ sent: true, reason: "sent" }));
    const service = createWorkEmailOtpService({ sendEmail, now: () => at, sandboxTransport: ON });
    await expect(service.sendCode("referrer@reviewer.skipwait.me", { ip: "198.51.100.7", plane: "r" })).resolves.toEqual({ sent: true, reason: "sent" });
    expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ to: "referrer@reviewer.skipwait.me" }));
  });

  it("keeps the ordinary reviewer-domain refusal with the switch off, invalid namespace or another address", async () => {
    connectedDatabase();
    const sendEmail = vi.fn(async () => ({ sent: true, reason: "sent" }));
    for (const sandboxTransport of [undefined, { enabled: false, env: { TESTMAIL_NAMESPACE: "skipwaitqa" } }, { enabled: true, env: { TESTMAIL_NAMESPACE: "Bad.Namespace" } }]) {
      const service = createWorkEmailOtpService({ sendEmail, now: () => at, sandboxTransport });
      await expect(service.sendCode("seeker@reviewer.skipwait.me", { seeker: true })).resolves.toEqual({ sent: false, reason: "invalid_domain" });
    }
    const service = createWorkEmailOtpService({ sendEmail, now: () => at, sandboxTransport: ON });
    for (const email of ["seeker+qa@reviewer.skipwait.me", "employer@reviewer.skipwait.me", "seeker@sub.reviewer.skipwait.me"]) {
      await expect(service.sendCode(email, { seeker: true })).resolves.toEqual({ sent: false, reason: "invalid_domain" });
    }
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("keeps an ordinary recipient's own domain check with the transport on", async () => {
    connectedDatabase();
    const sendEmail = vi.fn(async () => ({ sent: true, reason: "sent" }));
    const service = createWorkEmailOtpService({ sendEmail, now: () => at, sandboxTransport: ON });
    await expect(service.sendCode("person@fresh-domain-qa.com", { seeker: true })).resolves.toEqual({ sent: false, reason: "invalid_domain" });
    expect(vi.mocked(resolveMx)).toHaveBeenCalledWith("fresh-domain-qa.com");
    expect(vi.mocked(resolveMx)).not.toHaveBeenCalledWith("inbox.testmail.app");
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("returns the typed failure when the provider fails for an admitted sandbox account", async () => {
    connectedDatabase();
    const sendEmail = vi.fn(async () => ({ sent: false, reason: "delivery_failed" }));
    const service = createWorkEmailOtpService({ sendEmail, now: () => at, sandboxTransport: ON });
    await expect(service.sendCode("seeker@reviewer.skipwait.me", { seeker: true, plane: "s" })).resolves.toEqual({ sent: false, reason: "delivery_failed" });
    expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ to: "seeker@reviewer.skipwait.me" }));
  });
});

// D-494/D-529: the day-25 / renewal confirm email and the persisted bounce signal.
describe("work-email re-check delivery (D-494)", () => {
  const at = 1_900_000_000_000;
  beforeEach(() => { vi.mocked(resolveMx).mockResolvedValue([{ exchange: "mail.acme.com", priority: 10 }]); });

  it("passes the confirm company through to the sender", async () => {
    connectedDatabase();
    const sendEmail = vi.fn(async () => ({ sent: true, reason: "sent" }));
    await createWorkEmailOtpService({ sendEmail, now: () => at }).sendCode("ref@acme.com", { plane: "r", confirmCompany: "Acme" });
    expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ to: "ref@acme.com", confirmCompany: "Acme" }));
  });

  it("reports a hard bounce for a refused recipient or suppression, not for a transient failure or seeker mail", async () => {
    connectedDatabase();
    const bounced: string[] = [];
    const onHardBounce = async (email: string) => { bounced.push(email); };
    await createWorkEmailOtpService({ sendEmail: vi.fn(async () => ({ sent: false, reason: "delivery_failed", providerStatus: 422 })), now: () => at, onHardBounce }).sendCode("ref@acme.com", { ip: "198.51.100.7" });
    await createWorkEmailOtpService({ sendEmail: vi.fn(async () => ({ sent: false, reason: "suppressed" })), now: () => at, onHardBounce }).sendCode("ref@acme.com", { ip: "198.51.100.8" });
    await createWorkEmailOtpService({ sendEmail: vi.fn(async () => ({ sent: false, reason: "delivery_failed", providerStatus: 503 })), now: () => at, onHardBounce }).sendCode("ref@acme.com", { ip: "198.51.100.9" });
    await createWorkEmailOtpService({ sendEmail: vi.fn(async () => ({ sent: false, reason: "delivery_failed", providerStatus: 422 })), now: () => at, onHardBounce }).sendCode("asha@gmail.com", { seeker: true, ip: "198.51.100.10" });
    expect(bounced).toEqual(["ref@acme.com", "ref@acme.com"]);
  });
});
