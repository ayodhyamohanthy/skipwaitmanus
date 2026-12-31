// PERF-explore-company-lcp: shared/companySeoCriticalCss.ts inlines a hand-copied slice of the built app stylesheet,
// and the /explore/<slug> document paints its snapshot from that copy while the full sheet loads non-blocking. The copy
// is unlayered and stays in the document, so where it disagrees with the sheet it wins: the page silently keeps the
// older value for every visitor. This module is the comparison that keeps the two honest, and it compares EVERY
// inlined rule - the base element rules as well as the utility classes - because the base rules are where the copy has
// already drifted once (the sheet's heading reset is h1-h6, the copy said h1-h5).
//
// What is compared, and what is deliberately normalised away:
//   - @layer and @supports are walked into but not part of the key: a rule lifted out of `@layer utilities` still has
//     to declare the same thing, and Tailwind writes the --tw-* defaults under an @supports guard that is true in
//     every browser this app supports.
//   - @media IS part of the key. A rule the sheet applies only under `prefers-reduced-motion:reduce` or `hover:hover`
//     must keep that condition in the copy, or the copy applies it to everybody (it did: the reduced-motion duration
//     block and the hover underline were both inlined unconditionally).
//   - `:root` and `:host` are the same selector here, and @property initial values are folded into them, because
//     Tailwind v4 declares the --tw-* defaults in @property blocks instead of in :root.
//   - `*` matches `*,:before,:after,::backdrop`, because a universal rule applies to the element `*` names.
//   - Declaration order is ignored; a property's value is not.

/** Split on a separator at the top level, so commas inside :is(), [attr="a,b"] or a quoted string stay put. */
export function splitTopLevel(text, separator = ",") {
  const parts = [];
  let depth = 0;
  let quote = null;
  let current = "";
  for (let i = 0; i < text.length; i += 1) {
    const character = text[i];
    if (quote) {
      current += character;
      if (character === "\\") { current += text[i + 1] ?? ""; i += 1; continue; }
      if (character === quote) quote = null;
      continue;
    }
    if (character === '"' || character === "'") { quote = character; current += character; continue; }
    if (character === "(" || character === "[") depth += 1;
    else if (character === ")" || character === "]") depth -= 1;
    if (character === separator && depth === 0) { parts.push(current); current = ""; continue; }
    current += character;
  }
  parts.push(current);
  return parts.map(part => part.trim()).filter(Boolean);
}

/** A selector list, order-insensitive and whitespace-insensitive. */
export function canonicalSelector(selector) {
  return splitTopLevel(selector).map(part => part.replace(/\s+/g, " ").trim()).sort().join(",");
}

/** An at-rule chain, whitespace-insensitive and order-insensitive: `@media (min-width: 40rem)` === `@media(min-width:40rem)`. */
export function normalizeChain(chain) {
  return (Array.isArray(chain) ? chain : [chain])
    .filter(Boolean)
    .map(part => part.replace(/\s+/g, "").toLowerCase())
    .sort()
    .join("&&");
}

/** Declarations as property -> value, the last declaration of a property winning as it does in the cascade. */
export function declarations(body) {
  const out = new Map();
  for (const part of splitTopLevel(body, ";")) {
    const at = part.indexOf(":");
    if (at === -1) continue;
    const property = part.slice(0, at).trim();
    const value = part.slice(at + 1).trim().replace(/\s+/g, " ");
    if (property) out.set(property, value);
  }
  return out;
}

function matchingBrace(text, open) {
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    if (text[i] === "{") depth += 1;
    else if (text[i] === "}") { depth -= 1; if (depth === 0) return i; }
  }
  return text.length;
}

const CONDITIONAL = /^@(media|container)\b/i;
const KEYFRAMES = /^@(-webkit-)?keyframes\b/i;

/**
 * A stylesheet as `condition|selector -> declarations`, at any depth, plus the @property initial values.
 * Several rules with the same selector and condition merge, later declarations winning.
 */
