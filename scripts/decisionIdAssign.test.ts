import { describe, expect, it } from "vitest";
import { assignPendingIds, pendingRows, registerIds } from "./decision-id-assign.mjs";

const HEADER = "| ID | Date | Decision |\n|---|---|---|\n";
const row = (id: string, text: string) => `| ${id} | 2026-12-22 | ${text} |`;
const register = (...rows: string[]) => `# Decisions\n\n${HEADER}${rows.join("\n")}\n`;

// PROCESS-id-assign (owner, 22 Dec 2026): the id is assigned where the row lands, not by whoever writes first.
describe("decision id assignment", () => {
  it("gives each pending row the next free id, in file order", () => {
    const main = register(row("D-1033", "**A.**"), row("D-1034", "**B.**"));
    const branch = register(row("D-1033", "**A.**"), row("D-1034", "**B.**"), row("D-PENDING", "**Mine.**"), row("D-PENDING", "**Also mine.**"));
    const { text, assigned, ids } = assignPendingIds(branch);
    expect(assigned).toBe(2);
    expect(ids).toEqual(["D-1035", "D-1036"]);
    expect(text).toContain("| D-1035 |");
    expect(text).toContain("| D-1036 |");
    expect(pendingRows(text)).toBe(0);
    expect(registerIds(main).next).toBe(1035);
  });

  it("two branches that both land in sequence cannot take the same id", () => {
    // The second branch is assigned against a register that already carries the first branch's row.
    const afterFirst = register(row("D-1034", "**B.**"), row("D-1035", "**First branch.**"));
    const second = assignPendingIds(`${afterFirst}${row("D-PENDING", "**Second branch.**")}\n`);
    expect(second.ids).toEqual(["D-1036"]);
  });

  it("leaves a register with nothing pending untouched", () => {
    const text = register(row("D-001", "**A.**"));
    const result = assignPendingIds(text);
    expect(result.assigned).toBe(0);
    expect(result.text).toBe(text);
  });

  it("counts the rows still waiting", () => {
    expect(pendingRows(register(row("D-PENDING", "**A.**"), row("D-001", "**B.**")))).toBe(1);
  });
});
