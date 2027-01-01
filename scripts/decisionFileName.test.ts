// @vitest-environment node
// BUG-7994: a decision id is assigned as the register's max + 1 and written to docs/decisions/D-<id>.md, but Linux
// and macOS cap a path component at 255 bytes. On 1 Jan 2027 the register's max was D-999…998 (250 digits, a
// 255-byte name), so the assignment after D-999…999 - D-1 followed by 250 zeros - threw ENAMETOOLONG at land.
// Past the limit the same id is written in base 36 as D-z<base36>.md, and every reader decodes it back.
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { assignPendingFiles, registerAt } from "./decision-id-assign.mjs";
import { addedDecisionIds } from "./decisionIdCollision.mjs";
import { decisionFiles, generateIndex } from "./decisions-index.mjs";
import { DECISION_FILE_NAME_MAX, decisionFileName, decisionFilesIn, decisionIdFromFileName } from "./nextTaskCore.mjs";

const top250 = `D-${"9".repeat(250)}`; // the largest id whose decimal file name fits: 255 bytes
const first251 = `D-1${"0".repeat(250)}`; // the next id: its decimal name would be 256 bytes
const table = "# Decisions\n\n| ID | Date | Decision | Evidence | Affects | Sync |\n|---|---|---|---|---|---|\n| D-001 | 2026-12-01 | **One** | e | Affects task: none. | adopted |\n";
const decisionText = (id: string, title = "A decision") => `---\nid: ${id}\ndate: 2027-01-01\nstatus: active\naffects: none\n---\n**${title}**\n\nBody.\n`;

const dirs: string[] = [];
const tempDir = () => {
  const dir = mkdtempSync(path.join(tmpdir(), "decision-names-"));
  dirs.push(dir);
  return dir;
};
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

describe("decision file names stay inside one path component", () => {
  it("keeps the decimal name while it fits, byte for byte", () => {
    expect(decisionFileName("D-004")).toBe("D-004.md");
    expect(decisionFileName("D-1090")).toBe("D-1090.md");
    expect(decisionFileName(top250)).toBe(`${top250}.md`);
    expect(`${top250}.md`.length).toBe(DECISION_FILE_NAME_MAX);
  });

  it("names an id past the limit in base 36 and reads it back to the same id", () => {
    const name = decisionFileName(first251);
    expect(name).toMatch(/^D-z[1-9a-z][0-9a-z]*\.md$/);
    expect(name.length).toBeLessThanOrEqual(DECISION_FILE_NAME_MAX);
    expect(decisionIdFromFileName(name)).toBe(first251);
    const far = `D-${"7".repeat(380)}`;
    expect(decisionIdFromFileName(decisionFileName(far))).toBe(far);
  });

  it("gives every id exactly one name and reads nothing else as a decision", () => {
    expect(decisionIdFromFileName("D-004.md")).toBe("D-004");
    expect(decisionIdFromFileName(`${top250}.md`)).toBe(top250);
    // 100 fits in decimal, so its base-36 spelling is not a decision file name.
    expect(decisionIdFromFileName(`D-z${(100).toString(36)}.md`)).toBeNull();
    expect(decisionIdFromFileName(`D-z0${BigInt(first251.slice(2)).toString(36)}.md`)).toBeNull();
    for (const name of ["D-PENDING.md", "D-PENDING-some-slug.md", "README.md", "INDEX.md", "D-10.md", "D-z.md", "D-Zabc.md"]) {
      expect(decisionIdFromFileName(name), name).toBeNull();
    }
  });

  it("refuses an id too long for either spelling instead of writing a name the file system rejects", () => {
    expect(() => decisionFileName(`D-${"9".repeat(400)}`)).toThrow(/255/);
  });
});

describe("every reader and the assigner use the same name", () => {
  it("assigns the id after D-999…999 without ENAMETOOLONG and reads it back as the newest decision", () => {
    const dir = tempDir();
    writeFileSync(path.join(dir, decisionFileName(top250)), decisionText(top250, "The last decimal id"));
    writeFileSync(path.join(dir, "D-PENDING-next.md"), decisionText("D-PENDING", "The first id past the limit"));
    const result = assignPendingFiles(dir, { table, files: decisionFilesIn(dir) });
    expect(result.ids).toEqual([first251]);
    expect(result.files[0].to).toBe(decisionFileName(first251));
    expect(readdirSync(dir).sort()).toEqual([decisionFileName(top250), decisionFileName(first251)].sort());
    const ids = decisionFilesIn(dir).map((entry: { id: string }) => entry.id).sort();
    expect(ids).toEqual([first251, top250].sort());
    expect(decisionFiles(dir).map((name: string) => decisionIdFromFileName(name))).toEqual([top250, first251]);
  });

  it("counts a base-36 file in the register it assigns against", () => {
    const listing = ["docs/decisions/README.md", `docs/decisions/${decisionFileName(top250)}`, `docs/decisions/${decisionFileName(first251)}`, "docs/decisions/D-PENDING-x.md"].join("\n");
    const git = (args: string[]) => (args[0] === "show" ? table : listing);
    const register = registerAt("origin/main", git);
    expect(register.files.map((file: { id: string }) => file.id)).toEqual([top250, first251]);
    expect(register.next).toBe(BigInt(first251.slice(2)) + 1n);
  });

  it("sees a base-36 decision a pull request adds, for the collision rule", () => {
    const files = [
      { status: "added", filename: `docs/decisions/${decisionFileName(first251)}` },
      { status: "added", filename: "docs/decisions/D-1234.md" },
      { status: "modified", filename: `docs/decisions/${decisionFileName(top250)}` },
      { status: "added", filename: "docs/decisions/D-PENDING-slug.md" },
    ];
    expect(addedDecisionIds(files)).toEqual([first251, "D-1234"]);
  });
});

describe("the generated index lists a base-36 file under its decimal id", () => {
  it("writes the id, not the file stem, for a D-z name, and counts every file", () => {
    const dir = tempDir();
    writeFileSync(path.join(dir, `${top250}.md`), decisionText(top250, "Last decimal name"));
    writeFileSync(path.join(dir, decisionFileName(first251)), decisionText(first251, "First base-36 name"));
    const index = generateIndex(dir);
    expect(index).toContain("2 decisions.");
    expect(index).toContain(`| ${top250} |`);
    expect(index).toContain(`| ${first251} |`);
    expect(index).not.toContain(decisionFileName(first251).slice(0, -3));
  });
});
