import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, statSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { verifyReviewerPassword } from "../server/_core/reviewerLogin";

// OPS-deploy-secrets-file (D-369): the deploy uploads its secrets with the Worker version itself,
// because Cloudflare refuses later secret edits (10215) while a branch preview is the newest version.
const script = new URL("./build-deploy-secrets.mjs", import.meta.url).pathname;
const SEEKER = `scrypt$${"a1".repeat(16)}$${"b2".repeat(32)}`;
const REFERRER = `scrypt$${"c3".repeat(16)}$${"d4".repeat(32)}`;
const BASE = { PATH: process.env.PATH ?? "" };

function run(env: Record<string, string>, validateOnly = false) {
  const dir = mkdtempSync(join(tmpdir(), "deploy-secrets-"));
  const out = join(dir, "secrets.json");
  const result = spawnSync(process.execPath, [script, validateOnly ? "--validate-reviewer-reset" : out], { cwd: dir, env: { ...BASE, ...env }, encoding: "utf8" });
  const body = existsSync(out) ? readFileSync(out, "utf8") : null;
  const mode = existsSync(out) ? statSync(out).mode & 0o777 : null;
  const files = readdirSync(dir);
  rmSync(dir, { recursive: true, force: true });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr, body, mode, files };
}

describe("build-deploy-secrets", () => {
  it("writes DATABASE_URL with an encoded password and both reviewer hashes, owner-only", () => {
    const r = run({ NEWDB_HOST: "db.example", NEWDB_USER: "app", NEWDB_PASSWORD: "p@ss/w:rd", REVIEWER_RESET: "true", REVIEWER_SEEKER_PASSWORD_HASH: SEEKER, REVIEWER_REFERRER_PASSWORD_HASH: REFERRER });
    expect(r.status).toBe(0);
    expect(JSON.parse(r.body ?? "")).toEqual({
      DATABASE_URL: "mysql://app:p%40ss%2Fw%3Ard@db.example:3306/skipwait",
      REVIEWER_SEEKER_PASSWORD_HASH: SEEKER,
      REVIEWER_REFERRER_PASSWORD_HASH: REFERRER,
    });
    expect(r.mode).toBe(0o600);
  });

  it("prints secret names but never a value", () => {
    const r = run({ NEWDB_HOST: "db.example", NEWDB_USER: "app", NEWDB_PASSWORD: "hunter2-secret", REVIEWER_RESET: "true", REVIEWER_SEEKER_PASSWORD_HASH: SEEKER, REVIEWER_REFERRER_PASSWORD_HASH: REFERRER });
    const printed = r.stdout + r.stderr;
    expect(printed).toContain("DATABASE_URL");
    expect(printed).toContain("REVIEWER_SEEKER_PASSWORD_HASH");
    expect(printed).not.toContain("hunter2-secret");
    expect(printed).not.toContain(SEEKER);
  });

  it("writes an empty object when nothing is supplied, so the deploy keeps every existing secret", () => {
    const r = run({});
    expect(r.status).toBe(0);
    expect(JSON.parse(r.body ?? "")).toEqual({});
  });

  it("refuses a partial database configuration and writes nothing", () => {
    const r = run({ NEWDB_PASSWORD: "x", NEWDB_HOST: "db.example" });
    expect(r.status).toBe(4);
    expect(r.body).toBeNull();
  });

  it.each([
    ["not a hash", "plaintext-password"],
    ["wrong scheme", `bcrypt$${"a1".repeat(16)}$${"b2".repeat(32)}`],
    ["short digest", `scrypt$${"a1".repeat(16)}$${"b2".repeat(31)}`],
    ["line break", `${SEEKER}\nEXTRA=1`],
  ])("refuses a reviewer hash that is %s and writes nothing", (_label, bad) => {
    const r = run({ REVIEWER_RESET: "true", REVIEWER_SEEKER_PASSWORD_HASH: SEEKER, REVIEWER_REFERRER_PASSWORD_HASH: bad });
    expect(r.status).toBe(3);
    expect(r.body).toBeNull();
    expect(r.stdout + r.stderr).not.toContain(bad);
  });

  it.each(["", "false"])("keeps current reviewer bindings on an ordinary deploy with reset=%s", reset => {
    const r = run({ REVIEWER_RESET: reset, REVIEWER_SEEKER_PASSWORD_HASH: SEEKER, REVIEWER_REFERRER_PASSWORD_HASH: REFERRER, NEWDB_HOST: "db.example", NEWDB_USER: "app", NEWDB_PASSWORD: "database-secret" });
    expect(r.status).toBe(0);
    expect(JSON.parse(r.body ?? "")).toEqual({ DATABASE_URL: "mysql://app:database-secret@db.example:3306/skipwait" });
    expect(r.stdout + r.stderr).not.toContain(SEEKER);
    expect(r.stdout + r.stderr).not.toContain(REFERRER);
  });

  it.each([
    {},
    { REVIEWER_SEEKER_PASSWORD_HASH: SEEKER },
    { REVIEWER_REFERRER_PASSWORD_HASH: REFERRER },
  ])("refuses an incomplete reset pair before writing a deployment file", pair => {
    const r = run({ REVIEWER_RESET: "true", ...pair });
    expect(r.status).toBe(3);
    expect(r.body).toBeNull();
    expect(r.files).toEqual([]);
    expect(r.stdout + r.stderr).not.toContain(SEEKER);
    expect(r.stdout + r.stderr).not.toContain(REFERRER);
  });

  it("preflights a complete reset without a file or database inputs", () => {
    const r = run({ REVIEWER_RESET: "true", REVIEWER_SEEKER_PASSWORD_HASH: SEEKER, REVIEWER_REFERRER_PASSWORD_HASH: REFERRER }, true);
    expect(r.status).toBe(0);
    expect(r.files).toEqual([]);
    expect(r.stdout + r.stderr).not.toContain(SEEKER);
    expect(r.stdout + r.stderr).not.toContain(REFERRER);
  });

  it.each([
    {},
    { REVIEWER_SEEKER_PASSWORD_HASH: SEEKER },
    { REVIEWER_SEEKER_PASSWORD_HASH: SEEKER, REVIEWER_REFERRER_PASSWORD_HASH: "malformed-secret" },
  ])("preflight refuses a missing, partial or malformed pair without files", pair => {
    const r = run({ REVIEWER_RESET: "true", ...pair }, true);
    expect(r.status).toBe(3);
    expect(r.files).toEqual([]);
    expect(r.stdout + r.stderr).not.toContain(SEEKER);
    expect(r.stdout + r.stderr).not.toContain("malformed-secret");
  });

  it("rejects a reset option other than an exact boolean string without reflecting it", () => {
    const r = run({ REVIEWER_RESET: "invalid-sensitive-value", REVIEWER_SEEKER_PASSWORD_HASH: SEEKER, REVIEWER_REFERRER_PASSWORD_HASH: REFERRER });
    expect(r.status).toBe(3);
    expect(r.files).toEqual([]);
    expect(r.stdout + r.stderr).not.toContain("invalid-sensitive-value");
  });

  it("refuses without an output path", () => {
    const result = spawnSync(process.execPath, [script], { env: BASE, encoding: "utf8" });
    expect(result.status).toBe(2);
  });

  // OPS-reviewer-plaintext-reset (D-373 (3)): one plaintext secret pair serves the release and the signed-in QA runner.
  describe("plaintext reviewer secrets", () => {
    const SEEKER_PLAIN = "seeker-synthetic-pass-0001";
    const REFERRER_PLAIN = "referrer-synthetic-pass-0002";
    const plain = { REVIEWER_RESET: "true", REVIEWER_SEEKER_PASSWORD: SEEKER_PLAIN, REVIEWER_REFERRER_PASSWORD: REFERRER_PLAIN };
    const neverPrinted = (r: { stdout: string; stderr: string }, ...values: string[]) => {
      for (const value of values) expect(r.stdout + r.stderr).not.toContain(value);
    };

    it("derives both hashes in the runner, in the format the live sign-in verifies", () => {
      const r = run(plain);
      expect(r.status).toBe(0);
      const body = JSON.parse(r.body ?? "");
      expect(Object.keys(body).sort()).toEqual(["REVIEWER_REFERRER_PASSWORD_HASH", "REVIEWER_SEEKER_PASSWORD_HASH"]);
      expect(body.REVIEWER_SEEKER_PASSWORD_HASH).toMatch(/^scrypt\$[0-9a-f]{32}\$[0-9a-f]{64}$/);
      expect(verifyReviewerPassword(SEEKER_PLAIN, body.REVIEWER_SEEKER_PASSWORD_HASH)).toBe(true);
      expect(verifyReviewerPassword(REFERRER_PLAIN, body.REVIEWER_REFERRER_PASSWORD_HASH)).toBe(true);
      expect(verifyReviewerPassword(REFERRER_PLAIN, body.REVIEWER_SEEKER_PASSWORD_HASH)).toBe(false);
      expect(r.mode).toBe(0o600);
      expect(r.stdout).toContain("REVIEWER_SEEKER_PASSWORD_HASH");
      neverPrinted(r, SEEKER_PLAIN, REFERRER_PLAIN, body.REVIEWER_SEEKER_PASSWORD_HASH, body.REVIEWER_REFERRER_PASSWORD_HASH);
    });

    it("prefers the plaintext pair over stored hashes, and uses a fresh salt each time", () => {
      const a = JSON.parse(run({ ...plain, REVIEWER_SEEKER_PASSWORD_HASH: SEEKER, REVIEWER_REFERRER_PASSWORD_HASH: REFERRER }).body ?? "");
      const b = JSON.parse(run(plain).body ?? "");
      expect(a.REVIEWER_SEEKER_PASSWORD_HASH).not.toBe(SEEKER);
      expect(verifyReviewerPassword(SEEKER_PLAIN, a.REVIEWER_SEEKER_PASSWORD_HASH)).toBe(true);
      expect(a.REVIEWER_SEEKER_PASSWORD_HASH).not.toBe(b.REVIEWER_SEEKER_PASSWORD_HASH);
    });

    it("keeps the stored-hash path when neither plaintext value is set", () => {
      const r = run({ REVIEWER_RESET: "true", REVIEWER_SEEKER_PASSWORD_HASH: SEEKER, REVIEWER_REFERRER_PASSWORD_HASH: REFERRER });
      expect(r.status).toBe(0);
      expect(JSON.parse(r.body ?? "")).toEqual({ REVIEWER_SEEKER_PASSWORD_HASH: SEEKER, REVIEWER_REFERRER_PASSWORD_HASH: REFERRER });
    });

    it.each([
      ["REVIEWER_REFERRER_PASSWORD", { REVIEWER_SEEKER_PASSWORD: SEEKER_PLAIN }],
      ["REVIEWER_SEEKER_PASSWORD", { REVIEWER_REFERRER_PASSWORD: REFERRER_PLAIN }],
    ])("refuses a single plaintext value, naming the missing %s, before any file", (missing, one) => {
      for (const validateOnly of [false, true]) {
        const r = run({ REVIEWER_RESET: "true", REVIEWER_SEEKER_PASSWORD_HASH: SEEKER, REVIEWER_REFERRER_PASSWORD_HASH: REFERRER, ...one }, validateOnly);
        expect(r.status).toBe(3);
        expect(r.files).toEqual([]);
        expect(r.stderr).toContain(missing);
        neverPrinted(r, SEEKER_PLAIN, REFERRER_PLAIN, SEEKER, REFERRER);
      }
    });

    it.each([
      ["REVIEWER_SEEKER_PASSWORD", { REVIEWER_SEEKER_PASSWORD: "short-pass-15ch" }],
      ["REVIEWER_REFERRER_PASSWORD", { REVIEWER_REFERRER_PASSWORD: "referrer-two\nlines-here" }],
    ])("refuses a short or multi-line %s without printing it", (name, bad) => {
      for (const validateOnly of [false, true]) {
        const r = run({ ...plain, ...bad }, validateOnly);
        expect(r.status).toBe(3);
        expect(r.files).toEqual([]);
        expect(r.stderr).toContain(name);
        neverPrinted(r, ...Object.values(bad), SEEKER_PLAIN, REFERRER_PLAIN);
      }
    });

    it("preflights a complete plaintext pair without a file", () => {
      const r = run(plain, true);
      expect(r.status).toBe(0);
      expect(r.files).toEqual([]);
      neverPrinted(r, SEEKER_PLAIN, REFERRER_PLAIN);
    });

    it.each(["", "false"])("ignores plaintext values on an ordinary deploy with reset=%s", reset => {
      const r = run({ ...plain, REVIEWER_RESET: reset });
      expect(r.status).toBe(0);
      expect(JSON.parse(r.body ?? "")).toEqual({});
      neverPrinted(r, SEEKER_PLAIN, REFERRER_PLAIN);
    });

    describe("optional employer password", () => {
      const employerPassword = "employer-synthetic-pass-0003";

      it.each([plain, { REVIEWER_RESET: "true", REVIEWER_SEEKER_PASSWORD_HASH: SEEKER, REVIEWER_REFERRER_PASSWORD_HASH: REFERRER }])("derives a private employer hash alongside either supported reset pair", pair => {
        const r = run({ ...pair, REVIEWER_EMPLOYER_PASSWORD: employerPassword });
        expect(r.status).toBe(0);
        const body = JSON.parse(r.body ?? "");
        expect(body.REVIEWER_EMPLOYER_PASSWORD_HASH).toMatch(/^scrypt\$[0-9a-f]{32}\$[0-9a-f]{64}$/);
        expect(verifyReviewerPassword(employerPassword, body.REVIEWER_EMPLOYER_PASSWORD_HASH)).toBe(true);
        expect(verifyReviewerPassword("wrong-employer-password", body.REVIEWER_EMPLOYER_PASSWORD_HASH)).toBe(false);
        expect(r.mode).toBe(0o600);
        expect(body).not.toHaveProperty("REVIEWER_EMPLOYER_PASSWORD");
        neverPrinted(r, employerPassword, body.REVIEWER_EMPLOYER_PASSWORD_HASH);
      });

      it.each(["short-password", "employer-password\nsecond-line", "employer-password\rsecond-line"])("refuses invalid employer material before a file or preflight succeeds", bad => {
        for (const validateOnly of [false, true]) {
          const r = run({ ...plain, REVIEWER_EMPLOYER_PASSWORD: bad }, validateOnly);
          expect(r.status).toBe(3);
          expect(r.files).toEqual([]);
          expect(r.stderr).toContain("REVIEWER_EMPLOYER_PASSWORD");
          neverPrinted(r, bad, SEEKER_PLAIN, REFERRER_PLAIN);
        }
      });

      it("keeps an existing employer binding untouched when the optional password is empty", () => {
        const r = run({ REVIEWER_RESET: "true", REVIEWER_SEEKER_PASSWORD_HASH: SEEKER, REVIEWER_REFERRER_PASSWORD_HASH: REFERRER, REVIEWER_EMPLOYER_PASSWORD: "", REVIEWER_EMPLOYER_PASSWORD_HASH: "existing-employer-binding" });
        expect(r.status).toBe(0);
        expect(JSON.parse(r.body ?? "")).toEqual({ REVIEWER_SEEKER_PASSWORD_HASH: SEEKER, REVIEWER_REFERRER_PASSWORD_HASH: REFERRER });
        neverPrinted(r, "existing-employer-binding");
      });

      it.each(["", "false"])("does not rotate the employer binding on an ordinary deploy with reset=%s", reset => {
        const r = run({ ...plain, REVIEWER_RESET: reset, REVIEWER_EMPLOYER_PASSWORD: "short" });
        expect(r.status).toBe(0);
        expect(JSON.parse(r.body ?? "")).toEqual({});
        neverPrinted(r, "short", SEEKER_PLAIN, REFERRER_PLAIN);
      });
    });

    describe("optional suspended demo password (D-1141)", () => {
      const suspendedPassword = "suspended-synthetic-pass-0004";

      it("derives the suspended identity's hash when the plaintext is present", () => {
        const r = run({ ...plain, REVIEWER_SUSPENDED_PASSWORD: suspendedPassword });
        expect(r.status).toBe(0);
        const body = JSON.parse(r.body ?? "");
        expect(body.REVIEWER_SUSPENDED_PASSWORD_HASH).toMatch(/^scrypt\$[0-9a-f]{32}\$[0-9a-f]{64}$/);
        expect(verifyReviewerPassword(suspendedPassword, body.REVIEWER_SUSPENDED_PASSWORD_HASH)).toBe(true);
        expect(verifyReviewerPassword("wrong-suspended-password", body.REVIEWER_SUSPENDED_PASSWORD_HASH)).toBe(false);
        expect(body).not.toHaveProperty("REVIEWER_SUSPENDED_PASSWORD");
        neverPrinted(r, suspendedPassword, body.REVIEWER_SUSPENDED_PASSWORD_HASH);
      });

      it("keeps the existing suspended binding when the optional password is absent", () => {
        const r = run({ ...plain });
        expect(r.status).toBe(0);
        expect(JSON.parse(r.body ?? "")).not.toHaveProperty("REVIEWER_SUSPENDED_PASSWORD_HASH");
      });

      it("refuses short suspended material before a file or preflight succeeds", () => {
        for (const validateOnly of [false, true]) {
          const r = run({ ...plain, REVIEWER_SUSPENDED_PASSWORD: "short" }, validateOnly);
          expect(r.status).toBe(3);
          expect(r.files).toEqual([]);
          expect(r.stderr).toContain("REVIEWER_SUSPENDED_PASSWORD");
        }
      });
    });

    // QA-admin-demo-access (D-542, owner Dec 17 2026): the protected reset derives the hash of the
    // owner's REVIEWER_ADMIN_PASSWORD secret for the fixed admin@reviewer.skipwait.me demo. Without the
    // secret the existing binding stays and the demo refuses; the plaintext is never printed.
    describe("optional admin demo password", () => {
      const adminPassword = "admin-synthetic-pass-0004";

      it("derives a private admin hash alongside the reset pair", () => {
        const r = run({ ...plain, REVIEWER_ADMIN_PASSWORD: adminPassword });
        expect(r.status).toBe(0);
        const body = JSON.parse(r.body ?? "");
        expect(Object.keys(body).sort()).toEqual(["REVIEWER_ADMIN_PASSWORD_HASH", "REVIEWER_REFERRER_PASSWORD_HASH", "REVIEWER_SEEKER_PASSWORD_HASH"]);
        expect(body.REVIEWER_ADMIN_PASSWORD_HASH).toMatch(/^scrypt\$[0-9a-f]{32}\$[0-9a-f]{64}$/);
        expect(verifyReviewerPassword(adminPassword, body.REVIEWER_ADMIN_PASSWORD_HASH)).toBe(true);
        expect(verifyReviewerPassword("wrong-admin-password", body.REVIEWER_ADMIN_PASSWORD_HASH)).toBe(false);
        expect(r.mode).toBe(0o600);
        expect(r.stdout).toContain("REVIEWER_ADMIN_PASSWORD_HASH");
        neverPrinted(r, adminPassword, body.REVIEWER_ADMIN_PASSWORD_HASH);
      });

      it("derives the admin hash on the stored-hash reset path too", () => {
        const r = run({ REVIEWER_RESET: "true", REVIEWER_SEEKER_PASSWORD_HASH: SEEKER, REVIEWER_REFERRER_PASSWORD_HASH: REFERRER, REVIEWER_ADMIN_PASSWORD: adminPassword });
        expect(r.status).toBe(0);
        const body = JSON.parse(r.body ?? "");
        expect(verifyReviewerPassword(adminPassword, body.REVIEWER_ADMIN_PASSWORD_HASH)).toBe(true);
      });

      it.each(["short-admin-pw", "admin-password\nsecond-line", "admin-password\rsecond-line"])("refuses invalid admin material before a file or preflight succeeds", bad => {
        for (const validateOnly of [false, true]) {
          const r = run({ ...plain, REVIEWER_ADMIN_PASSWORD: bad }, validateOnly);
          expect(r.status).toBe(3);
          expect(r.files).toEqual([]);
          expect(r.stderr).toContain("REVIEWER_ADMIN_PASSWORD");
          neverPrinted(r, bad, SEEKER_PLAIN, REFERRER_PLAIN);
        }
      });

      it("keeps an existing admin binding untouched when the password is empty", () => {
        const r = run({ REVIEWER_RESET: "true", REVIEWER_SEEKER_PASSWORD_HASH: SEEKER, REVIEWER_REFERRER_PASSWORD_HASH: REFERRER, REVIEWER_ADMIN_PASSWORD: "", REVIEWER_ADMIN_PASSWORD_HASH: "existing-admin-binding" });
        expect(r.status).toBe(0);
        expect(JSON.parse(r.body ?? "")).toEqual({ REVIEWER_SEEKER_PASSWORD_HASH: SEEKER, REVIEWER_REFERRER_PASSWORD_HASH: REFERRER });
        neverPrinted(r, "existing-admin-binding");
      });

      it.each(["", "false"])("does not rotate the admin binding on an ordinary deploy with reset=%s", reset => {
        const r = run({ ...plain, REVIEWER_RESET: reset, REVIEWER_ADMIN_PASSWORD: adminPassword });
        expect(r.status).toBe(0);
        expect(JSON.parse(r.body ?? "")).toEqual({});
        neverPrinted(r, adminPassword, SEEKER_PLAIN, REFERRER_PLAIN);
      });
    });
  });
});

