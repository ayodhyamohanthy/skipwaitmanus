import { decodeJwt, jwtVerify, SignJWT } from "jose";
import { describe, expect, it, vi } from "vitest";
import {
  createGoogleOneTapCeremony, GoogleOneTapCeremonyError, type GoogleOneTapCeremonyOptions,
} from "./googleOneTapCeremony";
import { durableLimiterKey, type DurableLimitStore } from "./durableRateLimit";
import { createMemoryDurableLimitStore } from "./memoryDurableLimitStore";

const secret = "test-ceremony-secret-".repeat(4);
const key = new TextEncoder().encode(secret);
const T0 = Date.parse("2026-12-11T12:04:59.789Z");
const seconds = Math.floor(T0 / 1000);
const proof = { subject: "google-subject", email: "seeker@gmail.com", emailAuthoritative: true };
const refusal = (code: GoogleOneTapCeremonyError["code"]) => ({
  name: "GoogleOneTapCeremonyError", code, message: "Google One Tap ceremony refused",
});

function fixture(overrides: Partial<GoogleOneTapCeremonyOptions> = {}) {
  let now = T0;
  let nextNonce = 0;
  const store = createMemoryDurableLimitStore();
  const transaction = vi.spyOn(store, "transaction");
  const verify = vi.fn(async (_input: { readonly credential: string; readonly nonce: string }) => proof);
  const ceremony = createGoogleOneTapCeremony({
    secret, verifier: { verify }, store, clock: () => new Date(now),
    nonceBytes: () => Buffer.alloc(32, ++nextNonce), ...overrides,
  });
  return { ceremony, verify, store, transaction, setNow: (value: number) => { now = value; } };
}

// Malformed claims are deliberately signed with the real HMAC key, not mocked JOSE replies.
const signed = (token: string, overrides: object = {}, signingKey = key, alg = "HS256", typ = "JWT") =>
  new SignJWT({ ...decodeJwt(token), ...overrides }).setProtectedHeader({ alg, typ }).sign(signingKey);

async function rejectsBeforeProof(token: string, f: ReturnType<typeof fixture>) {
  await expect(f.ceremony.consume({ ceremonyToken: token, credential: "google-credential" }))
    .rejects.toMatchObject(refusal("ceremony_invalid"));
  expect(f.verify).not.toHaveBeenCalled();
  expect(f.transaction).not.toHaveBeenCalled();
}

describe("Google One Tap ceremony issuance", () => {
  it("signs only the server nonce and a bounded whole-second lifetime under a separate domain", async () => {
    const f = fixture();
    const issued = await f.ceremony.issue();
    const { payload, protectedHeader } = await jwtVerify(issued.ceremonyToken, key, {
      algorithms: ["HS256"], currentDate: new Date(T0),
      issuer: "skipwait-google-one-tap-ceremony", audience: "skipwait-google-one-tap-browser",
    });
    expect(protectedHeader).toEqual({ alg: "HS256", typ: "JWT" });
    expect(payload).toEqual({
      iss: "skipwait-google-one-tap-ceremony", aud: "skipwait-google-one-tap-browser",
      purpose: "google-one-tap", nonce: issued.nonce, iat: seconds, exp: seconds + 300,
    });
    expect(Buffer.from(issued.nonce, "base64url")).toEqual(Buffer.alloc(32, 1));
    expect(issued.expiresAt).toEqual(new Date((seconds + 300) * 1000));
    expect(f.verify).not.toHaveBeenCalled();
    expect(f.transaction).not.toHaveBeenCalled();
  });

  it("generates distinct cryptographic 32-byte base64url nonces by default", async () => {
    const f = fixture({ nonceBytes: undefined });
    const issued = await Promise.all([f.ceremony.issue(), f.ceremony.issue()]);
    expect(new Set(issued.map(value => value.nonce)).size).toBe(2);
    for (const value of issued) {
      expect(value.nonce).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(Buffer.from(value.nonce, "base64url")).toHaveLength(32);
    }
  });

  it.each(["", "s".repeat(31), "é".repeat(15)])("refuses a secret below 32 encoded bytes", invalid => {
    expect(() => fixture({ secret: invalid })).toThrow(GoogleOneTapCeremonyError);
    try { fixture({ secret: invalid }); }
    catch (error) { expect(error).toMatchObject(refusal("not_configured")); }
  });

  it("measures the minimum secret in UTF-8 bytes", async () => {
    await expect(fixture({ secret: "é".repeat(16) }).ceremony.issue()).resolves.toHaveProperty("ceremonyToken");
  });

  it.each([0, 31, 33])("fails closed for a broken %i-byte nonce generator", async length => {
    await expect(fixture({ nonceBytes: () => Buffer.alloc(length) }).ceremony.issue())
      .rejects.toMatchObject(refusal("unavailable"));
  });

  it.each([NaN, -1])("fails closed for an invalid issuance clock %s", async at => {
    const f = fixture();
    f.setNow(at);
    await expect(f.ceremony.issue()).rejects.toMatchObject(refusal("unavailable"));
  });
});

