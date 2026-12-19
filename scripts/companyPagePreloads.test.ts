import { describe, expect, it } from "vitest";
import { companyPagePreloads } from "./companyPagePreloads";

// Refs #2088: adapted from Cline9058's read-only candidate, with graph/error coverage added.
const manifest = {
  "src/pages/ExploreCompany.tsx": { file: "assets/ExploreCompany-123.js", imports: ["shared", "entry"], css: ["assets/company-123.css"], dynamicImports: ["admin"] },
  shared: { file: "assets/company-data-123.js", imports: ["entry"] },
  entry: { file: "assets/index-123.js", isEntry: true, imports: ["shared"] },
  admin: { file: "assets/Admin-123.js", css: ["assets/admin-123.css"] },
};

describe("company page build preloads", () => {
  it("walks only the company's static graph, deduplicating cycles and excluding dynamic routes", () => {
    const result = companyPagePreloads({ ...manifest, font: { file: "assets/font.woff2" } });
    for (const file of ["ExploreCompany-123.js", "company-data-123.js", "index-123.js"]) {
      expect(result).toContain(`rel="modulepreload" crossorigin href="/assets/${file}"`);
      expect(result.split(file)).toHaveLength(2);
    }
    expect(result).toContain('rel="stylesheet" href="/assets/company-123.css"');
    expect(result).not.toContain("Admin");
    expect(result).not.toContain("admin-123.css");
    expect(result).not.toContain("font");
  });

  it("reuses assets already requested by the shell", () => {
    const shell = '<script type="module" src="/assets/index-123.js"></script><link rel="stylesheet" href="/assets/company-123.css" />';
    const result = companyPagePreloads(manifest, shell);
    expect(result).toContain("ExploreCompany-123.js");
    expect(result).toContain("company-data-123.js");
    expect(result).not.toContain("index-123.js");
    expect(result).not.toContain("company-123.css");
  });

  it.each([
    {},
    { ...manifest, shared: null },
    { ...manifest, shared: { file: "assets/shared.js", imports: ["missing"] } },
    { ...manifest, shared: { file: "assets/shared.js", imports: "entry" } },
    { ...manifest, shared: { file: "https://other.example/x.js" } },
    { ...manifest, shared: { file: 'assets/x.js" onload="bad' } },
    { ...manifest, shared: { file: "assets/../private.js" } },
    { ...manifest, shared: { file: "assets/wrong.css" } },
    { ...manifest, shared: { file: "assets/shared.js", css: ["assets/wrong.js"] } },
  ])("refuses a malformed, incomplete or unsafe graph (%#)", input => {
    expect(() => companyPagePreloads(input)).toThrow();
  });
});