// PUSH-vapid-transport: the VAPID pair and the endpoint encryption key ride the release with the Worker
// version. A deploy that does not carry them must leave the existing bindings alone, so a blank value is
// omitted rather than uploaded empty.
describe("build-deploy-secrets push transport keys", () => {
  const PUBLIC = "B".repeat(87);
  const PRIVATE = "c".repeat(43);
  const ENCRYPTION = "d".repeat(43);

  it("uploads all three when the release carries them, and prints only their names", () => {
    const r = run({ PUSH_VAPID_PUBLIC_KEY: PUBLIC, PUSH_VAPID_PRIVATE_KEY: PRIVATE, PUSH_ENDPOINT_ENCRYPTION_KEY: ENCRYPTION });
    expect(r.status).toBe(0);
    expect(JSON.parse(r.body ?? "")).toEqual({
      PUSH_VAPID_PUBLIC_KEY: PUBLIC, PUSH_VAPID_PRIVATE_KEY: PRIVATE, PUSH_ENDPOINT_ENCRYPTION_KEY: ENCRYPTION,
    });
    expect(r.stdout).toContain("PUSH_VAPID_PUBLIC_KEY");
    expect(r.stdout + r.stderr).not.toContain(PUBLIC);
    expect(r.stdout + r.stderr).not.toContain(PRIVATE);
    expect(r.stdout + r.stderr).not.toContain(ENCRYPTION);
  });

  it("omits blank values so a deploy without them keeps the existing Worker bindings", () => {
    const r = run({ PUSH_VAPID_PUBLIC_KEY: "", PUSH_VAPID_PRIVATE_KEY: "  ", PUSH_ENDPOINT_ENCRYPTION_KEY: "" });
    expect(r.status).toBe(0);
    expect(JSON.parse(r.body ?? "")).toEqual({});
  });
});

