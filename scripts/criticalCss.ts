/**
 * PERF-landing-perf (D-1233, #5053): the rules of the built stylesheet that the landing's static hero island needs
 * to paint, so the landing can inline them and stop waiting on the whole 41 KiB stylesheet for its first paint.
 *
 * A rule is kept when its selector could style an element of the given markup in some state: pseudo-classes,
 * pseudo-elements and attribute tests are ignored for the decision (a rule for `:hover`, `[open]` or a data flag
 * a widget sets later stays), every class and id the selector names must exist in the markup, and the selector's
 * last compound must match an element. The kept rule is written out unchanged, inside its original `@layer`,
 * `@media` and `@supports` wrappers and in its original order, so the island cascades exactly as it does under
 * the full stylesheet; keeping a rule too many only costs bytes. `@font-face` stays only for a family a kept rule
 * uses (directly or through a custom property a kept rule sets), `@keyframes` only for an animation a kept rule runs,
 * and `@property` only for a custom property a kept rule reads or sets (PERF-jobs-lcp-property-prelude, owner,
 * 26 Dec 2026: Tailwind's prelude is 25 KiB of `--tw-*` defaults for shadows, transforms and gradients, and the job
 * page's snapshot uses none of them, so inlining all of it put 25 KiB of style work in front of the paint that is
 * that page's LCP).
 */
/// <reference path="./types/jsdom.d.ts" />
import postcss, { type AtRule, type ChildNode, type Container, type Declaration, type Rule } from "postcss";
import { JSDOM } from "jsdom";

