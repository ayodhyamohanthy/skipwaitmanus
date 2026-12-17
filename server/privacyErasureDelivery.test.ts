import { describe, expect, it, vi } from "vitest";
import {
  createErasureNoticeDelivery, createErasureRecoveryKeyRing, decryptErasureRecipient, encryptErasureRecipient,
  erasureNoticeContent, erasureNoticeEvidenceDigest, erasureNoticeMessageDigest, ErasureRecipientEnvelopeError,
  ErasureRecoveryKeyRingError, parseErasureRecoveryKeyRing,
} from "./privacyErasureDelivery";

const AT = new Date("2026-12-07T12:00:00.123Z");
const SUBJECT = { userId: 7, personId: 3, accountIds: [7, 9] };
const KEY_A = Buffer.alloc(32, 1);
const KEY_B = Buffer.alloc(32, 2);
const NOTICE_KEY = "66bffbad-575b-441a-a072-3a77722f125a";

const recipientInput = (overrides: Partial<Parameters<typeof encryptErasureRecipient>[0]> = {}) => ({
  address: "ana@example.com", requestId: 41, subject: SUBJECT, noticeKey: NOTICE_KEY,
  capturedAt: AT.toISOString(), expiresAt: new Date(AT.getTime() + 86_400_000).toISOString(),
  keyRing: createErasureRecoveryKeyRing(KEY_A), ...overrides,
});
const envelopeReceipt = (recipient: ReturnType<typeof encryptErasureRecipient>, overrides: { requestId?: number; subject?: typeof SUBJECT; noticeKey?: string } = {}) => ({
  requestId: overrides.requestId ?? 41, subject: overrides.subject ?? SUBJECT,
  notice: { key: overrides.noticeKey ?? NOTICE_KEY }, recipient,
});

// Tamper by flipping the last byte: overwriting it with "00" left it unchanged
// whenever it was already 00 (1 in 256 runs), so the tamper check passed by luck.
const flipLastByte = (hex: string) => `${hex.slice(0, -2)}${(Number.parseInt(hex.slice(-2), 16) ^ 0xff).toString(16).padStart(2, "0")}`;

describe("erasure recipient envelope and key ring", () => {
  it("encrypts a verified address and decrypts only with the bound AAD and key", () => {
    const ring = createErasureRecoveryKeyRing(KEY_A);
    const recipient = encryptErasureRecipient(recipientInput());
    expect(recipient).toMatchObject({ state: "encrypted", algorithm: "A256GCM", keyId: ring.activeKeyId });
    expect(recipient.iv).toMatch(/^[a-f0-9]{24}$/);
    expect(recipient.tag).toMatch(/^[a-f0-9]{32}$/);
    expect(recipient.ciphertext).not.toContain(Buffer.from("ana@example.com").toString("hex"));
    expect(decryptErasureRecipient(envelopeReceipt(recipient), ring)).toBe("ana@example.com");
    // Authenticated AAD binds request, scope, notice key and capture window.
    for (const changed of [envelopeReceipt(recipient, { requestId: 42 }), envelopeReceipt(recipient, { noticeKey: "7bfffbad-575b-441a-a072-3a77722f125a" }),
      envelopeReceipt(recipient, { subject: { ...SUBJECT, accountIds: [7] } })]) {
      expect(() => decryptErasureRecipient(changed, ring)).toThrow(ErasureRecipientEnvelopeError);
    }
    expect(() => decryptErasureRecipient(envelopeReceipt({ ...recipient, tag: flipLastByte(recipient.tag) }), ring)).toThrow(ErasureRecipientEnvelopeError);
    expect(() => decryptErasureRecipient(envelopeReceipt({ ...recipient, ciphertext: flipLastByte(recipient.ciphertext) }), ring)).toThrow(ErasureRecipientEnvelopeError);
  });

  it("supports rotation: the active key encrypts, retained keys still decrypt", () => {
    const oldRing = createErasureRecoveryKeyRing(KEY_A);
    const recipient = encryptErasureRecipient(recipientInput({ keyRing: oldRing }));
    const rotated = createErasureRecoveryKeyRing(KEY_B, [KEY_A]);
    expect(decryptErasureRecipient(envelopeReceipt(recipient), rotated)).toBe("ana@example.com");
    const fresh = encryptErasureRecipient(recipientInput({ keyRing: rotated }));
    expect(fresh.keyId).toBe(rotated.activeKeyId);
    expect(fresh.keyId).not.toBe(oldRing.activeKeyId);
    expect(decryptErasureRecipient(envelopeReceipt(fresh), rotated)).toBe("ana@example.com");
  });

  it("fails closed on a missing, malformed or wrong-length key ring and on overlong addresses", () => {
    for (const value of [undefined, "", "not json", "{}", JSON.stringify({ active: "abc" }), JSON.stringify({ active: Buffer.alloc(31).toString("base64") }),
      JSON.stringify({ active: KEY_A.toString("base64"), extra: true })]) {
      expect(() => parseErasureRecoveryKeyRing(value)).toThrow(ErasureRecoveryKeyRingError);
    }
    const parsed = parseErasureRecoveryKeyRing(JSON.stringify({ active: KEY_A.toString("base64"), retained: [KEY_B.toString("base64")] }));
    expect(parsed.activeKeyId).toBe(createErasureRecoveryKeyRing(KEY_A).activeKeyId);
    expect(parsed.keys.size).toBe(2);
    expect(() => encryptErasureRecipient(recipientInput({ address: `${"a".repeat(320)}@x.invalid` }))).toThrow(ErasureRecipientEnvelopeError);
    expect(() => encryptErasureRecipient(recipientInput({ address: "é".repeat(700) }))).toThrow(ErasureRecipientEnvelopeError);
  });

  it("binds the fixed notice digest to the key and template, never the address", () => {
    const digest = erasureNoticeMessageDigest(NOTICE_KEY);
    expect(digest).toMatch(/^[a-f0-9]{64}$/);
    expect(erasureNoticeMessageDigest(NOTICE_KEY)).toBe(digest);
    expect(erasureNoticeMessageDigest("7bfffbad-575b-441a-a072-3a77722f125a")).not.toBe(digest);
    expect(erasureNoticeContent().subject).toBe("Your SkipWait account has been deleted");
    expect(erasureNoticeContent().html).toContain("&quot;Deleted message&quot;");
    expect(erasureNoticeContent().text).not.toContain("ana@example.com");
    const evidence = erasureNoticeEvidenceDigest({ provider: "zeptomail", key: NOTICE_KEY, outcome: "accepted" });
    expect(erasureNoticeEvidenceDigest({ provider: "resend", key: NOTICE_KEY, outcome: "accepted" })).not.toBe(evidence);
    expect(erasureNoticeEvidenceDigest({ provider: "zeptomail", key: NOTICE_KEY, outcome: "not_accepted" })).not.toBe(evidence);
  });
});

