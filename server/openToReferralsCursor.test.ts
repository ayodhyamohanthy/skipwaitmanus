import { createHash, createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { openReferralCardsSchema } from "../shared/openToReferrals";
import { createOpenReferralCursorCodec } from "./openToReferralsCursor";

const secret = "deterministic-cursor-test-root";
const now = new Date("2026-12-06T12:00:00.000Z");
const lifetime = 15 * 60_000;
const scope = { referrerPersonId: 1_900_001_117, companyId: 1_900_001_313, policyVersion: "open-referrals-v1" };
const consentId = 1_234_567_891;
const roleTitle = "Senior TypeScript Engineer";
const snapshot = createHash("sha256").update(JSON.stringify([
  [consentId, { jobFunction: "engineering", levelBand: "senior", targetRole: roleTitle }],
])).digest("hex");
const position = { offset: 50, snapshot };
const codec = createOpenReferralCursorCodec(secret);
const derive = (purpose: string) => createHmac("sha256", secret).update(purpose).digest();
const envelope = () => ({
  version: 1,
  scope: createHmac("sha256", derive("open-referrals/v1/cursor/scope"))
    .update(JSON.stringify([scope.referrerPersonId, scope.companyId, scope.policyVersion])).digest("hex"),
  ...position, issuedAt: now.getTime(), expiresAt: now.getTime() + lifetime,
});
const signBody = (body: string, key = derive("open-referrals/v1/cursor/signature")) =>
  `${body}.${createHmac("sha256", key).update(body).digest("base64url")}`;
const signedJson = (json: string) => signBody(Buffer.from(json, "utf8").toString("base64url"));
const signed = (payload: object) => signedJson(JSON.stringify(payload));
const segments = () => {
  const [body = "", signature = ""] = codec.encode(scope, position, now).split(".");
  return { body, signature };
};
const noncanonical = (segment: string) => {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  return segment.slice(0, -1) + alphabet.charAt(alphabet.indexOf(segment.slice(-1)) + 1);
};

describe("open referral cursor codec", () => {
  it.each([0, 50, Number.MAX_SAFE_INTEGER])("round-trips safe ordinal %s deterministically", offset => {
    const value = { ...position, offset };
    const token = codec.encode(scope, value, now);
    expect(token).toBe(createOpenReferralCursorCodec(secret).encode(scope, value, now));
    expect(codec.decode(token, scope, now)).toEqual(value);
    expect(openReferralCardsSchema.safeParse({ cards: [], nextCursor: token }).success).toBe(true);
  });

  it("accepts until the last millisecond and refuses at exact expiry", () => {
    const token = codec.encode(scope, position, now);
    expect(codec.decode(token, scope, new Date(now.getTime() + lifetime - 1))).toEqual(position);
    expect(codec.decode(token, scope, new Date(now.getTime() + lifetime))).toBeNull();
    expect(codec.decode(token, scope, new Date(now.getTime() + lifetime + 1))).toBeNull();
    expect(codec.decode(token, scope, new Date(now.getTime() - 1))).toBeNull();
  });

  it.each([
    { ...scope, referrerPersonId: scope.referrerPersonId + 1 },
    { ...scope, companyId: scope.companyId + 1 },
    { ...scope, policyVersion: "open-referrals-v2" },
  ])("binds the viewer, company and policy independently: %j", otherScope => {
    expect(codec.decode(codec.encode(scope, position, now), otherScope, now)).toBeNull();
  });

  it("exposes only the scope MAC, ordinal, snapshot and expiry envelope", () => {
    const { body, signature } = segments();
    const json = Buffer.from(body, "base64url").toString("utf8");
    expect(json).toBe(JSON.stringify(envelope()));
    expect(envelope().scope).toMatch(/^[a-f0-9]{64}$/);
    expect(Buffer.from(signature, "base64url")).toHaveLength(32);
    for (const privateValue of [scope.referrerPersonId, scope.companyId, consentId, roleTitle, scope.policyVersion]) {
      expect(json).not.toContain(String(privateValue));
    }
  });

  it("refuses tampered bodies, signatures, another root and another purpose", () => {
    const { body, signature } = segments();
    const changed = Buffer.from(JSON.stringify({ ...envelope(), offset: 51 })).toString("base64url");
    expect(codec.decode(`${changed}.${signature}`, scope, now)).toBeNull();
    const corrupted = (signature.startsWith("A") ? "B" : "A") + signature.slice(1);
    expect(codec.decode(`${body}.${corrupted}`, scope, now)).toBeNull();
    expect(createOpenReferralCursorCodec("different-root").decode(`${body}.${signature}`, scope, now)).toBeNull();
    expect(codec.decode(signBody(body, derive("reach/v1/witness")), scope, now)).toBeNull();
  });

  it("refuses truncated, oversized, padded and extra-segment representations", () => {
    const { body, signature } = segments();
    for (const token of ["", body, `.${signature}`, `${body}.`, `${body}.${signature.slice(1)}`,
      `${body.slice(1)}.${signature}`, `${body}.${signature}.extra`, `${body}=.${signature}`,
      `${body}.${signature}=`, `${body}.A`, `${body}.${signature} `, "a".repeat(2049)]) {
      expect(codec.decode(token, scope, now)).toBeNull();
    }
  });

  it("enforces the size bound on otherwise valid signed envelopes", () => {
    const json = JSON.stringify(envelope());
    const atLimit = signBody(Buffer.from(json.padEnd(1503, " ")).toString("base64url"));
    const overLimit = signBody(Buffer.from(json.padEnd(1504, " ")).toString("base64url"));
    expect(atLimit).toHaveLength(2048);
    expect(overLimit.length).toBeGreaterThan(2048);
    expect(codec.decode(atLimit, scope, now)).toEqual(position);
    expect(codec.decode(overLimit, scope, now)).toBeNull();
  });

  it("rejects alternate base64url pad bits even when the decoded bytes are identical", () => {
    const { signature } = segments();
    const json = JSON.stringify(envelope());
    const body = Buffer.from(json + " ".repeat((1 - Buffer.byteLength(json) % 3 + 3) % 3)).toString("base64url");
    const alternateBody = noncanonical(body);
    const alternateSignature = noncanonical(signature);
    expect(Buffer.from(alternateBody, "base64url")).toEqual(Buffer.from(body, "base64url"));
    expect(Buffer.from(alternateSignature, "base64url")).toEqual(Buffer.from(signature, "base64url"));
    expect(codec.decode(signBody(body), scope, now)).toEqual(position);
    expect(codec.decode(signBody(alternateBody), scope, now)).toBeNull();
    expect(codec.decode(`${segments().body}.${alternateSignature}`, scope, now)).toBeNull();
  });

  it.each([
    { extra: "forbidden" }, { referrerPersonId: scope.referrerPersonId }, { consentId }, { roleTitle },
    { version: 2 }, { scope: "a".repeat(64) }, { scope: "G".repeat(64) }, { scope: "a".repeat(63) },
    { offset: -1 }, { offset: 0.5 }, { offset: Number.MAX_SAFE_INTEGER + 1 }, { offset: "50" },
    { snapshot: "a".repeat(63) }, { snapshot: "A".repeat(64) }, { snapshot: "g".repeat(64) },
    { snapshot: "a".repeat(3000) }, { issuedAt: now.getTime() + 1 }, { issuedAt: 0.5 },
    { issuedAt: null }, { expiresAt: now.getTime() + lifetime - 1 },
    { expiresAt: now.getTime() + lifetime + 1 }, { expiresAt: 8_640_000_000_000_001 },
  ])("strictly rejects a correctly signed invalid envelope: %j", patch => {
    expect(codec.decode(signed({ ...envelope(), ...patch }), scope, now)).toBeNull();
  });

  it.each(["null", "[]", "{}", "{", '"text"', "NaN", "1e999"])(
    "returns null for correctly signed malformed JSON/schema %s", json => {
      expect(codec.decode(signedJson(json), scope, now)).toBeNull();
    },
  );

  it("refuses missing fields and nonfinite signed timestamps", () => {
    const { snapshot: omitted, ...incomplete } = envelope();
    expect(omitted).toBe(snapshot);
    expect(codec.decode(signed(incomplete), scope, now)).toBeNull();
    const json = JSON.stringify(envelope()).replace(String(now.getTime()), "1e999");
    expect(codec.decode(signedJson(json), scope, now)).toBeNull();
  });

  it("rejects an invalid clock in both operations and expiry overflow", () => {
    const token = codec.encode(scope, position, now);
    expect(codec.decode(token, scope, new Date(Number.NaN))).toBeNull();
    expect(() => codec.encode(scope, position, new Date(Number.NaN))).toThrow();
    expect(() => codec.encode(scope, position, new Date(8_640_000_000_000_000))).toThrow();
  });

  it.each([
    { ...scope, referrerPersonId: 0 }, { ...scope, companyId: -1 }, { ...scope, companyId: 0.5 },
    { ...scope, policyVersion: "" }, { ...scope, policyVersion: "x".repeat(33) },
  ])("fails closed for an invalid scope: %j", invalid => {
    const token = codec.encode(scope, position, now);
    expect(codec.decode(token, invalid, now)).toBeNull();
    expect(() => codec.encode(invalid, position, now)).toThrow();
  });

  it.each([{ offset: -1, snapshot }, { offset: 0.5, snapshot }, { offset: 0, snapshot: "invalid" }])(
    "does not encode an invalid position: %j", invalid => {
      expect(() => codec.encode(scope, invalid, now)).toThrow();
    },
  );

  it.each(["", " ", "\n\t"])("requires a signing root before use: %j", root => {
    expect(() => createOpenReferralCursorCodec(root)).toThrow(/secret/i);
  });
});
