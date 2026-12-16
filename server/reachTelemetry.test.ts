// REACH-backend (D-429): discovery proofs, daily searcher hashes and the measurement actor rule.
import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { classifyReachActor, createReachSigner, createReachWitnessIssuer, hasSuppliedSession, ReachSigningUnavailableError, withReachWitnesses } from "./reachTelemetry";

const ROOT = "test-root-secret";
const now = new Date("2026-12-01T12:00:00.000Z");
const later = (ms: number) => new Date(now.getTime() + ms);
const HOUR = 3_600_000;

/** Forges a witness with the real derived key, to prove the checks beyond the signature. */
function forge(payload: unknown, root = ROOT): string {
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const key = createHmac("sha256", root).update("reach/v1/witness").digest();
  return `${encoded}.${createHmac("sha256", key).update(encoded).digest("hex")}`;
}

describe("discovery witnesses", () => {
  const signer = createReachSigner(ROOT);
  const witness = signer.witness("acme.com", now) ?? "";

  it("refuses to exist without the server signing root", () => {
    expect(() => createReachSigner("")).toThrow(ReachSigningUnavailableError);
  });

  it("signs only version, purpose, domain and a one-hour expiry", () => {
    expect(witness).toMatch(/^[A-Za-z0-9_-]+\.[a-f0-9]{64}$/);
    const payload = JSON.parse(Buffer.from(witness.split(".")[0] ?? "", "base64url").toString("utf8"));
    expect(payload).toEqual({ version: 1, purpose: "reach/company-resolution", domain: "acme.com", expiresAt: "2026-12-01T13:00:00.000Z" });
  });

  it("verifies the exact picked domain within its lifetime", () => {
    expect(signer.verifyWitness(witness, "acme.com", now)).toBe("valid");
    expect(signer.verifyWitness(witness, "acme.com", later(HOUR - 1))).toBe("valid");
  });

  it("treats an expired proof as a skipped measurement, not a forgery", () => {
    expect(signer.verifyWitness(witness, "acme.com", later(HOUR))).toBe("expired");
    expect(signer.verifyWitness(witness, "acme.com", later(5 * HOUR))).toBe("expired");
  });

  it.each([
    ["another domain", () => signer.verifyWitness(witness, "acme.io", now)],
    ["a subdomain", () => signer.verifyWitness(witness, "careers.acme.com", now)],
    ["another root", () => createReachSigner("other-root").verifyWitness(witness, "acme.com", now)],
    ["a flipped signature", () => signer.verifyWitness(`${witness.slice(0, -1)}${witness.endsWith("0") ? "1" : "0"}`, "acme.com", now)],
    ["a swapped payload", () => signer.verifyWitness(`${signer.witness("acme.io", now)?.split(".")[0]}.${witness.split(".")[1]}`, "acme.com", now)],
    ["a login-purpose payload", () => signer.verifyWitness(forge({ version: 1, purpose: "login", domain: "acme.com", expiresAt: "2026-12-01T13:00:00.000Z" }), "acme.com", now)],
    ["a version 2 payload", () => signer.verifyWitness(forge({ version: 2, purpose: "reach/company-resolution", domain: "acme.com", expiresAt: "2026-12-01T13:00:00.000Z" }), "acme.com", now)],
    ["a payload carrying a query", () => signer.verifyWitness(forge({ version: 1, purpose: "reach/company-resolution", domain: "acme.com", expiresAt: "2026-12-01T13:00:00.000Z", query: "private canary" }), "acme.com", now)],
    ["an overlong lifetime", () => signer.verifyWitness(forge({ version: 1, purpose: "reach/company-resolution", domain: "acme.com", expiresAt: "2026-12-01T13:00:00.001Z" }), "acme.com", now)],
    ["a non-JSON payload", () => signer.verifyWitness(forge("not an object"), "acme.com", now)],
    ["a malformed string", () => signer.verifyWitness("payload.signature", "acme.com", now)],
  ])("rejects %s", (_label, check) => {
    expect(check()).toBe("invalid");
  });

  it.each(["gmail.com", "ACME.COM", "localhost", "127.0.0.1", "acme.com:443"])("never signs a non-canonical or forbidden domain %s", domain => {
    expect(signer.witness(domain, now)).toBeUndefined();
  });
});

