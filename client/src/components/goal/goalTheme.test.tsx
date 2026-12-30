// D-048-dark-mode §3.1/§5 and D-224: the dark counterpart covers exactly the
// 27 goal colour tokens, keeps the approved trust/commit values, meets AA
// against its own surfaces, and never changes the light table.
import { existsSync, readFileSync } from "node:fs";
import { parse, type Rule } from "postcss";
import { describe, expect, it } from "vitest";

const read = (path: string) => (existsSync(path) ? readFileSync(path, "utf8") : "");
const indexCss = read("client/src/index.css");
const darkCss = read("client/src/styles/goalDark.css");
const html = read("client/index.html");
const themeSource = read("client/src/contexts/ThemeContext.tsx");

const COLOUR = /^(#[0-9a-f]{3,8}|rgb\(|rgba\(|hsl\(|hsla\(|oklch\()/i;
const TEXT_SURFACES = [
  "--g-canvas",
  "--g-surface",
  "--g-surface-sunken",
  "--g-surface-hover",
  "--g-surface-selected",
] as const;

function declarations(source: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const match of Array.from(source.matchAll(/(--g-[a-z0-9-]+)\s*:\s*([^;]+);/g))) {
    const name = match[1] ?? "";
    const value = (match[2] ?? "").trim().replace(/\s+/g, " ");
    if (!name || !COLOUR.test(value)) continue;
    out.set(name, [...(out.get(name) ?? []), value]);
  }
  return out;
}

function darkBlock(source: string): string {
  return cssBlock(source, ".dark .g-scope");
}

