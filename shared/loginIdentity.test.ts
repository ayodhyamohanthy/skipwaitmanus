import { describe, expect, it } from "vitest";
import { normalizeVerifiedEmail } from "./loginIdentity";

describe("normalizeVerifiedEmail", () => {
  it("preserves trim, NFKC normalization, and lowercase behavior", () => {
    expect(normalizeVerifiedEmail("  ＵＳＥＲ@ＥＸＡＭＰＬＥ．ＣＯＭ  ")).toBe("user@example.com");
  });

  it("does not apply provider-specific address equivalence", () => {
    expect(normalizeVerifiedEmail(" User.Name+tag@Gmail.com ")).toBe("user.name+tag@gmail.com");
  });

  it("is idempotent", () => {
    const normalized = normalizeVerifiedEmail("  ＵＳＥＲ@ＥＸＡＭＰＬＥ．ＣＯＭ  ");
    expect(normalizeVerifiedEmail(normalized)).toBe(normalized);
  });
});
