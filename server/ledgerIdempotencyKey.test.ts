// BUG-3177: tokenTransactions.idempotencyKey is varchar(64); a 63-64 character client key plus "#1"
// overflowed it. Short keys keep the historical form; long keys are derived to fit, and replay
// lookups accept both forms.
import { describe, expect, it } from "vitest";
import { ledgerIdempotencyKey, ledgerIdempotencyKeyCandidates } from "./creditLedger";

describe("ledger idempotency key derivation", () => {
  it("keeps the historical key#position form when it fits in varchar(64)", () => {
    const key = "a".repeat(62);
    expect(ledgerIdempotencyKey(key, 1)).toBe(`${key}#1`);
    expect(ledgerIdempotencyKey(key, 1)).toHaveLength(64);
    expect(ledgerIdempotencyKey("family-abc", 2)).toBe("family-abc#2");
  });

  it("derives a deterministic <=64 character key for 63 and 64 character client keys", () => {
    for (const length of [63, 64]) {
      const key = "k".repeat(length);
      const derived = ledgerIdempotencyKey(key, 1);
      expect(derived).toMatch(/^h:[a-f0-9]{56}#1$/);
      expect(derived.length).toBeLessThanOrEqual(64);
      expect(derived).toBe(ledgerIdempotencyKey(key, 1));
      expect(derived).not.toBe(`${key}#1`);
      expect(ledgerIdempotencyKey(key, 2).length).toBeLessThanOrEqual(64);
    }
    expect(ledgerIdempotencyKey("a".repeat(64), 1)).not.toBe(ledgerIdempotencyKey("b".repeat(64), 1));
  });

  it("offers the derived key first and the legacy direct form only when it fits", () => {
    const short = "s".repeat(40);
    expect(ledgerIdempotencyKeyCandidates(short, 1)).toEqual([`${short}#1`]);
    const long = "l".repeat(64);
    expect(ledgerIdempotencyKeyCandidates(long, 1)).toEqual([ledgerIdempotencyKey(long, 1)]);
  });
});