function cssBlock(source: string, selector: string): string {
  const stripped = source.replace(/\/\*[\s\S]*?\*\//g, "").trim();
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
  const match = stripped.match(new RegExp(`(?:^|\\})\\s*${escaped}\\s*\\{([^{}]*)\\}`));
  return match?.[1] ?? "";
}

function htmlDarkBlock(source: string): string {
  return cssBlock(source, "html.dark");
}

function channel(value: number): number {
  const c = value / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function luminance(hex: string): number {
  const value = hex.replace("#", "");
  const full = value.length === 3 ? value.split("").map(c => c + c).join("") : value;
  return (
    0.2126 * channel(parseInt(full.slice(0, 2), 16)) +
    0.7152 * channel(parseInt(full.slice(2, 4), 16)) +
    0.0722 * channel(parseInt(full.slice(4, 6), 16))
  );
}

function contrast(foreground: string, background: string): number {
  const [light = 0, dark = 0] = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}

function parseColour(value: string): { r: number; g: number; b: number; a: number } {
  if (value.startsWith("#")) {
    const raw = value.slice(1);
    const full = raw.length === 3 ? raw.split("").map(c => c + c).join("") : raw;
    return { r: parseInt(full.slice(0, 2), 16), g: parseInt(full.slice(2, 4), 16), b: parseInt(full.slice(4, 6), 16), a: 1 };
  }
  const parts = (value.match(/rgba?\(([^)]+)\)/)?.[1] ?? "").split(/[ ,/]+/).filter(Boolean).map(Number);
  return { r: parts[0] ?? 0, g: parts[1] ?? 0, b: parts[2] ?? 0, a: parts[3] ?? 1 };
}

// The keycap edge is an alpha overlay painted on the commit fill, so its real
// contrast is the blend, not the raw declaration.
function blend(overlay: string, base: string): string {
  const over = parseColour(overlay);
  const under = parseColour(base);
  const mix = (top: number, bottom: number) => Math.round(top * over.a + bottom * (1 - over.a));
  return `#${[mix(over.r, under.r), mix(over.g, under.g), mix(over.b, under.b)]
    .map(component => component.toString(16).padStart(2, "0"))
    .join("")}`;
}

const lightColours = declarations(indexCss);
const darkColours = declarations(darkBlock(darkCss));
const darkValue = (name: string) => darkColours.get(name)?.[0] ?? "";
const lightValue = (name: string) => lightColours.get(name)?.[0] ?? "";

describe("goalDark.css covers the light colour table exactly", () => {
  it("exists and is a single .dark .g-scope block", () => {
    expect(darkCss, "client/src/styles/goalDark.css must exist").not.toBe("");
    expect(darkBlock(darkCss), "only one .dark .g-scope block").not.toBe("");
    expect((darkCss.replace(/\/\*[\s\S]*?\*\//g, "").match(/\.dark\s+\.g-scope\s*\{/g) ?? []).length).toBe(1);
  });

  it("sets color-scheme: dark in that block", () => {
    expect(darkBlock(darkCss)).toMatch(/color-scheme\s*:\s*dark\s*;/);
  });

  it("redefines each of the 27 light colour tokens exactly once", () => {
    const lightNames = Array.from(lightColours.keys()).sort();
    expect(lightNames).toHaveLength(27);
    for (const name of lightNames) expect(lightColours.get(name), name).toHaveLength(1);
    expect(Array.from(darkColours.keys()).sort()).toEqual(lightNames);
    for (const name of lightNames) expect(darkColours.get(name), name).toHaveLength(1);
  });

  it("keeps the owner-approved dark trust mark and commit colours", () => {
    expect(darkValue("--g-trust").toLowerCase()).toBe("#60a5fa");
    expect(darkValue("--g-primary").toLowerCase()).toBe("#fafafa");
  });

  it("is imported once from index.css", () => {
    const imports = indexCss.match(/@import\s+["']\.\/styles\/goalDark\.css["'];?/g) ?? [];
    expect(imports).toHaveLength(1);
  });
});

describe("the dark document canvas resolves dark", () => {
  it("mirrors the dark canvas and ink tokens on html.dark", () => {
    const block = htmlDarkBlock(darkCss);
    expect(block, "html.dark block in goalDark.css").not.toBe("");
    expect((darkCss.replace(/\/\*[\s\S]*?\*\//g, "").match(/html\.dark\s*\{/g) ?? []).length).toBe(1);
    expect(block).toMatch(/color-scheme\s*:\s*dark\s*;/);
    const doc = declarations(block);
    expect(Array.from(doc.keys()).sort()).toEqual(["--g-canvas", "--g-ink"]);
    expect(doc.get("--g-canvas")).toEqual([darkValue("--g-canvas")]);
    expect(doc.get("--g-ink")).toEqual([darkValue("--g-ink")]);
  });

  it("covers the two tokens index.css uses to paint html and body", () => {
    // index.css paints html/body from these :root tokens; html.dark resolves them dark without touching the light table.
    expect(indexCss).toMatch(/html\s*\{[^}]*background:\s*var\(--g-canvas\)/);
    expect(indexCss).toMatch(/body\s*\{[^}]*background:\s*var\(--g-canvas\)/);
    expect(indexCss).toMatch(/body\s*\{[^}]*color:\s*var\(--g-ink\)/);
    for (const token of ["--g-canvas", "--g-ink"]) {
      expect(darkValue(token), token).not.toBe("");
      expect(darkValue(token), token).not.toBe(lightValue(token));
    }
  });
});

describe("dark colours meet the packet's AA bar", () => {
  it("text tokens reach 4.5:1 on every dark text surface", () => {
    const failures: string[] = [];
    for (const text of ["--g-ink", "--g-ink-2", "--g-ink-3"]) {
      for (const surface of TEXT_SURFACES) {
        const ratio = contrast(darkValue(text), darkValue(surface));
        if (!(ratio >= 4.5)) failures.push(`${text} on ${surface}: ${ratio.toFixed(2)}`);
      }
    }
    expect(failures).toEqual([]);
  });

  it("inverse and commit pairs reach 4.5:1", () => {
    expect(contrast(darkValue("--g-ink-inverse"), darkValue("--g-ink"))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(darkValue("--g-on-primary"), darkValue("--g-primary"))).toBeGreaterThanOrEqual(4.5);
  });

  it("trust and status hues reach 4.5:1 on the dark surface", () => {
    for (const name of ["--g-trust", "--g-emerald", "--g-amber", "--g-crimson"]) {
      expect(contrast(darkValue(name), darkValue("--g-surface")), name).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("control edges and the visible mark reach 3:1", () => {
    for (const surface of ["--g-canvas", "--g-surface", "--g-surface-hover"]) {
      expect(contrast(darkValue("--g-control-edge"), darkValue(surface)), surface).toBeGreaterThanOrEqual(3);
    }
    expect(contrast(darkValue("--g-mark-2"), darkValue("--g-surface"))).toBeGreaterThanOrEqual(3);
  });

  it("the blended keycap edge on the commit reaches 3:1 in both modes", () => {
    const darkEdge = contrast(blend(darkValue("--g-on-primary-edge"), darkValue("--g-primary")), darkValue("--g-primary"));
    expect(darkEdge, `dark edge ${darkEdge.toFixed(2)}`).toBeGreaterThanOrEqual(3);
    const lightEdge = contrast(blend(lightValue("--g-on-primary-edge"), lightValue("--g-primary")), lightValue("--g-primary"));
    expect(lightEdge, `light edge ${lightEdge.toFixed(2)}`).toBeGreaterThanOrEqual(3);
  });
});

describe("the device colour scheme is the theme default", () => {
  it("index.html and ThemeContext.tsx read prefers-color-scheme, and the token stylesheet stays static", () => {
    expect(themeSource).toContain("prefers-color-scheme");
    expect(html).toContain("prefers-color-scheme");
    expect(indexCss).not.toContain("prefers-color-scheme");
  });

  it("index.html applies the saved choice or the device default before the root and app bundle", () => {
    expect(html).toMatch(/localStorage\.getItem\(\s*["']sw-theme["']\s*\)/);
    const themeScript = html.indexOf('localStorage.getItem("sw-theme")');
    expect(themeScript).toBeGreaterThan(0);
    expect(themeScript).toBeLessThan(html.indexOf('<div id="root">'));
    expect(themeScript).toBeLessThan(html.indexOf('type="module"'));
    const systemQuery = html.indexOf("prefers-color-scheme");
    expect(systemQuery).toBeGreaterThan(0);
    expect(systemQuery).toBeLessThan(html.indexOf('<div id="root">'));
    expect(systemQuery).toBeLessThan(html.indexOf('type="module"'));
  });
});

describe("theme-switch transition suppression", () => {
  it("temporarily suppresses only goal scopes, their children and pseudo-elements", () => {
    const rules: Rule[] = [];
    parse(indexCss).walkRules(rule => {
      if (rule.selector.includes("g-theme-switching")) rules.push(rule);
    });
    expect(rules).toHaveLength(1);
    const rule = rules[0];
    if (!rule) throw new Error("Missing goal-scoped theme-switch suppression");
    expect(rule.selectors.sort()).toEqual([
      "html.g-theme-switching .g-scope",
      "html.g-theme-switching .g-scope *",
      "html.g-theme-switching .g-scope *::after",
      "html.g-theme-switching .g-scope *::before",
      "html.g-theme-switching .g-scope::after",
      "html.g-theme-switching .g-scope::before",
    ].sort());
    expect(rule.nodes.map(node => node.type)).toEqual(["decl"]);
    rule.walkDecls(declaration => {
      expect(declaration.prop).toBe("transition");
      expect(declaration.value).toBe("none");
      expect(declaration.important).toBe(true);
    });
  });
});
