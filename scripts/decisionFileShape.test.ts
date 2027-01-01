import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { decisionFileName, decisionFilesIn, decisionIdFromFileName, mergeDecisionRegister, parseDecisionFile, parseDecisionRegister, readRowRegister } from "./nextTaskCore.mjs";

// The rule in docs/decisions/README.md, given teeth from the first file: a decision is a file with four front-matter
// fields and a bold one-line title. This does not read the 970 rows still in docs/DECISIONS.md; it guards the files
// that replace them, so a lane that invents a different shape fails here rather than at merge time.
const dir = join(process.cwd(), "docs", "decisions");
// BUG-7994: D-<id>.md, or D-z<base36>.md once the decimal name would pass 255 bytes.
const files = readdirSync(dir).filter(name => decisionIdFromFileName(name) !== null);
// D-1275, D-1289: the next id after D-9999 is D-10000, and the picker's parseDecisionFile/parseDecisionRegister
// accept three or more digits with no upper cap. Both register guards follow that width.
const decisionIdPattern = /^D-\d{3,}$/;
const expectDecisionId = (id: string, label?: string) => expect(id, label).toMatch(decisionIdPattern);

describe("decision files", () => {
  it.each(["D-004", "D-9999", "D-10000"])("accepts decision ID %s", id => {
    expectDecisionId(id);
  });

  it.each(["D-10", "D-10000x", "xD-10000"])("rejects malformed decision ID %s", id => {
    expect(() => expectDecisionId(id)).toThrow();
  });

  it("has at least one decision written as a file", () => {
    expect(files.length).toBeGreaterThan(0);
  });

  // BUG-7994: a file that looks like a decision but is not a name decisionIdFromFileName reads (a base-36 spelling
  // of an id that fits in decimal, a leading zero) would be skipped by every reader, so it fails here instead.
  it("names every D-* file in docs/decisions as a decision or a D-PENDING placeholder", () => {
    const strays = readdirSync(dir).filter(name => name.startsWith("D-") && !/^D-PENDING(?:-[a-z0-9-]+)?\.md$/.test(name) && decisionIdFromFileName(name) === null);
    expect(strays).toEqual([]);
  });

  it.each(files)("%s carries id, date, status and affects front matter and a bold title", file => {
    const text = readFileSync(join(dir, file), "utf8");
    const front = text.match(/^---\n([\s\S]*?)\n---\n/);
    expect(front, `${file} has no front matter`).not.toBeNull();
    const body = front ? text.slice(front[0].length) : text;
    const fields = Object.fromEntries((front ? front[1] : "").split("\n").filter(Boolean).map(line => {
      const at = line.indexOf(":");
      return [line.slice(0, at).trim(), line.slice(at + 1).trim()];
    }));
    expect(Object.keys(fields).sort()).toEqual(["affects", "date", "id", "status"]);
    expectDecisionId(fields.id, `${file} has an invalid id`);
    expect(fields.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(["active", "superseded", "retired"]).toContain(fields.status);
    // The file name is the id (in base 36 past 255 bytes, BUG-7994), so a decision can be found without reading it.
    expect(file).toBe(decisionFileName(fields.id));
    // The title is the decision itself, in bold, on the first line of the body.
    expect(body.split("\n")[0]).toMatch(/^\*\*.+\*\*$/);
  });
});

describe("decision file affects resolve", () => {
  // PROCESS-decision-affects-row (D-930000): affects is the picker's re-sync index (D-202), so a token that
  // names no row and no decision is a silent no-op. Uses the picker's own parser and registers.
  it("every affects token names a row in docs/plans/rows/ or a decision id in the register", () => {
    const rowIds = new Set(readRowRegister().tasks.map(task => task.id));
    const register = mergeDecisionRegister([
      ...parseDecisionRegister(readFileSync(join(process.cwd(), "docs", "DECISIONS.md"), "utf8")),
      ...decisionFilesIn(join(process.cwd(), "docs", "decisions")),
    ]);
    const decisionIds = new Set(register.map(entry => entry.id));
    const problems: string[] = [];
    for (const name of files) {
      const entry = parseDecisionFile(readFileSync(join(dir, name), "utf8"));
      for (const token of entry.affects ?? []) {
        if (rowIds.has(token) || decisionIds.has(token)) continue;
        problems.push(`docs/decisions/${name}: affects token "${token}" is neither a row in docs/plans/rows/ nor a decision id`);
      }
    }
    expect(problems).toEqual([]);
  });

  // PROCESS-decision-trailer-affects (D-1300000): the body `Affects tasks:` trailer is what a human reads while
  // the picker reads the `affects:` front matter only (D-202, D-509, D-346). Every row id the trailer names must
  // be in the front matter; prose words and D-nnn ids are ignored, no trailer or "none" is skipped, and the
  // reverse direction is not required (a file may name in its front matter a row it creates).
  it("every body Affects tasks: trailer row id is in the file's affects front matter", () => {
    const rowIds = new Set(readRowRegister().tasks.map(task => task.id));
    const problems: string[] = [];
    for (const name of files) {
      const text = readFileSync(join(dir, name), "utf8");
      const entry = parseDecisionFile(text);
      const trailerLine = text.split(/\r?\n/).filter(line => /^affects tasks:/i.test(line.trim())).at(-1);
      if (!trailerLine) continue;
      const trailer = trailerLine.trim().replace(/^affects tasks:/i, "").trim();
      if (/^none\b/i.test(trailer)) continue;
      const front = new Set(entry.affects ?? []);
      for (const segment of trailer.split(",")) {
        const token = (segment.trim().split(/\s+/)[0] ?? "").replace(/^[([*\]]+/, "").replace(/[.,;:`)\]]+$/, "");
        if (!rowIds.has(token) || front.has(token)) continue;
        problems.push(`docs/decisions/${name}: body trailer names row "${token}" but affects front matter omits it`);
      }
    }
    expect(problems).toEqual([]);
  });
});

describe("the generated index", () => {
  // Rule 4 in docs/decisions/README.md: the index is generated on demand from the decision files and is not
  // committed (D-1096). Nothing to keep in sync means nothing for two branches to collide on.
  it("is not committed, and generating it covers every decision file", async () => {
    const { generateIndex, decisionFiles } = await import("./decisions-index.mjs");
    expect(existsSync(join(dir, "INDEX.md"))).toBe(false);
    const generated = generateIndex(dir);
    expect(generated).toContain(`${decisionFiles(dir).length} decisions.`);
    // BUG-7994: a decision past the decimal file-name limit is spelled D-z<base36>.md; the index lists its decoded id.
    for (const name of decisionFiles(dir)) expect(generated).toContain(decisionIdFromFileName(name) ?? name.slice(0, -3));
  });
});
