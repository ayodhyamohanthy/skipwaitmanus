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

function selectorMatches(inlineSelector, sheetSelector) {
  if (inlineSelector === sheetSelector) return true;
  if (isRootish(inlineSelector) && isRootish(sheetSelector)) return true;
  // `*` covers the sheet's `*,:before,:after,::backdrop` reset: the rule applies to the element either way.
  if (isUniversal(inlineSelector) && sheetSelector.split(",").every(part => part === "*" || /^::?(before|after|backdrop)$/.test(part))) return true;
  return false;
}

/**
 * Compare the inlined rules with the sheet.
 * Returns { checked, problems: [{ selector, conditions, kind, detail }] } where kind is
 * "missing" (no sheet rule for that selector and condition), "drift" (a value disagrees or the sheet does not declare
 * it) or "incomplete" (a class rule the sheet declares more for: the copy would paint without those declarations).
 */
export function compareInlineToSheet(inlineRules, sheet) {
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
    const drift = [];
    let complete = false;
    for (const candidate of candidates) {
      const merged = new Map(candidate);
      if (isRootish(rule.selector)) for (const [name, value] of sheet.properties) if (!merged.has(name)) merged.set(name, value);
      const wrong = [];
      for (const [property, value] of rule.declarations) {
        if (!merged.has(property)) wrong.push(`${property}: inlined as "${value}", the sheet does not declare it`);
        else if (merged.get(property) !== value) wrong.push(`${property}: inlined as "${value}", the sheet says "${merged.get(property)}"`);
      }
      if (wrong.length === 0) complete = true;
      else drift.push(...wrong);
    }
    if (complete) continue;
    problems.push({ selector: rule.source, conditions: rule.chain.join(" "), kind: "drift", detail: drift.join("; ") });
  }
  // A class rule is a copy of one utility rule, so the copy has to be complete: a property the sheet adds and the copy
  // omits is a declaration the page would paint without, permanently, because the inlined copy wins. Base element
  // rules are exempt - the sheet splits them across layers and @property, and the copy carries the tokens it needs.
  for (const rule of inlineRules) {
    if (!rule.selector.includes(".")) continue;
    const chain = normalizeChain(rule.chain);
    const merged = new Map();
    let found = false;
    for (const [key, sheetDeclarations] of sheet.rules) {
      const bar = key.indexOf("|");
      if (key.slice(0, bar) !== chain) continue;
      if (key.slice(bar + 1) !== rule.selector) continue;
      found = true;
      for (const [property, value] of sheetDeclarations) merged.set(property, value);
    }
    if (!found) continue; // already reported as missing above
    const omitted = [...merged.keys()].filter(property => !rule.declarations.has(property));
    if (omitted.length > 0) {
      problems.push({ selector: rule.source, conditions: rule.chain.join(" "), kind: "incomplete", detail: `the sheet also declares ${omitted.join(", ")}, which the copy omits` });
    }
  }
  return { checked: inlineRules.length, problems };
}
