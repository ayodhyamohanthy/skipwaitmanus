import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  ALERTS_DIGEST_ENABLED, FREE_SAVED_JOB_ALERT_LIMIT, MAX_DIGEST_JOB_ITEMS,
  MAX_DIGESTS_PER_PERSON_UTC_DAY, UNSUBSCRIBE_TOKEN_DOMAIN,
  digestUtcDay, savedJobAlertInputSchema, savedJobAlertSchema,
  signSeekerAlertUnsubscribeToken, unsubscribeTokenPayloadSchema,
  verifySeekerAlertUnsubscribeToken, seekerAlertUnsubscribeHeaders,
} from "./seekerJobAlerts";

const secret = "fixture-only-alert-secret";
const now = Date.parse("2026-12-06T12:00:00.000Z");
const input = {
  query: "Backend Engineer", location: "Bengaluru", workMode: "hybrid",
  companySlug: "kestrel", idempotencyKey: "550e8400-e29b-41d4-a716-446655440000",
};
const alert = {
  id: 1, query: input.query, location: input.location, workMode: input.workMode,
  companySlug: input.companySlug, paused: false, lastMatchedJobId: 0,
  lastSentAt: null, createdAt: "2026-12-05T00:00:00.000Z",
};
const payload = { canonicalPersonId: 12, scope: "all", issuedAt: "2026-12-06T11:00:00.000Z" };

