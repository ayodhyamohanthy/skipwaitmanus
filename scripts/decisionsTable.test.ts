import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { decisionRows, joinRow, parseRow, splitRow } from "./decisionsTable.mjs";

// A move to one file per decision is only safe if the table can be read and rebuilt exactly. This pins that before
// anything moves: every row round-trips byte for byte, including the 48 whose cells carry pipes inside code spans.
const register = readFileSync(join(process.cwd(), "docs", "DECISIONS.md"), "utf8");
const rows = decisionRows(register);

describe("the decision table reads and rebuilds exactly", () => {
  it("finds every decision row", () => {
    expect(rows.length).toBeGreaterThan(900);
    expect(rows[0]).toMatch(/^\| D-001 \|/);
  });

  // Three rows in the register are malformed in the table itself, not by the reader: D-024 is truncated to three
  // cells, D-275 has an unbalanced backtick and D-1018 carries a bare pipe in prose. They are listed here rather than
  // skipped silently, because the move to one file per decision has to repair them and a test that hides them would
  // let the repair happen twice in two different ways.
  const MALFORMED = ["D-024", "D-275", "D-1018"];
  const wellFormed = rows.filter(line => !MALFORMED.includes(parseRow(line).id));

  it.each(wellFormed.map((line, index) => [index, line]))("row %i round-trips byte for byte", (_index, line) => {
    expect(joinRow(splitRow(line))).toBe(line);
  });

  it("knows exactly which rows the table itself has malformed, so a repair is deliberate", () => {
    const broken = rows.filter(line => joinRow(splitRow(line)) !== line).map(line => parseRow(line).id);
    expect(broken).toEqual(MALFORMED);
  });

  it("reads the id of every row and a full date everywhere except the one row that carries a month", () => {
    for (const line of rows) expect(parseRow(line).id).toMatch(/^D-\d{3,4}$/);
    const shortDates = rows.filter(line => !/^\d{4}-\d{2}-\d{2}$/.test(parseRow(line).date)).map(line => parseRow(line).id);
    // D-004 says "2026-10". Recorded here so the move repairs it rather than inheriting it silently.
    expect(shortDates).toEqual(["D-004"]);
  });

  it("keeps a pipe inside a code span in one cell", () => {
    expect(splitRow("| D-999 | 2026-12-22 | a `x | y` b | c | d | e |")).toEqual(["D-999", "2026-12-22", "a `x | y` b", "c", "d", "e"]);
  });
});