describe("signed ceremony refusal before proof or durable writes", () => {
  it("rejects a tampered payload and a valid signature made with another key", async () => {
    const f = fixture();
    const issued = await f.ceremony.issue();
    const [header, , signature] = issued.ceremonyToken.split(".");
    const payload = Buffer.from(JSON.stringify({ ...decodeJwt(issued.ceremonyToken), purpose: "other" })).toString("base64url");
    await rejectsBeforeProof(`${header}.${payload}.${signature}`, f);
    await rejectsBeforeProof(await signed(issued.ceremonyToken, {}, new TextEncoder().encode("foreign-secret-".repeat(6))), f);
  });

  it.each([
    ["another issuer", { iss: "skipwait-workos-return" }],
    ["another audience", { aud: "skipwait-workos-return" }],
    ["multiple audiences", { aud: ["skipwait-google-one-tap-browser", "other"] }],
    ["a singleton audience array", { aud: ["skipwait-google-one-tap-browser"] }],
    ["another purpose", { purpose: "session" }],
    ["unexpected claims", { returnTo: "/admin" }],
    ["future issuance", { iat: seconds + 1 }],
    ["negative issuance", { iat: -1 }],
    ["fractional issuance", { iat: seconds - 0.5 }],
    ["string issuance", { iat: "today" }],
    ["unsafe issuance", { iat: Number.MAX_SAFE_INTEGER + 1 }],
    ["expired", { exp: seconds - 1 }],
    ["expiry at the current second", { exp: seconds }],
    ["expiry before issuance", { iat: seconds - 2, exp: seconds - 3 }],
    ["a lifetime over five minutes", { exp: seconds + 301 }],
    ["fractional expiry", { exp: seconds + 299.5 }],
    ["string expiry", { exp: "tomorrow" }],
    ["unsafe expiry", { exp: Number.MAX_SAFE_INTEGER + 1 }],
    ["an empty nonce", { nonce: "" }],
    ["a short nonce", { nonce: "A".repeat(42) }],
    ["a long nonce", { nonce: "A".repeat(44) }],
    ["a non-base64url nonce", { nonce: "+".repeat(43) }],
    ["noncanonical nonce bytes", { nonce: `${"A".repeat(42)}B` }],
    ["a numeric nonce", { nonce: 123 }],
  ])("rejects real signed claims with %s", async (_reason, overrides) => {
    const f = fixture();
    await rejectsBeforeProof(await signed((await f.ceremony.issue()).ceremonyToken, overrides), f);
  });

  it.each(["iss", "aud", "purpose", "nonce", "iat", "exp"])("requires the signed %s claim", async claim => {
    const f = fixture();
    await rejectsBeforeProof(await signed((await f.ceremony.issue()).ceremonyToken, { [claim]: undefined }), f);
  });

  it.each([["HS384", "JWT"], ["HS256", "session"]])("refuses algorithm/type %s/%s", async (alg, typ) => {
    const f = fixture();
    await rejectsBeforeProof(await signed((await f.ceremony.issue()).ceremonyToken, {}, key, alg, typ), f);
  });

  it.each(["", "not.a.jwt", "x".repeat(4097)])("refuses a malformed or oversized browser token", async token => {
    await rejectsBeforeProof(token, fixture());
  });

  it.each(["", "x".repeat(16_385)])("refuses an invalid credential before verification", async credential => {
    const f = fixture();
    const { ceremonyToken } = await f.ceremony.issue();
    await expect(f.ceremony.consume({ ceremonyToken, credential })).rejects.toMatchObject(refusal("ceremony_invalid"));
    expect(f.verify).not.toHaveBeenCalled();
    expect(f.transaction).not.toHaveBeenCalled();
  });

  it("rejects an input body nonce instead of trusting or forwarding it", async () => {
    const f = fixture();
    const issued = await f.ceremony.issue();
    const input = { ceremonyToken: issued.ceremonyToken, credential: "google-credential", nonce: "client-chosen" };
    await expect(f.ceremony.consume(input)).rejects.toMatchObject(refusal("ceremony_invalid"));
    expect(f.verify).not.toHaveBeenCalled();
    expect(f.transaction).not.toHaveBeenCalled();
  });
});

