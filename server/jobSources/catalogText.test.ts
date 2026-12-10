// P0-catalog-field-clamp (JOBS-engine §3.5): the rule that fits provider text to a catalogJobs column.
import { getTableColumns } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { CATALOG_JOB_TEXT_LIMITS, catalogJobs } from "../../drizzle/schema";
import { codePointLength, fitCatalogFields, fitCatalogText, fitsCatalogIdentity } from "./catalogText";

// One character outside the Basic Multilingual Plane (two UTF-16 units), built from its code point and compared as a
// boolean, so a failing run never prints half of it (CI's log encoder refuses a lone surrogate).
const ASTRAL = String.fromCodePoint(0x1f9ea);

describe("fitting provider text to a catalog column (P0-catalog-field-clamp)", () => {
  it("takes every limit from the column itself, so a column change moves the limit with it", () => {
    const columns = getTableColumns(catalogJobs) as unknown as Record<string, { length?: number }>;
    for (const [name, limit] of Object.entries(CATALOG_JOB_TEXT_LIMITS)) expect(columns[name]?.length, name).toBe(limit);
    expect(CATALOG_JOB_TEXT_LIMITS).toEqual({ externalId: 190, title: 300, rawLocation: 300, department: 200, applyUrl: 2048 });
  });

  it("returns text that fits exactly as it was sent", () => {
    for (const text of ["", "Pune", "x".repeat(10), "Bengaluru; Pune"]) expect(fitCatalogText(text, 15)).toBe(text);
    expect(fitCatalogText(ASTRAL.repeat(10), 10) === ASTRAL.repeat(10), "10 astral characters fit a limit of 10").toBe(true);
  });

  it("cuts at the last word boundary that leaves room for the ellipsis", () => {
    expect(fitCatalogText("Senior Staff Software Engineer", 20)).toBe("Senior Staff…");
    // The kept text may end exactly where a word ends.
    expect(fitCatalogText("Senior Staff Software Engineer", 22)).toBe("Senior Staff Software…");
    expect(fitCatalogText("Senior Staff Software Engineer", 13)).toBe("Senior Staff…");
    expect(fitCatalogText("Senior Staff Software Engineer", 12)).toBe("Senior…");
  });

  it("leaves no separator dangling before the ellipsis", () => {
    expect(fitCatalogText("Bengaluru; Pune; Hyderabad; Chennai", 20)).toBe("Bengaluru; Pune…");
    expect(fitCatalogText("Remote - India / Remote - Singapore", 18)).toBe("Remote - India…");
    expect(fitCatalogText("Austin,\tTexas\nUnited States", 16)).toBe("Austin,\tTexas…");
  });

  it("cuts one unbroken run at the limit, by code point", () => {
    expect(fitCatalogText("x".repeat(30), 10)).toBe(`${"x".repeat(9)}…`);
    const cut = fitCatalogText(ASTRAL.repeat(30), 10);
    expect(cut === `${ASTRAL.repeat(9)}…`, "30 astral characters become 9 and an ellipsis").toBe(true);
    expect(cut.isWellFormed()).toBe(true);
    expect(codePointLength(cut)).toBe(10);
  });

  it("always fits, whatever the text", () => {
    const samples = ["a b c d e f g h i j k l m n o p", "  leading space and more words here", "word ".repeat(40), "多言語のタイトルは単語の区切りがありません".repeat(4), "a".repeat(5) + " " + "b".repeat(50)];
    for (const text of samples) for (const limit of [2, 5, 11, 20]) {
      const fitted = fitCatalogText(text, limit);
      expect(codePointLength(fitted), `${limit}: ${text.slice(0, 12)}`).toBeLessThanOrEqual(limit);
      if (codePointLength(text) > limit) expect(fitted.endsWith("…")).toBe(true);
    }
  });

  it("fits the three text fields to their own columns and keeps a missing one missing", () => {
    const fitted = fitCatalogFields({ title: "t ".repeat(400), rawLocation: "l ".repeat(400), department: "d ".repeat(400) });
    expect([codePointLength(fitted.title), codePointLength(fitted.rawLocation ?? ""), codePointLength(fitted.department ?? "")]).toEqual([300, 300, 200]);
    expect(fitCatalogFields({ title: "Engineer", rawLocation: null, department: null })).toEqual({ title: "Engineer", rawLocation: null, department: null });
  });

  it("an id or a link is judged, never cut: at the column's length it fits, one character over it does not", () => {
    const link = (length: number) => `https://careers.example.test/${"p".repeat(length - 29)}`;
    expect(fitsCatalogIdentity({ externalId: "a".repeat(190), applyUrl: link(2048) })).toBe(true);
    expect(fitsCatalogIdentity({ externalId: "a".repeat(191), applyUrl: link(100) })).toBe(false);
    expect(fitsCatalogIdentity({ externalId: "a-1", applyUrl: link(2049) })).toBe(false);
    expect(fitsCatalogIdentity({ externalId: ASTRAL.repeat(190), applyUrl: link(100) })).toBe(true);
  });
});
