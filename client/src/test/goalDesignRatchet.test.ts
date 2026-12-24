// GATE-goal-design-ratchet (D-332, packet docs/plans/D-048-retire.md section 5):
// the kit layer and its old/new surface switch are gone. The guard stays so
// the old design can never come back: no client source file may import
// client/src/components/kit or call goalSurfaceOn. The scan parses every
// client source file with the TypeScript compiler API, so a kit path or a
// switch call inside a comment, string or test fixture is not a match. This
// file repeats nothing that goalPagesBoundary.test.ts (goal pages reaching kit
// modules) and scripts/designTokenAuditCore.mjs (legacy tokens and colour
// literals in goal scope) already refuse, and it changes no page and no
// runtime code.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const CLIENT_SRC = join(__dirname, "..");
const REPO_ROOT = join(CLIENT_SRC, "..", "..");

/** A kit module specifier: "@/components/kit/x", "../../components/kit/x", "components/kit/x". */
const KIT_SPECIFIER = /(^|\/)components\/kit\//;

type SourceFacts = {
  file: string;
  kitImport: boolean;
  surfaceSwitch: boolean;
};

/** The removed flag module specifier: "@/lib/goalSurfaces", "../lib/goalSurfaces". */
const FLAG_SPECIFIER = /(^|\/)lib\/goalSurfaces$/;

/**
 * Tokenize one source text and report the two old-design facts the guard pins.
 * The scanner skips comments and keeps strings as single tokens, so a kit path
 * or a switch call quoted in a comment or a test fixture is not a match, and it
 * is fast enough to read the whole client tree. Import clauses are tracked so
 * an aliased `import { goalSurfaceOn as on }` call is caught too; a namespace
 * call (`flags.goalSurfaceOn(...)`) is caught by the plain name.
 */
function scanSource(file: string, source: string): SourceFacts {
  const variant = file.endsWith(".tsx") ? ts.LanguageVariant.JSX : ts.LanguageVariant.Standard;
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, /*skipTrivia*/ true, variant, source);
  let kitImport = false;
  let surfaceSwitch = false;
  // A bare call still counts; an import clause adds every local alias of the switch.
  const switchNames = new Set<string>(["goalSurfaceOn"]);

  let inImportClause = false;
  let importNames: { imported: string; local: string }[] = [];
  let lastImported: { imported: string; local: string } | null = null;
  let expectAlias = false;
  let pendingSwitch = false;

  let prevKind: ts.SyntaxKind | null = null;
  let prevPrevKind: ts.SyntaxKind | null = null;
  let prevText = "";
  let prevPrevText = "";
  // Brace depth inside each open template substitution; a plain scan() stops at
  // a template head unless the matching close brace is rescanned as a template
  // token, so this keeps the token stream aligned with the real source.
  const templateStack: number[] = [];

  const specifierOf = (tokenText: string): string => tokenText.slice(1, -1);

  for (let token = scanner.scan(); token !== ts.SyntaxKind.EndOfFileToken; token = scanner.scan()) {
    if (token === ts.SyntaxKind.TemplateHead) {
      templateStack.push(0);
    } else if (templateStack.length > 0) {
      if (token === ts.SyntaxKind.OpenBraceToken) {
        templateStack[templateStack.length - 1]++;
      } else if (token === ts.SyntaxKind.CloseBraceToken) {
        if (templateStack[templateStack.length - 1] === 0) {
          token = scanner.reScanTemplateToken(false);
          if (token === ts.SyntaxKind.TemplateTail) templateStack.pop();
        } else {
          templateStack[templateStack.length - 1]--;
        }
      }
    }
    const text = scanner.getTokenText();

    if (token === ts.SyntaxKind.ImportKeyword) {
      inImportClause = true;
      importNames = [];
      lastImported = null;
      expectAlias = false;
    } else if (inImportClause) {
      if (token === ts.SyntaxKind.OpenParenToken) {
        inImportClause = false; // dynamic import, not an import clause
      } else if (token === ts.SyntaxKind.Identifier) {
        if (expectAlias && lastImported) {
          lastImported.local = text;
          expectAlias = false;
        } else {
          lastImported = { imported: text, local: text };
          importNames.push(lastImported);
        }
      } else if (token === ts.SyntaxKind.AsKeyword) {
        expectAlias = true;
      } else if (token === ts.SyntaxKind.SemicolonToken) {
        inImportClause = false;
      }
    }

    if (token === ts.SyntaxKind.StringLiteral) {
      const specifier = specifierOf(text);
      const fromClause = prevKind === ts.SyntaxKind.FromKeyword;
      const dynamicImport = prevKind === ts.SyntaxKind.OpenParenToken && prevPrevKind === ts.SyntaxKind.ImportKeyword;
      const requireCall =
        prevKind === ts.SyntaxKind.OpenParenToken && prevPrevKind === ts.SyntaxKind.Identifier && prevPrevText === "require";
      const sideEffectImport = prevKind === ts.SyntaxKind.ImportKeyword;
      if ((fromClause || dynamicImport || requireCall || sideEffectImport) && KIT_SPECIFIER.test(specifier)) {
        kitImport = true;
      }
      if (fromClause && inImportClause && FLAG_SPECIFIER.test(specifier)) {
        for (const name of importNames) if (name.imported === "goalSurfaceOn") switchNames.add(name.local);
      }
      inImportClause = false;
    }

    if (pendingSwitch) {
      if (token === ts.SyntaxKind.OpenParenToken) surfaceSwitch = true;
      pendingSwitch = false;
    }
    if (token === ts.SyntaxKind.Identifier && switchNames.has(text)) pendingSwitch = true;

    prevPrevKind = prevKind;
    prevPrevText = prevText;
    prevKind = token;
    prevText = text;
  }
  return { file, kitImport, surfaceSwitch };
}