describe("verified proof and durable one-time consumption", () => {
  it("forwards only the signed nonce and returns the verified proof after a fixed anchored claim", async () => {
    const f = fixture();
    const issued = await f.ceremony.issue();
    await expect(f.ceremony.consume({ ceremonyToken: issued.ceremonyToken, credential: "google-credential" })).resolves.toEqual(proof);
    expect(f.verify).toHaveBeenCalledExactlyOnceWith({ credential: "google-credential", nonce: issued.nonce });
    expect([...f.store.rows]).toEqual([[
      `${durableLimiterKey("google-one-tap-ceremony", issued.nonce)}|${seconds * 1000}`,
      { hitCount: 1, expiresAt: issued.expiresAt.getTime() },
    ]]);
  });

  it("grants exactly one of three concurrent consumes and gives both losers a typed replay refusal", async () => {
    const f = fixture();
    const input = { ceremonyToken: (await f.ceremony.issue()).ceremonyToken, credential: "google-credential" };
    const results = await Promise.allSettled([1, 2, 3].map(() => f.ceremony.consume(input)));
    expect(results.filter(result => result.status === "fulfilled")).toEqual([{ status: "fulfilled", value: proof }]);
    expect(results.filter(result => result.status === "rejected")).toHaveLength(2);
    for (const result of results) if (result.status === "rejected") expect(result.reason).toMatchObject(refusal("replayed"));
    expect(f.store.rows.size).toBe(1);
  });

  it("refuses replay across clock windows and factory instances, while a new ceremony still works", async () => {
    const f = fixture();
    const input = { ceremonyToken: (await f.ceremony.issue()).ceremonyToken, credential: "google-credential" };
    await f.ceremony.consume(input);
    f.setNow(T0 + 2_000); // Cross both the minute and the five-minute clock grid.
    await expect(f.ceremony.consume(input)).rejects.toMatchObject(refusal("replayed"));
    const restarted = fixture({ store: f.store, clock: () => new Date(T0 + 60_000) });
    await expect(restarted.ceremony.consume(input)).rejects.toMatchObject(refusal("replayed"));
    const next = await f.ceremony.issue();
    await expect(f.ceremony.consume({ ceremonyToken: next.ceremonyToken, credential: "next-credential" })).resolves.toEqual(proof);
    expect(f.store.rows.size).toBe(2);
  });

  it("a failed Google proof never claims the nonce, so a valid retry can succeed", async () => {
    const f = fixture();
    const input = { ceremonyToken: (await f.ceremony.issue()).ceremonyToken, credential: "google-credential" };
    f.verify.mockRejectedValueOnce(new Error(`provider-secret ${input.credential} ${proof.email}`));
    await expect(f.ceremony.consume(input)).rejects.toMatchObject(refusal("proof_invalid"));
    expect(f.transaction).not.toHaveBeenCalled();
    expect(f.store.rows.size).toBe(0);
    await expect(f.ceremony.consume(input)).resolves.toEqual(proof);
  });

  it("refuses signed expiry before proof/storage even after expired claim rows have been cleaned up", async () => {
    const f = fixture();
    const issued = await f.ceremony.issue();
    const input = { ceremonyToken: issued.ceremonyToken, credential: "google-credential" };
    await f.ceremony.consume(input);
    f.setNow(issued.expiresAt.getTime() + 1);
    await f.store.transaction(tx => tx.pruneExpired(new Date(issued.expiresAt.getTime() + 1)));
    expect(f.store.rows.size).toBe(0);
    f.verify.mockClear();
    f.transaction.mockClear();
    await rejectsBeforeProof(issued.ceremonyToken, f);
  });

  it("rechecks expiry after a slow proof verifier, before the durable claim", async () => {
    const f = fixture();
    const issued = await f.ceremony.issue();
    f.verify.mockImplementationOnce(async () => { f.setNow(issued.expiresAt.getTime()); return proof; });
    await expect(f.ceremony.consume({ ceremonyToken: issued.ceremonyToken, credential: "google-credential" }))
      .rejects.toMatchObject(refusal("ceremony_invalid"));
    expect(f.transaction).not.toHaveBeenCalled();
  });

  it("fails closed for an invalid verification clock", async () => {
    const f = fixture();
    const issued = await f.ceremony.issue();
    f.setNow(NaN);
    await rejectsBeforeProof(issued.ceremonyToken, f);
  });

  it("maps a missing database to unavailable, never a successful proof", async () => {
    const f = fixture({ store: null });
    const issued = await f.ceremony.issue();
    await expect(f.ceremony.consume({ ceremonyToken: issued.ceremonyToken, credential: "google-credential" }))
      .rejects.toMatchObject(refusal("unavailable"));
    expect(f.verify).toHaveBeenCalledOnce();
  });

  it.each(["provider", "database"])("sanitizes a thrown %s error without credentials, claims or causes", async source => {
    const store: DurableLimitStore = { transaction: async () => { throw new Error(`db-detail ${proof.email}`); } };
    const f = fixture(source === "database" ? { store } : {});
    const issued = await f.ceremony.issue();
    const credential = "sensitive-google-credential";
    if (source === "provider") f.verify.mockRejectedValueOnce(new Error(`provider-detail ${credential} ${issued.ceremonyToken} ${proof.email}`));
    const error = await f.ceremony.consume({ ceremonyToken: issued.ceremonyToken, credential }).catch(error => error);
    expect(error).toBeInstanceOf(GoogleOneTapCeremonyError);
    expect(error).toMatchObject(refusal(source === "database" ? "unavailable" : "proof_invalid"));
    expect(error.cause).toBeUndefined();
    for (const privateValue of ["db-detail", "provider-detail", proof.email, proof.subject, credential, issued.ceremonyToken, issued.nonce]) {
      expect(`${error.stack} ${JSON.stringify(error)}`).not.toContain(privateValue);
    }
  });
});
