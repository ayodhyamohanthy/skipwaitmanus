// ATS-EMPLOYER-store (D-179, D-553): AES-256-GCM credential vault for employer ATS credentials.
// Every encryption uses a fresh nonce and optional associated data bound to the credential
// reference; a missing, malformed or wrong key fails closed, and errors never echo secrets.
import { describe, expect, it } from "vitest";
import {
  ATS_CREDENTIALS_KEY_ENV, AtsCredentialVaultError, createAtsCredentialVault, parseAtsCredentialsKey,
} from "./atsCredentialVault";

const KEY_HEX = "0123456789abcdef".repeat(4);
const KEY_BYTES = Buffer.from(KEY_HEX, "hex");
const OTHER_HEX = "fedcba9876543210".repeat(4);
const B64 = KEY_BYTES.toString("base64");
const B64URL = B64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

function codeOf(run: () => unknown): string {
  try { run(); } catch (error) {
    expect(error).toBeInstanceOf(AtsCredentialVaultError);
    return (error as AtsCredentialVaultError).code;
  }
  throw new Error("expected AtsCredentialVaultError");
}

describe("ATS credential key parsing", () => {
  it("accepts a 32-byte key as 64 hex characters, standard base64 or base64url", () => {
    expect(ATS_CREDENTIALS_KEY_ENV).toBe("ATS_CREDENTIALS_KEY");
    expect(parseAtsCredentialsKey(KEY_HEX)?.equals(KEY_BYTES)).toBe(true);
    expect(parseAtsCredentialsKey(` ${B64} `)?.equals(KEY_BYTES)).toBe(true);
    expect(parseAtsCredentialsKey(B64URL)?.equals(KEY_BYTES)).toBe(true);
  });

  it.each([
    ["blank", ""], ["whitespace", "   "], ["short", "abcd"], ["odd hex", "a".repeat(63)],
    ["long hex", "a".repeat(65)], ["non-hex", "g".repeat(64)], ["wrong base64 length", Buffer.alloc(16, 1).toString("base64")],
  ])("rejects a malformed key: %s", (_label, value) => {
    expect(parseAtsCredentialsKey(value)).toBeNull();
  });
});

describe("ATS credential vault", () => {
  it("fails closed when the server-only key is absent or malformed", () => {
    const missing = createAtsCredentialVault({ env: {} });
    expect(missing.isConfigured()).toBe(false);
    expect(codeOf(() => missing.seal("token"))).toBe("not_configured");
    expect(codeOf(() => missing.open("v1:a:b"))).toBe("not_configured");
    const malformed = createAtsCredentialVault({ env: { ATS_CREDENTIALS_KEY: "not-a-key" } });
    expect(malformed.isConfigured()).toBe(false);
    expect(codeOf(() => malformed.seal("token"))).toBe("invalid_key");
  });

  it("seals and opens a credential with a fresh nonce and bound associated data", () => {
    const vault = createAtsCredentialVault({ env: { ATS_CREDENTIALS_KEY: KEY_HEX } });
    expect(vault.isConfigured()).toBe(true);
    const secret = "greenhouse-access-token-ünicode";
    const aad = "ats-employer-connection:cred-ref-1";
    const first = vault.seal(secret, aad);
    const second = vault.seal(secret, aad);
    expect(first).toMatch(/^v1:[A-Za-z0-9+/]+={0,2}:[A-Za-z0-9+/]+={0,2}$/);
    expect(first).not.toBe(second);
    expect(first).not.toContain(secret);
    expect(first).not.toContain(KEY_HEX);
    expect(vault.open(first, aad)).toBe(secret);
    expect(vault.open(second, aad)).toBe(secret);
  });

  it("accepts an explicit key buffer or string for isolated use", () => {
    const fromBuffer = createAtsCredentialVault({ key: KEY_BYTES });
    const fromString = createAtsCredentialVault({ key: B64 });
    const sealed = fromBuffer.seal("ashby-api-key", "ref");
    expect(fromString.open(sealed, "ref")).toBe("ashby-api-key");
    expect(codeOf(() => createAtsCredentialVault({ key: Buffer.alloc(16, 1) }).seal("x"))).toBe("invalid_key");
  });

  it("refuses wrong associated data, a wrong key, tampering and malformed ciphertext", () => {
    const vault = createAtsCredentialVault({ env: { ATS_CREDENTIALS_KEY: KEY_HEX } });
    const other = createAtsCredentialVault({ env: { ATS_CREDENTIALS_KEY: OTHER_HEX } });
    const sealed = vault.seal("secret-token", "ref-1");
    expect(codeOf(() => vault.open(sealed, "ref-2"))).toBe("open_failed");
    expect(codeOf(() => other.open(sealed, "ref-1"))).toBe("open_failed");
    const [version, iv, payload] = sealed.split(":");
    const flipped = (payload ?? "").slice(0, -2) + ((payload ?? "").slice(-2) === "AA" ? "BB" : "AA");
    expect(codeOf(() => vault.open(`${version}:${iv}:${flipped}`, "ref-1"))).toBe("open_failed");
    for (const malformed of ["", "secret-token", "v1:only", "v2:a:b", "v1:!!!!:!!!!", "v1:a:b:c"]) {
      expect(codeOf(() => vault.open(malformed, "ref-1")), malformed).toBe("open_failed");
    }
  });

  it("never includes secret material or the key in error messages", () => {
    const vault = createAtsCredentialVault({ env: { ATS_CREDENTIALS_KEY: KEY_HEX } });
    const secret = "do-not-leak-this-token";
    const sealed = vault.seal(secret, "ref");
    for (const run of [() => vault.seal(secret), () => vault.open(sealed, "wrong"), () => createAtsCredentialVault({ env: {} }).seal(secret)]) {
      try { run(); } catch (error) {
        const message = (error as Error).message;
        expect(message).toBe((error as AtsCredentialVaultError).code);
        expect(message).not.toContain(secret);
        expect(message).not.toContain(KEY_HEX);
        expect(message).not.toContain(sealed);
      }
    }
  });
});
