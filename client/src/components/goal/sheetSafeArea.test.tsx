// @vitest-environment jsdom
// MOBILE-sheet-safe-area (D-42000, docs/MOBILE-PWA-STANDARD.md item 3): six
// bottom-anchored phone sheets pad their bottom edge by
// max(1.25rem, env(safe-area-inset-bottom)) so the last control clears the
// home indicator on a notched phone, at the same 20px the inset-0 case had.
// The desktop drawer footer and the gdesk: classes stay as they were.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const BOTTOM = "pb-[max(1.25rem,env(safe-area-inset-bottom))]";
const read = (rel: string) => readFileSync(join(__dirname, rel), "utf8");
const fileLines = (rel: string) => read(rel).split("\n");

/** The class attribute of the element containing `marker`, bounded to that tag. */
function elementWith(rel: string, marker: string): string {
  const text = read(rel);
  const at = text.indexOf(marker);
  expect(at, `${rel} carries ${marker}`).toBeGreaterThanOrEqual(0);
  const end = text.indexOf(">", at);
  return text.slice(at, end === -1 ? undefined : end + 1);
}

describe("phone bottom sheets clear the home indicator (D-42000)", () => {
  it("GoalSheet pads its bottom-anchored sheet by the inset with a 1.25rem floor", () => {
    const sheet = elementWith("./GoalSheet.tsx", 'data-testid="goal-sheet"');
    expect(sheet).toContain("bottom-0");
    expect(sheet).toContain(BOTTOM);
    expect(sheet).not.toMatch(/\bpb-5\b/);
  });

  it("GoalDialog (profileParts) pads the phone sheet and leaves its gdesk: classes unchanged", () => {
    const sheet = elementWith("../../pages/goal/profile/profileParts.tsx", 'aria-describedby={undefined}');
    expect(sheet).toContain("fixed inset-x-0 bottom-0");
    expect(sheet).toContain(BOTTOM);
    expect(sheet).not.toMatch(/\bpb-5\b/);
    const desktop = sheet.slice(sheet.indexOf("gdesk:"));
    expect(desktop).toContain("gdesk:p-6");
    expect(desktop).not.toContain("safe-area-inset-bottom");
  });

  it("GoalDrawer pads only the phone footer and keeps the desktop drawer and footer unchanged", () => {
    const lines = fileLines("./GoalDrawer.tsx");
    const phoneFooter = lines.find(line => line.includes("border-t border-g-hairline bg-g-surface px-4 pt-4"));
    expect(phoneFooter).toBeDefined();
    expect(phoneFooter).toContain(BOTTOM);
    expect(phoneFooter).not.toMatch(/\bpb-5\b/);
    expect(lines.some(line => line.includes("sticky bottom-0 border-t border-g-hairline bg-g-surface px-6 pt-4 pb-5"))).toBe(true);
    expect(lines.some(line => line.includes("fixed inset-x-0 bottom-0 top-2"))).toBe(true);
    expect(read("./GoalDrawer.tsx").match(/safe-area-inset-bottom/g) ?? []).toHaveLength(1);
  });

  it.each(["./../requests/AskInviteSheet.tsx", "./../requests/CoverageInviteSheet.tsx", "./../requests/RequestShareSheet.tsx"])(
    "%s pads its scrolling body by the inset and anchors the sheet at bottom-0",
    rel => {
      const lines = fileLines(rel);
      const content = lines.find(line => line.includes("<Dialog.Content"));
      expect(content).toBeDefined();
      expect(content).toContain("bottom-0");
      const body = lines.find(line => line.includes("overflow-y-auto px-5"));
      expect(body).toBeDefined();
      expect(body).toContain("px-5 pt-5");
      expect(body).toContain(BOTTOM);
      expect(body).not.toMatch(/\bpy-5\b/);
      expect(read(rel)).not.toContain("py-5");
    },
  );
});