/** Splits a selector list on its top-level commas (commas inside parentheses or brackets stay). */
export function splitSelectorList(list: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (let index = 0; index < list.length; index += 1) {
    const char = list[index];
    if (char === "\\") { current += char + (list[index + 1] ?? ""); index += 1; continue; }
    if (char === "(" || char === "[") depth += 1;
    else if (char === ")" || char === "]") depth -= 1;
    if (char === "," && depth === 0) { parts.push(current.trim()); current = ""; continue; }
    current += char;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

type Probe = { simple: string[]; subject: string };

/**
 * What a selector needs from the markup, with every state test removed: each class and id it names (escaped
 * exactly as written) and its last compound as tag, classes and ids. `null` for a selector with no subject left
 * (`:root`, `*`, `::before`), which styles every page.
 */
export function selectorProbe(selector: string): Probe | null {
  const simple: string[] = [];
  const compounds: string[] = [];
  let compound = "";
  let index = 0;
  const readIdent = (start: number): number => {
    let end = start;
    while (end < selector.length) {
      const char = selector[end];
      if (char === "\\") { end += 2; continue; }
      if (/[\w-]/.test(char) || char.charCodeAt(0) > 127) { end += 1; continue; }
      break;
    }
    return end;
  };
  const skipBalanced = (start: number, open: string, close: string): number => {
    let depth = 0;
    for (let end = start; end < selector.length; end += 1) {
      const char = selector[end];
      if (char === "\\") { end += 1; continue; }
      if (char === "\"" || char === "'") { const quote = char; end += 1; while (end < selector.length && selector[end] !== quote) { if (selector[end] === "\\") end += 1; end += 1; } continue; }
      if (char === open) depth += 1;
      else if (char === close) { depth -= 1; if (depth === 0) return end + 1; }
    }
    return selector.length;
  };
  while (index < selector.length) {
    const char = selector[index];
    if (char === "." || char === "#") {
      const end = readIdent(index + 1);
      const token = selector.slice(index, end);
      simple.push(token);
      compound += token;
      index = end;
    } else if (char === "[") {
      index = skipBalanced(index, "[", "]");
    } else if (char === ":") {
      let end = index + 1;
      if (selector[end] === ":") end += 1;
      end = readIdent(end);
      if (selector[end] === "(") end = skipBalanced(end, "(", ")");
      index = end;
    } else if (char === " " || char === ">" || char === "+" || char === "~") {
      if (compound) compounds.push(compound);
      compound = "";
      index += 1;
    } else if (char === "*") {
      index += 1;
    } else if (/[a-zA-Z]/.test(char)) {
      const end = readIdent(index);
      compound += selector.slice(index, end).toLowerCase();
      index = end;
    } else {
      index += 1;
    }
  }
  const subject = compound;
  if (!subject) return null;
  return { simple, subject };
}

const FAMILY_SPLIT = /\s*,\s*/;
const unquote = (value: string) => value.trim().replace(/^["']|["']$/g, "");

/** The family list a font declaration names (`font-family`, or the tail of the `font` shorthand). */
function familyList(declaration: Declaration): string | null {
  if (declaration.prop === "font-family") return declaration.value;
  if (declaration.prop === "font") {
    const match = /(?:^|\s)\d[\w.%/]*\s+(.+)$/.exec(declaration.value);
    return match ? match[1] : null;
  }
  return null;
}

/** The families in a list, with each `var(--x)` replaced by what the kept rules set `--x` to. */
function resolveFamilies(list: string, customProperties: ReadonlyMap<string, readonly string[]>, seen = new Set<string>()): string[] {
  return list.split(FAMILY_SPLIT).flatMap(part => {
    const variable = /^var\(\s*(--[\w-]+)\s*(?:,\s*(.+))?\)$/.exec(part.trim());
    if (!variable) return [unquote(part)];
    const [, name, fallback] = variable;
    if (seen.has(name)) return [];
    const values = customProperties.get(name) ?? [];
    const next = new Set(seen).add(name);
    return [...values.flatMap(value => resolveFamilies(value, customProperties, next)), ...(fallback ? resolveFamilies(fallback, customProperties, next) : [])];
  });
}

function animationNames(declaration: Declaration): string[] {
  if (declaration.prop !== "animation" && declaration.prop !== "animation-name") return [];
  return declaration.value.split(FAMILY_SPLIT).flatMap(part => part.split(/\s+/)).filter(word => /^[a-zA-Z_][\w-]*$/.test(word));
}

const KEEP_WRAPPERS = new Set(["layer", "media", "supports", "container"]);

/** The rules of `css` that the elements of `markup` need to paint (see the module comment). */
export function criticalCssFor(css: string, markup: string): string {
  const dom = new JSDOM(`<!doctype html><html><head></head><body>${markup}</body></html>`);
  const document = dom.window.document;
  const exists = new Map<string, boolean>();
  const found = (selector: string): boolean => {
    const known = exists.get(selector);
    if (known !== undefined) return known;
    let result: boolean;
    try { result = document.querySelector(selector) !== null; } catch { result = true; }
    exists.set(selector, result);
    return result;
  };
  const selectorKept = (selector: string): boolean => {
    const probe = selectorProbe(selector);
    if (!probe) return true;
    return probe.simple.every(found) && found(probe.subject);
  };

  const root = postcss.parse(css);
  const familyLists: string[] = [];
  const customProperties = new Map<string, string[]>();
  const animations = new Set<string>();
  const prune = (container: Container): void => {
    for (const node of [...(container.nodes ?? [])] as ChildNode[]) {
      if (node.type === "rule") {
        const rule = node as Rule;
        if (!splitSelectorList(rule.selector).some(selectorKept)) { rule.remove(); continue; }
        rule.walkDecls(declaration => {
          const list = familyList(declaration);
          if (list) familyLists.push(list);
          if (declaration.prop.startsWith("--")) customProperties.set(declaration.prop, [...(customProperties.get(declaration.prop) ?? []), declaration.value]);
          animationNames(declaration).forEach(name => animations.add(name));
        });
      } else if (node.type === "atrule") {
        const atRule = node as AtRule;
        const name = atRule.name.toLowerCase();
        if (name === "font-face" || name === "keyframes" || name === "property" || name === "charset") continue;
        if (name === "layer" && !atRule.nodes) continue;
        if (!KEEP_WRAPPERS.has(name)) { atRule.remove(); continue; }
        prune(atRule);
        if (!atRule.nodes?.length) atRule.remove();
      } else if (node.type === "comment") {
        node.remove();
      }
    }
  };
  prune(root);
  const families = new Set(familyLists.flatMap(list => resolveFamilies(list, customProperties)));
  // Every custom property the kept rules read (`var(--x)`) or set (`--x: ...`). An `@property` rule for anything
  // else declares a default nothing on this page can use, and the browser still registers it before it can resolve
  // any style - so it is bytes and style work bought for nothing.
  const usedProperties = new Set<string>();
  root.walkDecls(declaration => {
    if (declaration.prop.startsWith("--")) usedProperties.add(declaration.prop);
    for (const match of Array.from(declaration.value.matchAll(/var\(\s*(--[\w-]+)/g))) usedProperties.add(match[1]);
  });
  root.walkAtRules(atRule => {
    const name = atRule.name.toLowerCase();
    if (name === "font-face") {
      let family = "";
      atRule.walkDecls("font-family", declaration => { family = unquote(declaration.value); });
      if (!families.has(family)) atRule.remove();
    } else if (name === "keyframes" && !animations.has(atRule.params.trim())) {
      atRule.remove();
    } else if (name === "property" && !usedProperties.has(atRule.params.trim())) {
      // A layer left holding nothing is still parsed and still registers a layer: take it with the rule.
      const parent = atRule.parent;
      atRule.remove();
      if (parent && parent.type === "atrule" && !parent.nodes?.length) parent.remove();
    }
  });
  dom.window.close();
  const output = root.toString();
  if (/<\/style/i.test(output)) throw new Error("criticalCssFor: the stylesheet contains </style, which cannot be inlined");
  return output;
}

/** The entry stylesheet Vite writes into the shell's head. */
const HEAD_ENTRY_STYLESHEET = /<link rel="stylesheet"(?: crossorigin)? href="(\/assets\/index-[\w-]+\.css)"\s*\/?>/;
/** Marks the stylesheet's arrival for `__swReveal` in client/index.html: a parser-inserted script after a stylesheet
 * link runs only once that stylesheet has loaded or failed, in every browser. */
export const BODY_CSS_READY_SCRIPT = "<script>window.__swCssReady=true;if(window.__swRevealWanted&&window.__swReveal)window.__swReveal();</script>";

/**
 * PERF-landing-perf: inlines the rules the markup before `#root` (skip link and hero island) needs into the head and
 * moves the entry stylesheet from the head to just before `#root`. The hero paints from the inlined rules without
 * waiting for the stylesheet; everything from `#root` on still waits for it, because a stylesheet link in the body
 * holds back the content and scripts after it. A shell without the head stylesheet is returned unchanged.
 */
export function withInlinedHeroCss(html: string, readStylesheet: (href: string) => string): string {
  const headEnd = html.indexOf("</head>");
  const link = HEAD_ENTRY_STYLESHEET.exec(html);
  if (!link || headEnd < 0 || link.index > headEnd) return html;
  const bodyStart = html.indexOf("<body");
  const root = html.indexOf('<div id="root"');
  if (bodyStart < 0 || root < bodyStart || html.indexOf('<div id="root"', root + 1) >= 0) throw new Error("withInlinedHeroCss: the page needs exactly one <div id=\"root\"> in its body");
  const markup = html.slice(html.indexOf(">", bodyStart) + 1, root);
  return withInlinedFirstScreenCss(html, readStylesheet, "hero", markup);
}

/**
 * Inlines the rules `markup` needs into the head (`style[data-sw-critical="<name>"]`) and moves the entry
 * stylesheet to just before `#root` with the script that marks it loaded for `__swReveal`. Used by the landing
 * hero island and by the /jobs first screen (PERF-jobs-lighthouse).
 */
export function withInlinedFirstScreenCss(html: string, readStylesheet: (href: string) => string, name: string, markup: string, extraCss = ""): string {
  const headEnd = html.indexOf("</head>");
  const link = HEAD_ENTRY_STYLESHEET.exec(html);
  if (!link || headEnd < 0 || link.index > headEnd) return html;
  const bodyStart = html.indexOf("<body");
  const root = html.indexOf('<div id="root"');
  if (bodyStart < 0 || root < bodyStart || html.indexOf('<div id="root"', root + 1) >= 0) throw new Error(`withInlinedFirstScreenCss: the page needs exactly one <div id="root"> in its body`);
  const critical = criticalCssFor(readStylesheet(link[1]), markup) + extraCss;
  return html.slice(0, link.index)
    + `<style data-sw-critical="${name}">${critical}</style>`
    + html.slice(link.index + link[0].length, root)
    + link[0] + BODY_CSS_READY_SCRIPT
    + html.slice(root);
}
