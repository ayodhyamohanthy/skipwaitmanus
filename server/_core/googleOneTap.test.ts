import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWTVerifyGetKey } from "jose";
import { beforeAll, describe, expect, it } from "vitest";
import { createGoogleOneTapVerifier, GoogleOneTapError, type VerifiedGoogleOneTap } from "./googleOneTap";

const clientId = "1234567890-one-tap.apps.googleusercontent.com";
const now = new Date("2026-12-11T12:00:00.000Z");
const seconds = now.getTime() / 1000;
const nonce = "browser-ceremony-nonce_123";
const claims = {
  iss: "https://accounts.google.com", aud: clientId, sub: "google-opaque-subject_123",
  iat: seconds - 30, exp: seconds + 300, email: "Seeker.Name+tag@GMAIL.COM", email_verified: true, nonce,
};
let keys: Awaited<ReturnType<typeof generateKeyPair>>;
let foreignKeys: Awaited<ReturnType<typeof generateKeyPair>>;
let getKey: JWTVerifyGetKey;

beforeAll(async () => {
  [keys, foreignKeys] = await Promise.all([generateKeyPair("RS256"), generateKeyPair("RS256")]);
  getKey = createLocalJWKSet({ keys: [{ ...await exportJWK(keys.publicKey), kid: "google-key", alg: "RS256" }] });
});

// Deliberately permits malformed external claim shapes so every refusal uses real signed JWT bytes.
const signed = (overrides: object = {}, key = keys.privateKey, kid = "google-key") => new SignJWT({ ...claims, ...overrides })
  .setProtectedHeader({ alg: "RS256", kid }).sign(key);
const verifier = () => createGoogleOneTapVerifier({ clientId, getKey, clock: () => now });
const refusal = { name: "GoogleOneTapError", code: "proof_invalid", message: "Google One Tap proof refused" };

async function refused(credential: string, expectedNonce = nonce) {
  await expect(verifier().verify({ credential, nonce: expectedNonce })).rejects.toMatchObject(refusal);
}