describe("daily searcher hashes", () => {
  const signer = createReachSigner(ROOT);
  it("is one opaque digest per person per UTC day and key", () => {
    const hash = signer.searcherHash("2026-12-01", "42");
    expect(hash).toMatch(/^[a-f0-9]{64}$/);
    expect(hash).toBe(signer.searcherHash("2026-12-01", "42"));
    expect(hash).not.toBe(signer.searcherHash("2026-12-02", "42"));
    expect(hash).not.toBe(signer.searcherHash("2026-12-01", "43"));
    expect(hash).not.toBe(createReachSigner("other-root").searcherHash("2026-12-01", "42"));
    expect(hash).not.toContain("42");
    expect(hash).toBe(createHmac("sha256", createHmac("sha256", ROOT).update("reach/v1/day/2026-12-01").digest()).update("person/42").digest("hex"));
  });
  it("names the signing key with a non-person epoch that changes with the root", () => {
    expect(signer.keyEpoch).toMatch(/^[a-f0-9]{64}$/);
    expect(signer.keyEpoch).toBe(createReachSigner(ROOT).keyEpoch);
    expect(signer.keyEpoch).not.toBe(createReachSigner("rotated").keyEpoch);
    expect(signer.keyEpoch).not.toBe(signer.searcherHash("2026-12-01", "42"));
  });
});

describe("witness issuance on search answers", () => {
  const candidates = [{ name: "Acme", domain: "acme.com", source: "wikidata" as const }];
  it("leaves answers byte-identical while collection is off or unsigned", () => {
    expect(withReachWitnesses(candidates, undefined)).toBe(candidates);
    const off = createReachWitnessIssuer({ enabled: () => false, root: () => ROOT, now: () => now });
    expect(JSON.stringify(withReachWitnesses(candidates, off))).toBe(JSON.stringify(candidates));
    const missingRoot = createReachWitnessIssuer({ enabled: () => true, root: () => "", now: () => now });
    expect(withReachWitnesses(candidates, missingRoot)).toEqual(candidates);
  });
  it("adds a verifiable witness to server-returned candidates when on", () => {
    const issue = createReachWitnessIssuer({ enabled: () => true, root: () => ROOT, now: () => now });
    const [decorated] = withReachWitnesses(candidates, issue) as Array<{ domain: string; reachWitness?: string }>;
    expect(createReachSigner(ROOT).verifyWitness(decorated?.reachWitness ?? "", "acme.com", now)).toBe("valid");
  });
});

describe("measurement actor", () => {
  const operator = ["skipwait.me"];
  const person = (over: Record<string, unknown> = {}) => ({ account: { id: 7, role: "user" as const, email: "seeker@example.com", canonicalPersonId: 42, ...over } });
  it("keeps signed-out traffic anonymous, with no pseudo-person", () => {
    expect(classifyReachActor(undefined, false, operator)).toEqual({ kind: "anonymous" });
  });
  it("never downgrades a supplied but unresolved session to anonymous", () => {
    expect(classifyReachActor(undefined, true, operator)).toEqual({ kind: "excluded" });
  });
  it.each([
    ["an administrator", person({ role: "admin" })],
    ["the sandbox seeker", person({ email: "seeker@reviewer.skipwait.me" })],
    ["the sandbox referrer alias", { ...person(), emailAddresses: [{ emailAddress: "referrer@reviewer.skipwait.me" }] }],
    ["an operator-domain account", person({ email: "ops@skipwait.me" })],
  ])("excludes %s", (_label, identity) => {
    expect(classifyReachActor(identity, true, operator)).toEqual({ kind: "excluded" });
  });
  it("keys a signed-in person by canonical person, else by account", () => {
    expect(classifyReachActor(person(), true, operator)).toEqual({ kind: "person", personKey: "42" });
    expect(classifyReachActor(person({ canonicalPersonId: null }), true, operator)).toEqual({ kind: "person", personKey: "account:7" });
  });
  it("detects a supplied session cookie or bearer only", () => {
    const req = (headers: Record<string, string>) => ({ headers });
    expect(hasSuppliedSession(req({}))).toBe(false);
    expect(hasSuppliedSession(req({ cookie: "theme=dark; consent=all" }))).toBe(false);
    expect(hasSuppliedSession(req({ cookie: "theme=dark; app_session_id=abc" }))).toBe(true);
    expect(hasSuppliedSession(req({ authorization: "Bearer x.y.z" }))).toBe(true);
  });
});
