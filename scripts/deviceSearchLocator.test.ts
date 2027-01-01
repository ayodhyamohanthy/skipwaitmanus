// QA-device-search-locator (issue #5446, D-1217): the real-device journey's company-search step read
// search.field=absent on every run because its locator asked for placeholder /job title, a company/i, role
// searchbox or input[type=search], while the production typeahead field (VITE_COMPANY_TYPEAHEAD=true) is
// role="combobox" with accessible name "Job title, company or job link" and type="text". The helper asks
// for that combobox first and keeps searchbox and input[type=search] as fallbacks for the non-typeahead build.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { exploreSearchField } from "../e2e/devices/journeys";

type Selector =
  | { kind: "role"; role: string; name?: RegExp | string }
  | { kind: "locator"; selector: string };

type FakeLocator = {
  selectors: Selector[];
  visible: boolean;
  or: (other: FakeLocator) => FakeLocator;
  first: () => FakeLocator;
  isVisible: (options?: { timeout?: number }) => Promise<boolean>;
};

/** The slice of Playwright's Locator the helper touches: or() combines, first() picks, isVisible() answers. */
function fakePage(matches: { combobox: boolean; searchbox: boolean; searchInput: boolean }) {
  const asked: Selector[] = [];
  const state = { firstCalls: 0 };
  const locatorFor = (selectors: Selector[], visible: boolean): FakeLocator => ({
    selectors,
    visible,
    or: other => locatorFor([...selectors, ...other.selectors], visible || other.visible),
    first: () => { state.firstCalls += 1; return locatorFor(selectors, visible); },
    isVisible: async () => visible,
  });
  const page = {
    getByRole: (role: string, options?: { name?: RegExp | string }) => {
      asked.push({ kind: "role", role, ...(options?.name !== undefined ? { name: options.name } : {}) });
      const visible = role === "combobox" ? matches.combobox : role === "searchbox" ? matches.searchbox : false;
      return locatorFor([asked[asked.length - 1]], visible);
    },
    locator: (selector: string) => {
      asked.push({ kind: "locator", selector });
      return locatorFor([asked[asked.length - 1]], selector === 'input[type="search"]' && matches.searchInput);
    },
  };
  return { page: page as never, asked, state };
}

describe("the /explore search field locator", () => {
  it("asks for the typeahead combobox by accessible name first, then searchbox, then input[type=search]", () => {
    const { page, asked, state } = fakePage({ combobox: false, searchbox: false, searchInput: false });
    exploreSearchField(page);
    expect(asked.map(item => (item.kind === "role" ? `${item.role}` : item.selector))).toEqual([
      "combobox",
      "searchbox",
      'input[type="search"]',
    ]);
    const combobox = asked[0];
    expect(combobox.kind).toBe("role");
    if (combobox.kind === "role") {
      expect(combobox.name).toBeInstanceOf(RegExp);
      const name = combobox.name as RegExp;
      expect(name.test("Job title, company or job link")).toBe(true);
      // The old placeholder regex matched neither build; the accessible name must not repeat it.
      expect(name.test("job title, a company")).toBe(false);
    }
    expect(state.firstCalls).toBe(1);
  });

  it("finds the production typeahead field (combobox, accessible name)", async () => {
    const { page } = fakePage({ combobox: true, searchbox: false, searchInput: false });
    expect(await exploreSearchField(page).isVisible()).toBe(true);
  });

  it("falls back to the searchbox for the non-typeahead build", async () => {
    const { page } = fakePage({ combobox: false, searchbox: true, searchInput: false });
    expect(await exploreSearchField(page).isVisible()).toBe(true);
  });

  it("falls back to the type=search input when only that field is rendered", async () => {
    const { page } = fakePage({ combobox: false, searchbox: false, searchInput: true });
    expect(await exploreSearchField(page).isVisible()).toBe(true);
  });

  it("reports absent when no search field matches any of the three forms", async () => {
    const { page } = fakePage({ combobox: false, searchbox: false, searchInput: false });
    expect(await exploreSearchField(page).isVisible()).toBe(false);
  });
});

describe("the company-search journey uses the shared helper", () => {
  const source = readFileSync(path.join(__dirname, "..", "e2e", "devices", "journeys.ts"), "utf8");
  const start = source.indexOf('await step(page, info, "company-search"');
  const body = source.slice(start, source.indexOf("await collect(", start));

  it("uses exploreSearchField(page) in the company-search step", () => {
    expect(source).toContain("export function exploreSearchField(page: Page)");
    expect(start).toBeGreaterThan(-1);
    expect(body).toContain("const searchField = exploreSearchField(page);");
  });

  it("no longer carries the placeholder-only locator that matched neither build", () => {
    expect(source).not.toContain("getByPlaceholder(/job title, a company/i)");
  });
});