describe("Google One Tap cryptographic proof", () => {
  it.each(["accounts.google.com", "https://accounts.google.com"])("accepts the Google issuer %s and returns only safe facts", async iss => {
    const credential = await signed({ iss, name: "Not projected", picture: "https://example.com/avatar", locale: "en" });
    const result: VerifiedGoogleOneTap = await verifier().verify({ credential, nonce });
    expect(result).toEqual({ subject: claims.sub, email: "seeker.name+tag@gmail.com", emailAuthoritative: true });
    expect(Object.keys(result).sort()).toEqual(["email", "emailAuthoritative", "subject"]);
  });

  it("preserves a known subject when its email changes and keeps a new subject distinct at the same email", async () => {
    const verify = verifier().verify;
    const known = await verify({ credential: await signed(), nonce });
    const changed = await verify({ credential: await signed({ email: "changed@gmail.com" }), nonce });
    const newcomer = await verify({ credential: await signed({ sub: "new-google-subject" }), nonce });
    expect(changed.subject).toBe(known.subject);
    expect(changed.email).not.toBe(known.email);
    expect(newcomer.email).toBe(known.email);
    expect(newcomer.subject).not.toBe(known.subject);
  });

  it("preserves opaque, case-sensitive subjects through the 255-character boundary", async () => {
    const sub = "Opaque:/Subject_".padEnd(255, "X");
    expect(sub).toHaveLength(255);
    expect((await verifier().verify({ credential: await signed({ sub }), nonce })).subject).toBe(sub);
  });

  it.each([
    ["a different signature with the trusted kid", () => signed({}, foreignKeys.privateKey)],
    ["an unknown key id", () => signed({}, keys.privateKey, "unknown-key")],
    ["a malformed credential", async () => "not.a.jwt"],
    ["an empty credential", async () => ""],
    ["an oversized credential", async () => "x".repeat(16_385)],
  ])("refuses %s", async (_reason, credential) => refused(await credential()));

  it("rejects HS256 even when its own signature is valid", async () => {
    const credential = await new SignJWT(claims).setProtectedHeader({ alg: "HS256" })
      .sign(new TextEncoder().encode("local-hmac-key-at-least-thirty-two-bytes"));
    await refused(credential);
  });

  it("rejects an unsigned alg=none token", async () => {
    const credential = `${Buffer.from(JSON.stringify({ alg: "none" })).toString("base64url")}.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.`;
    await refused(credential);
  });

  it.each([
    ["another audience", { aud: "another-client.apps.googleusercontent.com" }],
    ["an audience list containing this client", { aud: [clientId, "another-client"] }],
    ["a singleton audience list", { aud: [clientId] }],
    ["a foreign issuer", { iss: "https://attacker.example" }],
    ["an issuer with a suffix", { iss: "https://accounts.google.com.attacker.example" }],
    ["an expired token", { exp: seconds - 1 }],
    ["expiry at the current second", { exp: seconds }],
    ["future issuance", { iat: seconds + 1 }],
    ["expiry before issuance", { iat: seconds - 30, exp: seconds - 31 }],
    ["a future not-before", { nbf: seconds + 1 }],
    ["a negative issuance time", { iat: -1 }],
    ["a fractional issuance time", { iat: seconds - 0.5 }],
    ["a fractional expiry", { exp: seconds + 300.5 }],
    ["a string issuance time", { iat: "yesterday" }],
    ["a string expiry", { exp: "tomorrow" }],
    ["an unsafe expiry", { exp: Number.MAX_SAFE_INTEGER + 1 }],
    ["an empty subject", { sub: "" }],
    ["a blank subject", { sub: "   " }],
    ["an oversized subject", { sub: "s".repeat(256) }],
    ["a numeric subject", { sub: 123 }],
    ["an unverified email", { email_verified: false }],
    ["string email verification", { email_verified: "true" }],
    ["numeric email verification", { email_verified: 1 }],
    ["an empty email", { email: "" }],
    ["an invalid email", { email: "not-an-email" }],
    ["an email with surrounding whitespace", { email: " seeker@gmail.com " }],
    ["an email header injection", { email: "seeker@gmail.com\nBcc:other@example.com" }],
    ["a non-string email", { email: 123 }],
    ["a null email", { email: null }],
    ["an empty nonce", { nonce: "" }],
    ["a blank nonce", { nonce: "   " }],
    ["a numeric nonce", { nonce: 123 }],
    ["a mismatched nonce", { nonce: "another-ceremony" }],
    ["an empty hosted domain", { hd: "" }],
    ["a non-string hosted domain", { hd: 123 }],
  ])("refuses signed claims with %s", async (_reason, overrides) => refused(await signed(overrides)));

  it.each(["iss", "aud", "exp", "iat", "sub", "email", "email_verified", "nonce"])("requires the signed %s claim", async claim => {
    await refused(await signed({ [claim]: undefined }));
  });

  it.each(["", "   ", "another-ceremony", `${nonce} `, "n".repeat(1025)])("refuses an invalid or mismatched expected nonce %j", async expectedNonce => {
    await refused(await signed(), expectedNonce);
  });

  it("reads the injected clock on every verification", async () => {
    let current = now;
    const verify = createGoogleOneTapVerifier({ clientId, getKey, clock: () => current }).verify;
    const credential = await signed();
    await expect(verify({ credential, nonce })).resolves.toMatchObject({ subject: claims.sub });
    current = new Date((claims.exp + 1) * 1000);
    await expect(verify({ credential, nonce })).rejects.toMatchObject(refusal);
  });

  it("closes resolver failures without leaking provider errors, credentials or email", async () => {
    const credential = await signed();
    const failed = createGoogleOneTapVerifier({
      clientId, clock: () => now,
      getKey: async () => { throw new Error(`provider-detail ${credential} ${claims.email}`); },
    });
    const error = await failed.verify({ credential, nonce }).catch(error => error);
    expect(error).toBeInstanceOf(GoogleOneTapError);
    expect(error).toMatchObject(refusal);
    expect(error.cause).toBeUndefined();
    expect(`${error.stack} ${JSON.stringify(error)}`).not.toContain(credential);
    expect(`${error.stack} ${JSON.stringify(error)}`).not.toContain(claims.email);
    expect(`${error.stack} ${JSON.stringify(error)}`).not.toContain("provider-detail");
  });
});

describe("Google mailbox authority is separate from subject proof", () => {
  it.each([
    ["seeker@gmail.com", undefined, true],
    ["Seeker@GMAIL.COM", undefined, true],
    ["employee@example.com", "example.com", true],
    ["Employee@EXAMPLE.COM", "EXAMPLE.COM", true],
    ["employee@example.com", undefined, false],
    ["employee@example.com", "other.example", false],
    ["employee@sub.example.com", "example.com", false],
    ["employee@example.com", "sub.example.com", false],
    ["seeker@notgmail.com", undefined, false],
    ["seeker@gmail.com.attacker.example", undefined, false],
  ])("projects %s with hosted domain %j as authoritative=%s", async (email, hd, emailAuthoritative) => {
    expect(await verifier().verify({ credential: await signed({ email, hd }), nonce })).toEqual({
      subject: claims.sub, email: email.toLowerCase(), emailAuthoritative,
    });
  });

  it("never promotes email_verified=false even for a matching Workspace domain", async () => {
    await refused(await signed({ email: "employee@example.com", hd: "example.com", email_verified: false }));
  });
});

describe("Google client configuration", () => {
  it.each(["", "   ", ` ${clientId}`, `${clientId}\n`, "client id", "c".repeat(256)])("refuses invalid client ID %j", invalidClientId => {
    expect(() => createGoogleOneTapVerifier({ clientId: invalidClientId, getKey })).toThrow(GoogleOneTapError);
    try { createGoogleOneTapVerifier({ clientId: invalidClientId, getKey }); }
    catch (error) { expect(error).toMatchObject({ code: "not_configured" }); }
  });
});
