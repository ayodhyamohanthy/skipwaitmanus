import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { decisionIdViolations, decisionRows } from "./decision-id-check.mjs";
import { decisionFileName, decisionIdFromFileName, decisionIdDigits, nextDecisionId } from "./nextTaskCore.mjs";

// PROCESS-id-check (D-166, docs/plans/PROCESS-gates.md): a decision ID or a deploy migration
// number never lands twice. D-155/D-156 collided twice and 0108 three times on Oct 23.
const HEADER = "| ID | Date | Decision |\n|---|---|---|\n";
const row = (id: string, text: string) => `| ${id} | 2026-10-30 | ${text} |`;
const register = (...rows: string[]) => `# Decisions\n\n${HEADER}${rows.join("\n")}\n`;

const D1 = row("D-001", "**The first decision.**");
const D2 = row("D-002", "**The second decision.**");
const D3 = row("D-003", "**A third decision landed on main, long enough that its first hundred and twenty characters end inside the text.** Detail.");
const D3_OTHER = row("D-003", "**A different third decision on this branch.**");

const MAIN_MIGRATIONS = ["drizzle/deploy/0001_init.sql", "drizzle/deploy/0002_users.sql"];

const check = (over: Partial<Parameters<typeof decisionIdViolations>[0]> = {}) => decisionIdViolations({
  base: register(D1, D2),
  main: register(D1, D2),
  head: register(D1, D2),
  baseMigrations: MAIN_MIGRATIONS,
  mainMigrations: MAIN_MIGRATIONS,
  headMigrations: MAIN_MIGRATIONS,
  ...over,
});

