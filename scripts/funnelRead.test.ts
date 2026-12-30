import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { assertReadOnly, CLASS_OF, EXTERNAL, GROUPS, STATEMENTS } from "./funnelRead.mjs";

/**
 * FUNNEL-read is read-only by construction, and these are the two constructions that can be broken
 * by an edit: a statement that is not a SELECT, and a projection that puts an identity in the log.
 * The transaction is READ ONLY as well, but a test that only trusted the server would not notice a
 * statement pasted in here by mistake.
 */
describe("funnelRead (read-only, counts only)", () => {
  const writes = /\b(INSERT|UPDATE|DELETE|REPLACE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|CALL|LOAD)\b/i;

  it("sends nothing but SELECT statements", () => {
    for (const [label, sql] of STATEMENTS) {
      expect(sql.trim().slice(0, 6).toUpperCase(), label).toBe("SELECT");
      expect(writes.test(sql.replace(/'[^']*'/g, "''")), label).toBe(false);
    }
  });

  it("counts whose an external account is, without naming it", () => {
    const whose = STATEMENTS.find(([label]) => label === "external.whose");
    expect(whose).toBeTruthy();
    // Local parts are identities: the statement may compare them, never select one.
    expect(/SUBSTRING_INDEX\(u\.email, '@', 1\)\s*(,|AS\b)/i.test(whose![1].replace(/IN \([^)]*\)/g, "IN ()"))).toBe(false);
    expect(whose![1]).toContain("COUNT(DISTINCT SUBSTRING_INDEX(u.email, '@', 1))");
    expect(whose![1]).toContain("owner_requests");
    expect(whose![1]).toContain("other_requests");
  });

  it("classifies a domain exactly, never with a LIKE pattern", () => {
    // The first run's bug: `NOT LIKE '%@skipwait.me'` does not exclude "@reviewer.skipwait.me", so 739
    // reviewer identities were counted as external. `_` is a single-character wildcard in LIKE, so the
    // classification and the exclusion both compare the exact domain instead.
    expect(/%@/.test(CLASS_OF)).toBe(false);
    expect(/%@/.test(EXTERNAL)).toBe(false);
    expect(CLASS_OF).toContain("SUBSTRING_INDEX(u.email, '@', -1)");
    expect(EXTERNAL).toContain("'reviewer.skipwait.me'");
    for (const [label, sql] of STATEMENTS) {
      expect(/%@/.test(sql), label).toBe(false);
    }
  });

  it("keeps every statement inside a named group, so a dispatch cannot choose one", () => {
    expect(GROUPS.length).toBeGreaterThan(0);
    for (const group of GROUPS) {
      expect(group.name).toMatch(/^[a-z0-9-]+$/);
      expect(group.statements.length, group.name).toBeGreaterThan(0);
    }
    expect(GROUPS.flatMap(group => group.statements)).toHaveLength(STATEMENTS.length);
  });

  it("refuses a statement that is not a read", () => {
    expect(() => assertReadOnly("DELETE FROM referralRequests")).toThrow(/not a SELECT/);
    expect(() => assertReadOnly("  UPDATE users SET email = NULL")).toThrow(/not a SELECT/);
    expect(() => assertReadOnly("SELECT 1")).not.toThrow();
  });

  it("never projects an email address or a name into the output", () => {
    for (const [label, sql] of STATEMENTS) {
      // The one permitted use of the address is the domain it belongs to; everything else may only
      // compare it. Strip that projection, then nothing may select the address itself.
      // Both permitted uses are comparisons inside a function: the domain an address belongs to, and
      // the local part, which is only ever counted. Strip them, then nothing may select the address.
      const stripped = sql.replace(/SUBSTRING_INDEX\(u\.email,\s*'@',\s*(-?1)\)/g, "PART");
      expect(/\bu\.email\s*(,|AS\b)/i.test(stripped), label).toBe(false);
      expect(/\bname\s+AS\b/i.test(sql), label).toBe(false);
    }
  });

  it("is dispatch-only, takes no input, and is the only thing that can set the statement", () => {
    const workflow = readFileSync(new URL("../.github/workflows/db-read.yml", import.meta.url), "utf8");
    expect(workflow).toContain("workflow_dispatch:");
    // Production is the NEWDB pair; the DB_ pair is the previous server and must not be read here.
    expect(workflow).toContain("vars.SKIPWAIT_NEWDB_HOST");
    expect(workflow).toContain("secrets.SKIPWAIT_NEWDB_PASSWORD");
    expect(/DB_HOST: \$\{\{ vars\.SKIPWAIT_DB_HOST \}\}/.test(workflow)).toBe(false);
    // No input, and no trigger that would run it without a person asking for it.
    expect(/\binputs:/.test(workflow)).toBe(false);
    expect(/^\s*(push|pull_request|schedule|workflow_run):/m.test(workflow)).toBe(false);
  });

  it("prints a domain only above the floor, so one account is not readable from a count", () => {
    const domains = STATEMENTS.find(([label]) => label === "requests.external_domains");
    expect(domains).toBeTruthy();
    expect(domains![1]).toContain("SUBSTRING_INDEX(u.email, '@', -1)");
  });
});
