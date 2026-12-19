import { describe, expect, it } from "vitest";
import {
  PASSKEY_DEVICE_POLICY_KEY, SIGN_IN_PRESENTATION_SESSION_KEY,
  beginPendingPostSignIn, consumePendingPostSignIn, hasCurrentDevicePasskey,
  hasSignInPromptThisVisit, isPasskeyOfferEligible, markSignInPromptShown,
  passkeyDevicePolicySchema, readPasskeyDevicePolicy, readPendingPostSignIn,
  recordConfirmedPasskeyRemoval, recordPasskeyDecline, recordSavedPasskey,
  recordSuccessfulSignIn, shouldLeadWithPasskey, signInPresentationSessionSchema, writePasskeyDevicePolicy,
  type PresentationStorage,
} from "./passkeyOfferPolicy";

class MemoryStorage implements PresentationStorage {
  values = new Map<string, string>();
  getItem(key: string) { return this.values.get(key) ?? null; }
  setItem(key: string, value: string) { this.values.set(key, value); }
  removeItem(key: string) { this.values.delete(key); }
}
const NOW = Date.UTC(2026, 11, 11);
const DAY = 86_400_000;
const NONCE = "64426419-81cc-4f01-b112-bbe9dd5d3c17";
const LATER_NONCE = "f5672d5a-1ec4-451c-872d-0fc242788063";
const input = (now = NOW, method: "code" | "link" | "password" | "social" | "passkey" = "code", ids: string[] = []) => ({ now, method, currentAccountCredentialIds: ids });