describe("scoped erasure notice delivery", () => {
  const input = { key: NOTICE_KEY, provider: "zeptomail" as const, to: "ana@example.com", ...erasureNoticeContent(), messageDigest: erasureNoticeMessageDigest(NOTICE_KEY) };
  const env = { ZEPTOMAIL_API_KEY: "test-key", ZEPTOMAIL_FROM_EMAIL: "from@example.com", ERROR_ALERT_FROM_EMAIL: "from@example.com" };
  const jsonResponse = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

  it("maps provider acceptance, definite rejection and ambiguous outcomes honestly", async () => {
    const accepted = createErasureNoticeDelivery({ env, fetchImpl: vi.fn(async () => jsonResponse(200, { request_id: "req_123" })), now: () => AT });
    expect(accepted.chooseProvider()).toBe("zeptomail");
    const happy = await accepted.adapter("zeptomail").dispatch(input);
    expect(happy).toMatchObject({ outcome: "accepted", observedAt: AT.toISOString() });
    expect(happy.evidenceDigest).toMatch(/^[a-f0-9]{64}$/);

    const rejected = createErasureNoticeDelivery({ env, fetchImpl: vi.fn(async () => jsonResponse(422)), now: () => AT });
    expect((await rejected.adapter("zeptomail").dispatch(input)).outcome).toBe("not_accepted");

    for (const response of [jsonResponse(500), jsonResponse(408), jsonResponse(429), Promise.reject(new Error("timeout"))]) {
      const fetchImpl = vi.fn(async () => response as Response);
      const delivery = createErasureNoticeDelivery({ env, fetchImpl, now: () => AT });
      expect((await delivery.adapter("zeptomail").dispatch(input)).outcome).toBe("uncertain");
    }
  });

  it("pins one provider and never falls back to the other provider", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(500));
    const delivery = createErasureNoticeDelivery({ env: { ...env, RESEND_API_KEY: "resent-key" }, fetchImpl, now: () => AT });
    expect(delivery.chooseProvider()).toBe("zeptomail");
    const observation = await delivery.adapter(delivery.chooseProvider()).dispatch(input);
    expect(observation.outcome).toBe("uncertain");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(String((fetchImpl.mock.calls[0] as unknown[])[0])).toContain("api.zeptomail.com");
  });

  it("uses Resend only when ZeptoMail is not configured and reports missing configuration as a definite rejection", async () => {
    const resendFetch = vi.fn(async () => jsonResponse(200, { id: "email_1" }));
    const resend = createErasureNoticeDelivery({ env: { RESEND_API_KEY: "resend-key", ERROR_ALERT_FROM_EMAIL: "from@example.com" }, fetchImpl: resendFetch, now: () => AT });
    expect(resend.chooseProvider()).toBe("resend");
    expect((await resend.adapter("resend").dispatch({ ...input, provider: "resend" })).outcome).toBe("accepted");
    expect(String((resendFetch.mock.calls[0] as unknown[])[0])).toContain("api.resend.com");

    const unconfigured = createErasureNoticeDelivery({ env: {}, fetchImpl: vi.fn(), now: () => AT });
    const observation = await unconfigured.adapter(unconfigured.chooseProvider()).dispatch(input);
    expect(observation.outcome).toBe("not_accepted");
  });

  it("keeps an unknown outcome uncertain without documented reconciliation evidence", async () => {
    const delivery = createErasureNoticeDelivery({ env, fetchImpl: vi.fn(), now: () => AT });
    const observation = await delivery.adapter("zeptomail").reconcile({ key: NOTICE_KEY, messageDigest: input.messageDigest, observedAt: AT });
    expect(observation).toEqual({ outcome: "uncertain", observedAt: AT.toISOString() });
  });
});
