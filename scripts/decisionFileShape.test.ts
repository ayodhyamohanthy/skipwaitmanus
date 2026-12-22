import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// The rule in docs/decisions/README.md, given teeth from the first file: a decision is a file with four front-matter
// fields and a bold one-line title. This does not read the 970 rows still in docs/DECISIONS.md; it guards the files
// that replace them, so a lane that invents a different shape fails here rather than at merge time.
const dir = join(process.cwd(), "docs", "decisions");
const files = readdirSync(dir).filter(name => /^D-\d+\.md$/.test(name));

describe("decision files", () => {
  it("has at least one decision written as a file", () => {
    expect(files.length).toBeGreaterThan(0);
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
    expect(fields.id).toMatch(/^D-\d{3,4}$/);
    expect(fields.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(["active", "superseded", "retired"]).toContain(fields.status);
    // The file name is the id, so a decision can be found without reading it.
    expect(file).toBe(`${fields.id}.md`);
    // The title is the decision itself, in bold, on the first line of the body.
    expect(body.split("\n")[0]).toMatch(/^\*\*.+\*\*$/);
  });
});

describe("the generated index", () => {
  // Rule 4 in docs/decisions/README.md: the index is generated, never hand-edited, so a stale index fails here
  // rather than drifting away from the files it lists.
  it("matches what the decision files generate", async () => {
    const { generateIndex } = await import("./decisions-index.mjs");
    expect(readFileSync(join(dir, "INDEX.md"), "utf8")).toBe(generateIndex(dir));
  });
});