describe("device-only passkey offer policy", () => {
  it("starts eligible without treating a local hint as authentication", () => {
    const local = new MemoryStorage();
    expect(isPasskeyOfferEligible(input(), local, new MemoryStorage())).toBe(true);
    expect(readPasskeyDevicePolicy(local)?.lastSignIn).toBeNull();
    expect(isPasskeyOfferEligible(input(NOW, "passkey"), local, new MemoryStorage())).toBe(false);
  });
  it("reoffers the first decline exactly after 14 days, only after code or password", () => {
    const local = new MemoryStorage();
    expect(recordPasskeyDecline(local, NOW)).toBe(true);
    expect(isPasskeyOfferEligible(input(NOW + 14 * DAY - 1), local, new MemoryStorage())).toBe(false);
    for (const method of ["code", "password"] as const) {
      expect(isPasskeyOfferEligible(input(NOW + 14 * DAY, method), local, new MemoryStorage())).toBe(true);
    }
    for (const method of ["link", "social", "passkey"] as const) {
      expect(isPasskeyOfferEligible(input(NOW + 14 * DAY, method), local, new MemoryStorage())).toBe(false);
    }
  });
  it("keeps a second decline permanent, including after adding and removing a passkey", () => {
    const local = new MemoryStorage();
    recordPasskeyDecline(local, NOW);
    recordPasskeyDecline(local, NOW + 14 * DAY);
    recordPasskeyDecline(local, NOW + 15 * DAY);
    recordSavedPasskey("credential-A", local);
    recordConfirmedPasskeyRemoval("credential-A", local, NOW + 16 * DAY);
    expect(readPasskeyDevicePolicy(local)?.declines).toEqual({ count: 2, firstDeclinedAt: NOW });
    expect(isPasskeyOfferEligible(input(NOW + 365 * DAY), local, new MemoryStorage())).toBe(false);
  });
  it("starts a 30-day cooldown only on confirmed removal and preserves the first decline clock", () => {
    const local = new MemoryStorage();
    recordPasskeyDecline(local, NOW);
    recordSavedPasskey("credential-A", local);
    expect(hasCurrentDevicePasskey(["credential-A"], local)).toBe(true);
    recordConfirmedPasskeyRemoval("credential-A", local, NOW + DAY);
    expect(hasCurrentDevicePasskey(["credential-A"], local)).toBe(false);
    expect(isPasskeyOfferEligible(input(NOW + 31 * DAY - 1), local, new MemoryStorage())).toBe(false);
    expect(isPasskeyOfferEligible(input(NOW + 31 * DAY), local, new MemoryStorage())).toBe(true);
    expect(readPasskeyDevicePolicy(local)?.declines).toEqual({ count: 1, firstDeclinedAt: NOW });
  });
  it("a later removal extends rather than shortens the cooldown", () => {
    const local = new MemoryStorage();
    recordConfirmedPasskeyRemoval("credential-A", local, NOW + DAY);
    recordConfirmedPasskeyRemoval("credential-B", local, NOW);
    expect(readPasskeyDevicePolicy(local)?.lastRemovedAt).toBe(NOW + DAY);
  });
  it("matches only browser-saved IDs in the authenticated account's list, including multi-account use", () => {
    const local = new MemoryStorage();
    recordSavedPasskey("credential-A", local);
    recordSavedPasskey("credential-B", local);
    expect(hasCurrentDevicePasskey(["other-device"], local)).toBe(false);
    expect(isPasskeyOfferEligible(input(NOW, "code", ["other-device"]), local, new MemoryStorage())).toBe(true);
    expect(hasCurrentDevicePasskey(["credential-B"], local)).toBe(true);
    expect(isPasskeyOfferEligible(input(NOW, "code", ["credential-A"]), local, new MemoryStorage())).toBe(false);
  });
  it("deduplicates and bounds saved public credential IDs to the latest 20", () => {
    const local = new MemoryStorage();
    for (let i = 0; i < 25; i += 1) recordSavedPasskey(`credential-${i}`, local);
    recordSavedPasskey("credential-24", local);
    const ids = readPasskeyDevicePolicy(local)?.credentialIds;
    expect(ids).toHaveLength(20);
    expect(ids).not.toContain("credential-0");
    expect(ids?.filter(id => id === "credential-24")).toHaveLength(1);
  });
  it("stores only a validated method/plane/time hint after confirmed sign-in", () => {
    const local = new MemoryStorage();
    expect(recordSuccessfulSignIn({ plane: "seeker", method: "passkey" }, local, NOW)).toBe(true);
    expect(readPasskeyDevicePolicy(local)?.lastSignIn).toEqual({ plane: "seeker", method: "passkey", at: NOW });
    expect(isPasskeyOfferEligible(input(NOW, "code"), local, new MemoryStorage())).toBe(true);
    expect(recordSavedPasskey("seeker@example.com", local)).toBe(false);
    expect(recordSavedPasskey("", local)).toBe(false);
  });
  it.each(["{", "null", '{"version":2}', '{"version":1,"email":"seeker@example.com"}'])("skips corrupt or incompatible storage safely: %s", raw => {
    const local = new MemoryStorage();
    local.setItem(PASSKEY_DEVICE_POLICY_KEY, raw);
    expect(readPasskeyDevicePolicy(local)).toBeNull();
    expect(isPasskeyOfferEligible(input(), local, new MemoryStorage())).toBe(false);
    expect(recordPasskeyDecline(local, NOW)).toBe(false);
    expect(local.getItem(PASSKEY_DEVICE_POLICY_KEY)).toBe(raw);
  });
  it("rejects extra fields, impossible counters and duplicate IDs at the storage boundary", () => {
    const local = new MemoryStorage();
    const policy = readPasskeyDevicePolicy(local);
    expect(passkeyDevicePolicySchema.safeParse({ ...policy, email: "seeker@example.com" }).success).toBe(false);
    expect(passkeyDevicePolicySchema.safeParse({ ...policy, declines: { count: 0, firstDeclinedAt: NOW } }).success).toBe(false);
    expect(passkeyDevicePolicySchema.safeParse({ ...policy, credentialIds: ["A", "A"] }).success).toBe(false);
    if (!policy) throw new Error("Expected a fresh policy");
    expect(writePasskeyDevicePolicy(policy, local)).toBe(true);
    expect(readPasskeyDevicePolicy(local)).toEqual(policy);
  });
  it("skips restricted or missing storage and never throws on writes", () => {
    const restricted: PresentationStorage = {
      getItem() { throw new DOMException("blocked", "SecurityError"); },
      setItem() { throw new DOMException("blocked", "SecurityError"); },
      removeItem() { throw new DOMException("blocked", "SecurityError"); },
    };
    expect(isPasskeyOfferEligible(input(), restricted, new MemoryStorage())).toBe(false);
    expect(isPasskeyOfferEligible(input(), new MemoryStorage(), restricted)).toBe(false);
    expect(isPasskeyOfferEligible(input(), null, null)).toBe(false);
    expect(recordSavedPasskey("credential-A", restricted)).toBe(false);
    expect(recordConfirmedPasskeyRemoval("credential-A", restricted, NOW)).toBe(false);
    const readOnly = new MemoryStorage();
    readOnly.setItem = () => { throw new DOMException("full", "QuotaExceededError"); };
    expect(recordPasskeyDecline(readOnly, NOW)).toBe(false);
    expect(markSignInPromptShown("passkey", readOnly, NOW)).toBe(false);
  });
});