/**
 * A file can only hold a kit import or a switch call when its text names the
 * kit path or the switch, so the scan reads every file but parses only those
 * (a handful today). The substring test is a sound superset: a kit module
 * specifier always contains "components/kit", and a switch call, an aliased
 * import or a namespace call always contains "goalSurfaceOn".
 */
const PARSED_MARKERS = ["components/kit", "goalSurfaceOn"];

let cachedSources: SourceFacts[] | null = null;

/** Every client source file, repository-relative with forward slashes. */
function collectSources(): SourceFacts[] {
  if (cachedSources) return cachedSources;
  const files: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(ts|tsx)$/.test(entry.name)) files.push(full);
    }
  };
  walk(CLIENT_SRC);
  cachedSources = files
    .map(full => relative(REPO_ROOT, full).split("\\").join("/"))
    .sort()
    .map(file => {
      const source = readFileSync(join(REPO_ROOT, file), "utf8");
      if (!PARSED_MARKERS.some(marker => source.includes(marker))) {
        return { file, kitImport: false, surfaceSwitch: false };
      }
      return scanSource(file, source);
    });
  return cachedSources;
}

/** No kit import and no old/new switch anywhere: the old design stays gone. */
function oldDesignViolations(sources: readonly SourceFacts[]): string[] {
  const violations: string[] = [];
  for (const source of sources) {
    if (source.kitImport) violations.push(`${source.file} imports the removed kit layer`);
    if (source.surfaceSwitch) violations.push(`${source.file} calls the removed goalSurfaceOn switch`);
  }
  return violations;
}

describe("goal design ratchet (D-332)", () => {
  it("refuses the removed kit layer and goal surface switch anywhere in client source", { timeout: 60_000 }, () => {
    expect(oldDesignViolations(collectSources())).toEqual([]);
  });

  it("the removed flag module and kit stylesheet are not in the tree", () => {
    expect(() => readFileSync(join(CLIENT_SRC, "lib", "goalSurfaces.ts"), "utf8")).toThrow();
    expect(() => readFileSync(join(CLIENT_SRC, "styles", "kit.css"), "utf8")).toThrow();
  });
});

describe("goal design ratchet fixtures (each rule fails)", () => {
  it("fails on a kit import", () => {
    const sources: SourceFacts[] = [{ file: "client/src/pages/NewPage.tsx", kitImport: true, surfaceSwitch: false }];
    expect(oldDesignViolations(sources)).toEqual(["client/src/pages/NewPage.tsx imports the removed kit layer"]);
  });

  it("fails on an old/new switch call", () => {
    const sources: SourceFacts[] = [{ file: "client/src/pages/NewPage.tsx", kitImport: false, surfaceSwitch: true }];
    expect(oldDesignViolations(sources)).toEqual(["client/src/pages/NewPage.tsx calls the removed goalSurfaceOn switch"]);
  });

  it("the scanner reads code, not comments or fixture strings", () => {
    const fixture = [
      '// import { Button } from "@/components/kit/button";',
      'const sample = `import { Button } from "../../components/kit/button";`;',
      'const note = "goalSurfaceOn(\\"home\\") is described here";',
      "export const nothing = 1;",
    ].join("\n");
    expect(scanSource("client/src/pages/Fixture.tsx", fixture)).toEqual({
      file: "client/src/pages/Fixture.tsx",
      kitImport: false,
      surfaceSwitch: false,
    });
  });

  it("the scanner sees a real kit import and a real switch call", () => {
    const fixture = [
      'import { Button } from "@/components/kit/button";',
      'import { goalSurfaceOn } from "@/lib/goalSurfaces";',
      'export const on = goalSurfaceOn("home");',
    ].join("\n");
    expect(scanSource("client/src/pages/Real.tsx", fixture)).toEqual({
      file: "client/src/pages/Real.tsx",
      kitImport: true,
      surfaceSwitch: true,
    });
  });

  it("the scanner sees a dynamic kit import", () => {
    const fixture = 'export const load = () => import("@/components/kit/button");';
    expect(scanSource("client/src/pages/Lazy.tsx", fixture).kitImport).toBe(true);
  });
});