// QA-sandbox-email-transport (D-516/D-482): the protected Testmail namespace is server routing configuration;
// the API key is Actions-only and is never uploaded with the Worker.
describe("build-deploy-secrets Testmail namespace (D-516)", () => {
  it("uploads the valid namespace and never the Actions-only Testmail API key", () => {
    const r = run({ TESTMAIL_NAMESPACE: "skipwaitqa", TESTMAIL_API_KEY: "tm-secret-key-value" });
    expect(r.status).toBe(0);
    expect(JSON.parse(r.body ?? "")).toEqual({ TESTMAIL_NAMESPACE: "skipwaitqa" });
    expect(r.body).not.toContain("TESTMAIL_API_KEY");
    expect(r.stdout + r.stderr).not.toContain("skipwaitqa");
    expect(r.stdout + r.stderr).not.toContain("tm-secret-key-value");
  });

  it("omits a blank namespace so the existing binding stays", () => {
    const r = run({ TESTMAIL_NAMESPACE: "" });
    expect(r.status).toBe(0);
    expect(JSON.parse(r.body ?? "")).toEqual({});
  });

  it.each(["SkipWaitQA", "skipwait.qa", "skipwait-qa", "ab", "a".repeat(49), "ns\r\nX: y", " ", "ns tag"])(
    "refuses the invalid namespace %j without writing a file or printing it", bad => {
      const r = run({ TESTMAIL_NAMESPACE: bad });
      expect(r.status).toBe(3);
      expect(r.files).toEqual([]);
      expect(r.stderr).toContain("TESTMAIL_NAMESPACE");
      if (bad.trim().length > 1) expect(r.stdout + r.stderr).not.toContain(bad);
    });
});