describe("confirmed passkey sign-in presentation", () => {
  it.each(["seeker", "referrer"] as const)("leads only in the confirmed %s plane without requiring enrollment hints", plane => {
    const local = new MemoryStorage();
    expect(shouldLeadWithPasskey(plane, local)).toBe(false);
    recordSavedPasskey("credential-A", local);
    expect(shouldLeadWithPasskey(plane, local)).toBe(false);
    recordSuccessfulSignIn({ plane, method: "passkey" }, local, NOW);
    expect(shouldLeadWithPasskey(plane, local)).toBe(true);
    expect(shouldLeadWithPasskey(plane === "seeker" ? "referrer" : "seeker", local)).toBe(false);
    expect(shouldLeadWithPasskey(undefined, local)).toBe(plane === "seeker");
  });
  it.each(["code", "link", "password", "social"] as const)("does not lead after the last confirmed method becomes %s", method => {
    const local = new MemoryStorage();
    recordSuccessfulSignIn({ plane: "seeker", method: "passkey" }, local, NOW);
    recordSuccessfulSignIn({ plane: "seeker", method }, local, NOW + 1);
    expect(shouldLeadWithPasskey("seeker", local)).toBe(false);
  });
  it.each([-1, 0, 1])("suppresses a hint only when confirmed removal is equal or later: offset %s", offset => {
    const local = new MemoryStorage();
    recordSuccessfulSignIn({ plane: "seeker", method: "passkey" }, local, NOW);
    recordConfirmedPasskeyRemoval("credential-A", local, NOW + offset);
    expect(shouldLeadWithPasskey("seeker", local)).toBe(offset < 0);
    recordSuccessfulSignIn({ plane: "seeker", method: "passkey" }, local, NOW + 2);
    expect(shouldLeadWithPasskey("seeker", local)).toBe(true);
  });
  it.each(["{", "null", '{"version":2}', '{"version":1,"email":"seeker@example.com"}'])("never leads from corrupt or incompatible storage: %s", raw => {
    const local = new MemoryStorage();
    local.setItem(PASSKEY_DEVICE_POLICY_KEY, raw);
    expect(shouldLeadWithPasskey("seeker", local)).toBe(false);
    expect(local.getItem(PASSKEY_DEVICE_POLICY_KEY)).toBe(raw);
  });
  it("returns false with missing or unreadable storage", () => {
    const local = new MemoryStorage();
    local.getItem = () => { throw new Error("blocked"); };
    expect(shouldLeadWithPasskey("seeker", local)).toBe(false);
    expect(shouldLeadWithPasskey("seeker", null)).toBe(false);
    expect(shouldLeadWithPasskey()).toBe(false);
  });
  it("reads the hint without writing policy or starting a sign-in visit", () => {
    const local = new MemoryStorage();
    recordSuccessfulSignIn({ plane: "seeker", method: "passkey" }, local, NOW);
    const original = local.getItem(PASSKEY_DEVICE_POLICY_KEY);
    local.setItem = () => { throw new Error("unexpected write"); };
    local.removeItem = () => { throw new Error("unexpected removal"); };
    expect(shouldLeadWithPasskey("seeker", local)).toBe(true);
    expect(local.getItem(PASSKEY_DEVICE_POLICY_KEY)).toBe(original);
    expect(local.getItem(SIGN_IN_PRESENTATION_SESSION_KEY)).toBeNull();
  });
});

