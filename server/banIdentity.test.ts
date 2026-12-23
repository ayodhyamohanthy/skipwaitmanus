import { describe, expect, it } from "vitest";
import { banIdentityKeys, normalizeEmail, normalizeName, normalizePhone, signUpBlocked } from "./banIdentity";

describe("ban keys: email and mobile hold, a name alone never does", () => {
  const PEPPER = "test-pepper";

  it("normalises email case and whitespace", () => {
    expect(normalizeEmail("  Ayodhya@Example.COM ")).toBe("ayodhya@example.com");
    expect(normalizeEmail("not-an-email")).toBeNull();
  });

  it("normalises a mobile across formats, so one number is one ban", () => {
    expect(normalizePhone("+91 72072 34883")).toBe("917207234883");
    expect(normalizePhone("7207234883")).toBe("917207234883");
    expect(normalizePhone("(720) 723-4883")).toBe("917207234883");
    expect(normalizePhone("12")).toBeNull();
  });

  it("normalises names for the reviewer only", () => {
    expect(normalizeName("  Ayodhya   Mohanthy ")).toBe("ayodhya mohanthy");
  });

  it("blocks a new sign-up that presents a banned email", () => {
    const banned = banIdentityKeys({ email: "Seeker@Example.com", phone: "+91 90000 00001", name: "Ravi Kumar" }, PEPPER);
    const again = banIdentityKeys({ email: "seeker@example.com" }, PEPPER);
    expect(signUpBlocked(again, { emailHashes: [banned.emailHash!], phoneHashes: [banned.phoneHash!] })).toBe(true);
  });

  it("blocks a new sign-up that presents a banned mobile in a different format", () => {
    const banned = banIdentityKeys({ email: "a@example.com", phone: "7207234883" }, PEPPER);
    const again = banIdentityKeys({ email: "brand-new@example.com", phone: "+91 72072 34883" }, PEPPER);
    expect(signUpBlocked(again, { emailHashes: [banned.emailHash!], phoneHashes: [banned.phoneHash!] })).toBe(true);
  });

  it("does not block on a matching name alone", () => {
    const banned = banIdentityKeys({ email: "a@example.com", phone: "7207234883", name: "Ravi Kumar" }, PEPPER);
    const sameName = banIdentityKeys({ email: "other@example.com", phone: "9000000002", name: "ravi kumar" }, PEPPER);
    expect(sameName.nameKey).toBe(banned.nameKey);
    expect(signUpBlocked(sameName, { emailHashes: [banned.emailHash!], phoneHashes: [banned.phoneHash!] })).toBe(false);
  });

  it("lets an unrelated sign-up through", () => {
    const banned = banIdentityKeys({ email: "a@example.com", phone: "7207234883" }, PEPPER);
    const fresh = banIdentityKeys({ email: "fresh@example.com", phone: "9812345678" }, PEPPER);
    expect(signUpBlocked(fresh, { emailHashes: [banned.emailHash!], phoneHashes: [banned.phoneHash!] })).toBe(false);
  });
});