function signedJson(value: object, domain = UNSUBSCRIBE_TOKEN_DOMAIN): string {
  const body = Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${body}.${createHmac("sha256", secret).update(`${domain}:${body}`).digest("hex")}`;
}

describe("saved job alert contracts", () => {
  it("ships the digest switch on (ALERTS-referrer-joins; false is the rollback) and preserves the free search and daily digest caps", () => {
    expect(ALERTS_DIGEST_ENABLED).toBe(true);
    expect(FREE_SAVED_JOB_ALERT_LIMIT).toBe(3);
    expect(MAX_DIGEST_JOB_ITEMS).toBe(10);
    expect(MAX_DIGESTS_PER_PERSON_UTC_DAY).toBe(1);
  });

  it("trims human input, preserves Unicode and accepts explicit absent filters", () => {
    expect(savedJobAlertInputSchema.parse({ ...input, query: "  Développeur 软件  ", location: "  Zürich  " }))
      .toMatchObject({ query: "Développeur 软件", location: "Zürich" });
    expect(savedJobAlertInputSchema.parse({ ...input, location: null, workMode: null, companySlug: null }))
      .toMatchObject({ location: null, workMode: null, companySlug: null });
    expect(savedJobAlertInputSchema.safeParse({ ...input, query: "ab", location: "x" }).success).toBe(true);
    expect(savedJobAlertInputSchema.safeParse({ ...input, query: "a".repeat(120), location: "x".repeat(120) }).success).toBe(true);
  });

  it.each([
    { query: " " }, { query: "x" }, { query: "x".repeat(121) }, { query: 42 },
    { location: " " }, { location: "x".repeat(121) }, { location: false },
    { workMode: "anywhere" }, { companySlug: "Kestrel" }, { companySlug: "../other" },
    { companySlug: "x".repeat(49) }, { idempotencyKey: "not-a-uuid" },
    { canonicalPersonId: 999 }, { paused: false },
  ])("rejects invalid input or extra ownership/state fields: %j", patch => {
    expect(savedJobAlertInputSchema.safeParse({ ...input, ...patch }).success).toBe(false);
  });

  it.each(["query", "location", "workMode", "companySlug", "idempotencyKey"])("requires %s", key => {
    expect(savedJobAlertInputSchema.safeParse(Object.fromEntries(Object.entries(input).filter(([name]) => name !== key))).success).toBe(false);
  });

  it("round trips strict stored projections with nullable timestamps", () => {
    expect(savedJobAlertSchema.parse(JSON.parse(JSON.stringify(alert)))).toEqual(alert);
    expect(savedJobAlertSchema.safeParse({ ...alert, paused: true, lastMatchedJobId: 99, lastSentAt: payload.issuedAt }).success).toBe(true);
  });

  it.each([
    { id: 0 }, { id: 1.5 }, { lastMatchedJobId: -1 }, { lastMatchedJobId: Number.MAX_SAFE_INTEGER + 1 },
    { paused: "false" }, { createdAt: "2026-02-30T00:00:00.000Z" }, { lastSentAt: "yesterday" },
    { canonicalPersonId: 12 }, { idempotencyKey: input.idempotencyKey },
  ])("rejects malformed stored projections: %j", patch => {
    expect(savedJobAlertSchema.safeParse({ ...alert, ...patch }).success).toBe(false);
  });

  it("keys UTC days consistently at a calendar boundary, rejecting invalid clocks", () => {
    expect(digestUtcDay(Date.parse("2026-12-06T23:59:59.999Z"))).toBe("2026-12-06");
    expect(digestUtcDay(Date.parse("2026-12-07T00:00:00.000Z"))).toBe("2026-12-07");
    expect(digestUtcDay(Date.parse("2026-12-07T05:30:00+05:30"))).toBe("2026-12-07");
    expect(() => digestUtcDay(Number.NaN)).toThrow();
  });
});


describe("seeker alert unsubscribe tokens", () => {
  it.each(["all", { alertKind: "company", id: 1 }, { alertKind: "job", id: 2 }])("signs and verifies exactly the requested scope %j", async scope => {
    const value = unsubscribeTokenPayloadSchema.parse({ ...payload, scope });
    const token = await signSeekerAlertUnsubscribeToken(secret, value);
    expect(token).toBe(signedJson(value));
    expect(await verifySeekerAlertUnsubscribeToken(secret, token, now)).toEqual(value);
    expect(await verifySeekerAlertUnsubscribeToken(secret, token, now)).toEqual(value);
  });

  it("does not expire an old unsubscribe link", async () => {
    const value = unsubscribeTokenPayloadSchema.parse({ ...payload, issuedAt: "2020-01-01T00:00:00.000Z" });
    expect(await verifySeekerAlertUnsubscribeToken(secret, await signSeekerAlertUnsubscribeToken(secret, value), now)).toEqual(value);
  });

  it.each([
    { canonicalPersonId: 0 }, { canonicalPersonId: "12" }, { canonicalPersonId: 1.5 },
    { scope: "billing" }, { scope: { alertKind: "job", id: 0 } },
    { scope: { alertKind: "company", id: 1, extra: true } },
    { issuedAt: "bad-date" }, { issuedAt: "2026-02-30T00:00:00.000Z" }, { extra: true },
  ])("refuses malformed payloads even with a valid HMAC: %j", async patch => {
    const value = { ...payload, ...patch };
    expect(unsubscribeTokenPayloadSchema.safeParse(value).success).toBe(false);
    expect(await verifySeekerAlertUnsubscribeToken(secret, signedJson(value), now)).toBeNull();
  });

  it("refuses forgery, wrong secret/domain, future issuance and invalid clocks", async () => {
    const token = signedJson(payload);
    const [body, signature] = token.split(".");
    const changed = Buffer.from(JSON.stringify({ ...payload, canonicalPersonId: 13 })).toString("base64url");
    for (const invalid of [`${changed}.${signature}`, `${body}.${"0".repeat(64)}`, signedJson(payload, "jobs-tick"), signedJson({ ...payload, issuedAt: "2026-12-07T00:00:00.000Z" })]) {
      expect(await verifySeekerAlertUnsubscribeToken(secret, invalid, now)).toBeNull();
    }
    expect(await verifySeekerAlertUnsubscribeToken("different-secret", token, now)).toBeNull();
    expect(await verifySeekerAlertUnsubscribeToken(secret, token, Number.NaN)).toBeNull();
    expect(await verifySeekerAlertUnsubscribeToken("", token, now)).toBeNull();
  });

  it.each(["", "x", "a.b.c", "a.00", "a=." + "0".repeat(64), "x".repeat(1025), "%%% ." + "0".repeat(64)])("rejects malformed and oversized tokens %j", async token => {
    expect(await verifySeekerAlertUnsubscribeToken(secret, token, now)).toBeNull();
  });

  it("fails closed for non-JSON or invalid UTF-8 with a valid signature", async () => {
    for (const body of [Buffer.from("not-json").toString("base64url"), Buffer.from([255]).toString("base64url")]) {
      const signature = createHmac("sha256", secret).update(`${UNSUBSCRIBE_TOKEN_DOMAIN}:${body}`).digest("hex");
      expect(await verifySeekerAlertUnsubscribeToken(secret, `${body}.${signature}`, now)).toBeNull();
    }
  });

  it("refuses signing with a blank secret and builds fixed-origin RFC 8058 headers", async () => {
    const value = unsubscribeTokenPayloadSchema.parse(payload);
    await expect(signSeekerAlertUnsubscribeToken(" ", value)).rejects.toThrow();
    const token = await signSeekerAlertUnsubscribeToken(secret, value);
    expect(seekerAlertUnsubscribeHeaders(token)).toEqual({
      "List-Unsubscribe": `<https://skipwait.me/api/seeker-alerts/unsubscribe?token=${token}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    });
    expect(() => seekerAlertUnsubscribeHeaders("\r\nInjected: true")).toThrow();
  });
});
