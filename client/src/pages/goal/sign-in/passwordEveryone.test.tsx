import { describe, expect, it } from "vitest";
import { canOfferPasswordSave, hasSignedInBefore, markFirstSignInDone, markPasswordOfferDeclined } from "./passwordOfferPolicy";

function memoryStorage() {
  const map = new Map<string, string>();
  return { getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, value: string) => { map.set(key, value); } };
}
const DAY = 86_400_000;

describe("D-494 password save offer policy", () => {
  it("offers again after Not now only after a week", () => {
    const now = Date.UTC(2026, 11, 16);
    const storage = memoryStorage();
    expect(canOfferPasswordSave("ref@acme.com", "referrer", now, storage)).toBe(true);
    markPasswordOfferDeclined("ref@acme.com", "referrer", now, storage);
    expect(canOfferPasswordSave("ref@acme.com", "referrer", now + 6 * DAY, storage)).toBe(false);
    expect(canOfferPasswordSave("ref@acme.com", "referrer", now + 7 * DAY, storage)).toBe(true);
  });

  it("remembers that an email signed in before so the next visit is password-first", () => {
    const storage = memoryStorage();
    expect(hasSignedInBefore("ref@acme.com", "referrer", storage)).toBe(false);
    markFirstSignInDone("Ref@Acme.com", "referrer", storage);
    expect(hasSignedInBefore("ref@acme.com", "referrer", storage)).toBe(true);
    expect(hasSignedInBefore("ref@acme.com", "seeker", storage)).toBe(false);
  });
});