describe("PROCESS-id-check", () => {
  it("reads only the IDs that open a table row", () => {
    const text = register(D1, D2) + "\nSee D-003 in prose, and | not D-004 | mid-line.\n";
    expect(decisionRows(text).map(r => r.id)).toEqual(["D-001", "D-002"]);
  });

  it("passes a clean addition of the next ID", () => {
    expect(check({ head: register(D1, D2, D3) })).toEqual([]);
  });

  it("fails when the head has an ID twice, and names the next free ID on main", () => {
    const violations = check({ head: register(D1, D2, row("D-002", "**A second D-002.**")) });
    expect(violations).toHaveLength(1);
    expect(violations[0]).toContain("D-002");
    expect(violations[0]).toContain("D-003");
  });

  it("fails on a collision: an ID the branch adds is already on main with different text", () => {
    const violations = check({ main: register(D1, D2, D3), head: register(D1, D2, D3_OTHER) });
    expect(violations).toHaveLength(1);
    expect(violations[0]).toContain("D-003");
    expect(violations[0]).toContain("D-004");
  });

  it("names the true next free ID when the register runs past 2^53 (D-7663)", () => {
    // Number("5000000000000000000001") === Number("5000000000000000000000"): the old next-id message read D-5e+21.
    const big = row("D-5000000000000000000001", "**A big decision on main.**");
    const bigOther = row("D-5000000000000000000001", "**A different big decision on this branch.**");
    const violations = check({ main: register(D1, D2, big), head: register(D1, D2, bigOther) });
    expect(violations).toHaveLength(1);
    expect(violations[0]).toContain("D-5000000000000000000001");
    expect(violations[0]).toContain("D-5000000000000000000002");
  });

  it("passes the same row merged twice (same first 120 characters on main and the head)", () => {
    const sameStart = `${D3.slice(0, 120)} a later wording past the first 120 characters, which may differ. |`;
    expect(check({ main: register(D1, D2, D3), head: register(D1, D2, sameStart) })).toEqual([]);
  });

  it("does not treat an edit of an existing decision as a collision", () => {
    const edited = row("D-002", "**The second decision, amended.**");
    expect(check({ main: register(D1, D2, D3), head: register(D1, edited) })).toEqual([]);
  });

  it("passes a new migration with the next free number", () => {
    expect(check({ headMigrations: [...MAIN_MIGRATIONS, "drizzle/deploy/0003_asks.sql"] })).toEqual([]);
  });

  it("fails a new migration whose number main already uses, and names the next free number", () => {
    const violations = check({
      mainMigrations: [...MAIN_MIGRATIONS, "drizzle/deploy/0003_credits.sql"],
      headMigrations: [...MAIN_MIGRATIONS, "drizzle/deploy/0003_asks.sql"],
    });
    expect(violations).toHaveLength(1);
    expect(violations[0]).toContain("0003");
    expect(violations[0]).toContain("0004");
  });

  it("passes the same migration file already landed on main", () => {
    const landed = [...MAIN_MIGRATIONS, "drizzle/deploy/0003_asks.sql"];
    expect(check({ mainMigrations: landed, headMigrations: landed })).toEqual([]);
  });

  it("fails a landing branch that still carries a D-PENDING decision file, and names the assigner", () => {
    const violations = check({ headPendingFiles: ["docs/decisions/D-PENDING-alpha.md"] });
    expect(violations).toHaveLength(1);
    expect(violations[0]).toContain("docs/decisions/D-PENDING-alpha.md");
    expect(violations[0]).toContain("node scripts/decision-id-assign.mjs");
    expect(violations[0]).toContain("never chosen by hand");
  });

  it("passes a branch with no placeholder and ignores a path that only looks like one", () => {
    expect(check({ headPendingFiles: [] })).toEqual([]);
    expect(check({ headPendingFiles: ["docs/decisions/D-PENDING-notes.md.bak", "docs/plans/D-PENDING-alpha.md"] })).toEqual([]);
  });

  it("main's own register and deploy migrations have no duplicates today", () => {
    // PROCESS-id-assign: main's register is read as committed on origin/main, not from the working tree, so a
    // branch may carry an unassigned D-PENDING row while main may not.
    const committed = (() => {
      try {
        return execFileSync("git", ["show", "origin/main:docs/DECISIONS.md"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
      } catch {
        return readFileSync("docs/DECISIONS.md", "utf8");
      }
    })();
    // A branch may carry an unassigned D-PENDING row; main may not, and `decisions:check` is the gate for that.
    const text = committed.split("\n").filter(line => !/^\| D-PENDING \|/.test(line)).join("\n");
    const migrations = readdirSync("drizzle/deploy").map(name => `drizzle/deploy/${name}`);
    expect(decisionRows(text).length).toBeGreaterThan(100);
    expect(decisionIdViolations({ base: text, main: text, head: text, baseMigrations: migrations, mainMigrations: migrations, headMigrations: migrations })).toEqual([]);
  });
});

// PROCESS-decision-id-monotonic: a new decision id comes from the register (main's highest + 1, +2, ...), never
// chosen by hand. On 1 Jan five ids landed below origin/main's highest and the picker never counted them as newer.
describe("PROCESS-decision-id-monotonic", () => {
  const D10 = row("D-010", "**Ten on main.**");
  const main = register(D1, D2, D10);
  const base = register(D1, D2);

  it("refuses an added id below origin/main's highest, naming the next free id and the assigner", () => {
    const violations = check({ base, main, head: register(D1, D2, D10, row("D-009", "**Below the highest.**")) });
    expect(violations).toHaveLength(1);
    expect(violations[0]).toContain("D-009");
    expect(violations[0]).toContain("D-011");
    expect(violations[0]).toContain("node scripts/decision-id-assign.mjs --base origin/main");
    expect(violations[0]).toContain("never by hand");
  });

  it("refuses a chosen id far above origin/main's highest", () => {
    const violations = check({ base, main, head: register(D1, D2, D10, row("D-050", "**Far above the register.**")) });
    expect(violations).toHaveLength(1);
    expect(violations[0]).toContain("D-050");
    expect(violations[0]).toContain("D-011");
    expect(violations[0]).toContain("node scripts/decision-id-assign.mjs --base origin/main");
  });

  it("passes a head adding exactly the assigner's next ids", () => {
    const head = register(D1, D2, D10, row("D-011", "**Eleven.**"), row("D-012", "**Twelve.**"));
    expect(check({ base, main, head })).toEqual([]);
  });

  it("passes a D-z base-36 grouped decision file whose id is the next one", () => {
    const top250 = `D-${"9".repeat(250)}`;
    const bigMain = register(D1, row(top250, "**The top of the register.**"));
    const next = nextDecisionId(["D-001", top250]);
    expect(decisionIdDigits(next)!.length).toBe(251);
    const compact = decisionFileName(next);
    expect(compact.startsWith("D-z")).toBe(true);
    const id = decisionIdFromFileName(compact);
    expect(id).toBe(next);
    const file = { id, number: 0, title: "The next one", date: "2027-01-02", affects: null };
    expect(check({ base: bigMain, main: bigMain, head: bigMain, headFiles: [file] })).toEqual([]);
  });

  it("still leaves a D-PENDING placeholder to the existing rule", () => {
    const violations = check({ headPendingFiles: ["docs/decisions/D-PENDING-monotonic.md"] });
    expect(violations).toHaveLength(1);
    expect(violations[0]).toContain("D-PENDING-monotonic.md");
    expect(violations[0]).toContain("node scripts/decision-id-assign.mjs");
  });

  it("never reports an entry already on origin/main", () => {
    const far = register(D1, D2, row("D-050", "**Far above, already on main.**"));
    expect(check({ base: register(D1, D2), main: far, head: far })).toEqual([]);
  });
});