describe("shared visit and pending post-sign-in presentation", () => {
  it("allows only one optional prompt per visit, shared with the future password offer", () => {
    const session = new MemoryStorage();
    expect(hasSignInPromptThisVisit(session)).toBe(false);
    beginPendingPostSignIn({ plane: "seeker", method: "code" }, session, NOW, () => NONCE);
    expect(markSignInPromptShown("password", session, NOW, NONCE)).toBe(true);
    expect(markSignInPromptShown("passkey", session, NOW, NONCE)).toBe(false);
    expect(hasSignInPromptThisVisit(session, NONCE)).toBe(true);
    expect(isPasskeyOfferEligible(input(), new MemoryStorage(), session)).toBe(false);
    expect(hasSignInPromptThisVisit(new MemoryStorage())).toBe(false);
  });
  it("keeps unsupported checks and pending auth separate from actually showing a prompt", () => {
    const session = new MemoryStorage();
    expect(beginPendingPostSignIn({ plane: "referrer", method: "link" }, session, NOW, () => NONCE)).toEqual({ nonce: NONCE, plane: "referrer", method: "link", startedAt: NOW });
    expect(hasSignInPromptThisVisit(session)).toBe(false);
    expect(readPendingPostSignIn(session, NOW, NONCE)).toEqual({ nonce: NONCE, plane: "referrer", method: "link", startedAt: NOW });
  });
  it.each(["code", "link", "password", "social"] as const)("consumes a %s presentation marker once without carrying identity or a destination", method => {
    const session = new MemoryStorage();
    beginPendingPostSignIn({ plane: "seeker", method }, session, NOW, () => NONCE);
    expect(consumePendingPostSignIn(session, NOW + 1, NONCE)).toEqual({ nonce: NONCE, plane: "seeker", method, startedAt: NOW });
    expect(consumePendingPostSignIn(session, NOW + 2, NONCE)).toBeNull();
    expect(readPendingPostSignIn(session, NOW + 2)).toBeNull();
    expect(hasSignInPromptThisVisit(session)).toBe(false);
  });
  it("expires at 10 minutes and refuses future timestamps", () => {
    const session = new MemoryStorage();
    beginPendingPostSignIn({ plane: "seeker", method: "code" }, session, NOW, () => NONCE);
    expect(readPendingPostSignIn(session, NOW + 600_000 - 1)).not.toBeNull();
    expect(readPendingPostSignIn(session, NOW + 600_000)).toBeNull();
    expect(readPendingPostSignIn(session, NOW - 1)).toBeNull();
    expect(consumePendingPostSignIn(session, NOW + 600_000)).toBeNull();
  });
  it("never replays when consumption cannot persist and skips invalid session data", () => {
    const session = new MemoryStorage();
    beginPendingPostSignIn({ plane: "seeker", method: "code" }, session, NOW, () => NONCE);
    session.setItem = () => { throw new DOMException("blocked", "SecurityError"); };
    expect(consumePendingPostSignIn(session, NOW + 1)).toBeNull();
    const corrupt = new MemoryStorage();
    corrupt.setItem(SIGN_IN_PRESENTATION_SESSION_KEY, '{"version":1,"token":"secret"}');
    expect(readPendingPostSignIn(corrupt, NOW)).toBeNull();
    expect(hasSignInPromptThisVisit(corrupt)).toBe(true);
    expect(markSignInPromptShown("passkey", corrupt, NOW)).toBe(false);
    expect(signInPresentationSessionSchema.safeParse({ version: 1, prompt: null, pending: { plane: "seeker", method: "passkey", startedAt: NOW } }).success).toBe(false);
  });
  it("starts a new visit after a later sign-in in the same long-lived tab", () => {
    const session = new MemoryStorage();
    const local = new MemoryStorage();
    beginPendingPostSignIn({ plane: "seeker", method: "code" }, session, NOW, () => NONCE);
    consumePendingPostSignIn(session, NOW, NONCE);
    markSignInPromptShown("passkey", session, NOW, NONCE);
    recordPasskeyDecline(local, NOW);
    beginPendingPostSignIn({ plane: "seeker", method: "password" }, session, NOW + 14 * DAY, () => LATER_NONCE);
    expect(hasSignInPromptThisVisit(session, LATER_NONCE)).toBe(false);
    expect(isPasskeyOfferEligible(input(NOW + 14 * DAY, "password"), local, session)).toBe(true);
    expect(markSignInPromptShown("password", session, NOW + 14 * DAY, LATER_NONCE)).toBe(true);
    expect(markSignInPromptShown("passkey", session, NOW + 14 * DAY, LATER_NONCE)).toBe(false);
  });
  it("an old callback cannot read, consume or claim the newer sign-in visit", () => {
    const session = new MemoryStorage();
    beginPendingPostSignIn({ plane: "seeker", method: "social" }, session, NOW, () => NONCE);
    beginPendingPostSignIn({ plane: "referrer", method: "link" }, session, NOW + 1, () => LATER_NONCE);
    expect(readPendingPostSignIn(session, NOW + 2, NONCE)).toBeNull();
    expect(consumePendingPostSignIn(session, NOW + 2, NONCE)).toBeNull();
    expect(markSignInPromptShown("passkey", session, NOW + 2, NONCE)).toBe(false);
    expect(consumePendingPostSignIn(session, NOW + 2, LATER_NONCE)).toMatchObject({ nonce: LATER_NONCE, plane: "referrer" });
  });
  it("fails safely if a nonce cannot be created, is invalid or storage is unreadable", () => {
    const session = new MemoryStorage();
    expect(beginPendingPostSignIn({ plane: "seeker", method: "code" }, session, NOW, () => { throw new Error("unavailable"); })).toBeNull();
    expect(beginPendingPostSignIn({ plane: "seeker", method: "code" }, session, NOW, () => "not-a-nonce")).toBeNull();
    expect(beginPendingPostSignIn({ plane: "seeker", method: "code" }, null, NOW, () => NONCE)).toBeNull();
    expect(markSignInPromptShown("passkey", session, NOW)).toBe(false);
  });
});