export function parseSheet(css) {
  const rules = new Map();
  const properties = new Map();
  const walk = (text, chain) => {
    let i = 0;
    while (i < text.length) {
      const open = text.indexOf("{", i);
      if (open === -1) break;
      const prelude = text.slice(i, open).trim();
      const close = matchingBrace(text, open);
      const body = text.slice(open + 1, close);
      if (prelude.startsWith("@")) {
        if (/^@property\b/i.test(prelude)) {
          const name = /^@property\s+(\S+)/i.exec(prelude)?.[1];
          const initial = declarations(body).get("initial-value");
          if (name && initial !== undefined) properties.set(name.trim(), initial);
        } else if (!KEYFRAMES.test(prelude)) {
          walk(body, CONDITIONAL.test(prelude) ? [...chain, prelude.replace(/\s+/g, " ")] : chain);
        }
      } else {
        const key = `${normalizeChain(chain)}|${canonicalSelector(prelude)}`;
        const merged = rules.get(key) ?? new Map();
        for (const [property, value] of declarations(body)) merged.set(property, value);
        rules.set(key, merged);
      }
      i = close + 1;
    }
  };
  walk(css.replace(/\/\*[\s\S]*?\*\//g, ""), []);
  return { rules, properties };
}

/** The inlined constant as a list of {chain, selector, declarations}, at any depth. */
export function parseInlineCss(css, chain = []) {
  const out = [];
  let i = 0;
  while (i < css.length) {
    const open = css.indexOf("{", i);
    if (open === -1) break;
    const prelude = css.slice(i, open).trim();
    const close = matchingBrace(css, open);
    const body = css.slice(open + 1, close);
    if (prelude.startsWith("@")) {
      for (const inner of parseInlineCss(body, [...chain, prelude.replace(/\s+/g, " ")])) out.push(inner);
    } else {
      out.push({ chain, selector: canonicalSelector(prelude), declarations: declarations(body), source: prelude });
    }
    i = close + 1;
  }
  return out;
}

const isRootish = selector => selector.split(",").every(part => part === ":root" || part === ":host");
const isUniversal = selector => selector.split(",").every(part => part === "*");

const selectorParts = selector => selector.split(",").map(part => part.trim()).filter(Boolean);

function selectorMatches(inlineSelector, sheetSelector) {
  if (inlineSelector === sheetSelector) return true;
  if (isRootish(inlineSelector) && isRootish(sheetSelector)) return true;
  // `*` covers the sheet's `*,:before,:after,::backdrop` reset: the rule applies to the element either way.
  if (isUniversal(inlineSelector) && sheetSelector.split(",").every(part => part === "*" || /^::?(before|after|backdrop)$/.test(part))) return true;
  // The sheet may write one rule for a list that includes the element the copy names: it declares html's line-height
  // in `html,:host{...}`, and `:host` is inert in a plain document. Naming html alone is the same rule for the element
  // the copy applies to. Only `:host` may be the difference - a list naming other elements is a different rule, and
  // matching it would hide a drift between two selectors that really do differ.
  const sheetParts = selectorParts(sheetSelector);
  const inlineParts = selectorParts(inlineSelector);
  const extra = sheetParts.filter(part => !inlineParts.includes(part));
  if (extra.length > 0 && extra.every(part => part === ":host")) return true;
  return false;
}

/**
 * Compare the inlined rules with the sheet.
 * Returns { checked, problems: [{ selector, conditions, kind, detail }] } where kind is
 * "missing" (no sheet rule for that selector and condition), "drift" (a value disagrees or the sheet does not declare
 * it) or "incomplete" (a class rule the sheet declares more for: the copy would paint without those declarations).
 */
export function compareInlineToSheet(inlineRules, sheet, options = {}) {
  const problems = [];
  for (const rule of inlineRules) {
    const chain = normalizeChain(rule.chain);
    const candidates = [];
    for (const [key, sheetDeclarations] of sheet.rules) {
      const bar = key.indexOf("|");
      if (key.slice(0, bar) !== chain) continue;
      if (!selectorMatches(rule.selector, key.slice(bar + 1))) continue;
      candidates.push(sheetDeclarations);
    }
    if (candidates.length === 0) {
      problems.push({ selector: rule.source, conditions: rule.chain.join(" "), kind: "missing", detail: "no rule with this selector and condition in the built stylesheet" });
      continue;
    }
    // The sheet can spread one element's declarations over several rules that all apply to it: html is written twice,
    // once in the preflight `html,:host` block and once in the app's own `html` rule. The page gets the union, so the
    // union is what the copy is compared with. Every candidate matched the same element set above, so the merge cannot
    // borrow a declaration from a rule that would not apply.
    const merged = new Map();
    for (const candidate of candidates) for (const [property, value] of candidate) merged.set(property, value);
    if (isRootish(rule.selector)) for (const [name, value] of sheet.properties) if (!merged.has(name)) merged.set(name, value);
    const drift = [];
    for (const [property, value] of rule.declarations) {
      if (!merged.has(property)) drift.push(`${property}: inlined as "${value}", the sheet does not declare it`);
      else if (merged.get(property) !== value) drift.push(`${property}: inlined as "${value}", the sheet says "${merged.get(property)}"`);
    }
    if (drift.length === 0) continue;
    problems.push({ selector: rule.source, conditions: rule.chain.join(" "), kind: "drift", detail: drift.join("; ") });
  }
  // A copy has to be complete: a property the sheet adds and the copy omits is a declaration the page would paint
  // without, permanently, because the inlined copy wins. Three selector shapes are exempt, each for a stated reason:
  //   :root / :host  the sheet declares the whole Tailwind theme there (--color-*, --font-*, container sizes); the copy
  //                  carries the tokens this app's rules use, and requiring the theme would inline a design system.
  //   *              the sheet splits the universal reset across two rules (the --tw-* defaults and the box reset); each
  //                  half is complete for itself and together they are the whole.
  //   body           the sheet writes `background-color` in preflight and `background` in the app rule; the copy carries
  //                  the app rule, which is the one that wins.
  const EXEMPT = new Set([":root", ":host", "body"]);
  // html is written twice by the sheet - the preflight `html,:host` block and the app's own `html` rule - and the page
  // gets the union, so the union is what completeness is judged against. Six of the preflight declarations are left to
  // the sheet on purpose and are not required in the copy: body already carries the font, the snapshot has no <pre> or
  // form for the tab and feature settings to size, and the two tap-highlight hints do not affect layout. Everything
  // else the sheet declares for html IS required, because that is how the copy lost line-height:1.5 and painted the
  // listing 145px short of its final height.
  const HTML_FROM_SHEET_ONLY = new Set([
    "-webkit-text-size-adjust", "tab-size", "font-family", "font-feature-settings", "font-variation-settings",
    "-webkit-tap-highlight-color",
    // A document may say its snapshot does not need the line-height: the company page's snapshot has no list, form or
    // dense text block, and carrying it there measured 0.006 WORSE on that page's CLS, so it is left to the sheet.
    ...(options.htmlLineHeight === "optional" ? ["line-height"] : []),
  ]);
  // One element can be written by several of the copy's own rules - the base html rule and a route's html rule - and
  // the document gets the union, so completeness is judged on the union rather than on each rule alone.
  const copyBySelector = new Map();
  for (const rule of inlineRules) {
    const key = `${normalizeChain(rule.chain)}|${rule.selector}`;
    const merged = copyBySelector.get(key) ?? { chain: rule.chain, selector: rule.selector, source: rule.source, declarations: new Map() };
    for (const [property, value] of rule.declarations) merged.declarations.set(property, value);
    copyBySelector.set(key, merged);
  }
  const universal = part => part === "*" || /^::?(before|after|backdrop)$/.test(part);
  for (const rule of copyBySelector.values()) {
    const parts = rule.selector.split(",");
    if (parts.every(part => EXEMPT.has(part) || universal(part))) continue;
    const chain = normalizeChain(rule.chain);
    const merged = new Map();
    let found = false;
    for (const [key, sheetDeclarations] of sheet.rules) {
      const bar = key.indexOf("|");
      if (key.slice(0, bar) !== chain) continue;
      const sheetSelector = key.slice(bar + 1);
      if (sheetSelector !== rule.selector && !(rule.selector === "html" && selectorMatches(rule.selector, sheetSelector))) continue;
      found = true;
      for (const [property, value] of sheetDeclarations) merged.set(property, value);
    }
    if (!found) continue; // already reported as missing above
    const omitted = [...merged.keys()].filter(property => !rule.declarations.has(property)
      && !(rule.selector === "html" && HTML_FROM_SHEET_ONLY.has(property)));
    if (omitted.length > 0) {
      problems.push({ selector: rule.source, conditions: rule.chain.join(" "), kind: "incomplete", detail: `the sheet also declares ${omitted.join(", ")}, which the copy omits` });
    }
  }
  return { checked: inlineRules.length, problems };
}
