// PERF-explore-company-lcp: COMPANY_SEO_CRITICAL_CSS (shared/companySeoCriticalCss.ts) is hand-copied from the built app
// stylesheet, and the /explore/<slug> document inlines it while the real sheet loads non-blocking. If the sheet moves a
// declaration and the copy does not follow, the snapshot paints one way and restyles when the sheet lands - the defect
// this rewrite exists to avoid. Runs after `pnpm build` in the production build job and fails when:
//   1. an inlined class rule disagrees with the built sheet (the sheet moved and the copy did not);
//   2. an inlined class rule is no longer in the built sheet at all;
//   3. a class shared/companySeoHtml.ts emits has no rule in the inlined CSS and none in the sheet either - the
//      signature of a rename that half-landed, where the class still renders and nothing styles it;
//   4. there is no built stylesheet to compare against.
// ALLOWED_UNSTYLED names the classes emitted with no rule anywhere on purpose, each with its reason.
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();
const MODULE = join(ROOT, "shared/companySeoCriticalCss.ts");
const RENDERER = join(ROOT, "shared/companySeoHtml.ts");
const ASSETS = join(ROOT, "dist/public/assets");

// A class may be emitted with no rule on either side only for a stated reason, and the reason has to say why it cannot
// be inlined. An allowlist without reasons becomes a list of everything and the check stops checking.
const ALLOWED_UNSTYLED = new Map([
  ["text-g-title", "the app stylesheet has no rule for it either (shared/companySeoCriticalCss.test.ts records the same), "
    + "so it paints exactly as it does today; inlining a rule we invent would change the page"],
]);

/** The module's own source, evaluated for its constant. It is our source, and it has no imports. */
function inlinedCss() {
  // Only the constant definitions, not the TypeScript function below them.
  const source = readFileSync(MODULE, "utf8").replace(/^export /gm, "").split(/\n(?=function )/)[0];
  return new Function(`${source}\nreturn COMPANY_SEO_CRITICAL_CSS;`)();
}

function matchingBrace(text, open) {
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    if (text[i] === "{") depth += 1;
    else if (text[i] === "}") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return text.length;
}

/** Declarations as a sorted set: a sheet may emit the same declarations in another order. */
function normalize(body) {
  return body
    .split(";")
    .map(part => part.trim().replace(/\s+/g, " "))
    .filter(Boolean)
    .sort();
}

/**
 * A stylesheet as selector -> declarations, at any depth. At-rule blocks (layers, supports, media, container) are
 * descended into and their condition is dropped from the key, because a class rule in `@layer utilities` still has to
 * say the same thing as the copy taken from it; only the declaration text is compared. Keyframes are skipped.
 */
/** Selectors are compared with their whitespace normalised, so `h1, h2` and `h1,h2` are the same selector. */
const key = selector => selector.trim().replace(/\s*,\s*/g, ",").replace(/\s+/g, " ");

function rules(css) {
  const out = new Map();
  const add = (selector, body) => {
    const name = key(selector);
    const decls = normalize(body);
    const prior = out.get(name);
    out.set(name, prior ? [...prior, ...decls].sort() : decls);
  };
  const walk = text => {
    let i = 0;
    while (i < text.length) {
      const open = text.indexOf("{", i);
      if (open === -1) break;
      const selector = text.slice(i, open).trim();
      const close = matchingBrace(text, open);
      if (selector.startsWith("@")) {
        if (!/^@(-webkit-)?keyframes/.test(selector)) walk(text.slice(open + 1, close));
      } else {
        add(selector, text.slice(open + 1, close));
      }
      i = close + 1;
    }
  };
  walk(css);
  return out;
}

/** The class tokens the snapshot renderer emits, read from its own markup. */
function emittedClasses() {
  const source = readFileSync(RENDERER, "utf8");
  const tokens = new Set();
  for (const match of source.matchAll(/\bclass(?:Name)?\s*=\s*["']([^"']*)["']/g)) {
    // Template placeholders (`${TEXT_LINK}`) are not classes.
    for (const token of match[1].split(/\s+/)) if (token && !/[$(){}]/.test(token)) tokens.add(token);
  }
  return [...tokens];
}

/** Tailwind's escaping: `mt-2`, `max-w-[696px]`, `gdesk:px-8` -> the selector the sheet writes. */
const selectorFor = token => "." + token.replace(/[:[\]./%]/g, character => `\\${character}`);

const sheetFiles = existsSync(ASSETS) ? readdirSync(ASSETS).filter(name => /^index-.*\.css$/.test(name)) : [];
if (sheetFiles.length === 0) {
  console.error(`check-company-critical-css: no built stylesheet under ${ASSETS}. Build first.`);
  process.exit(1);
}

const built = rules(sheetFiles.map(name => readFileSync(join(ASSETS, name), "utf8")).join("\n"));
const inlined = rules(inlinedCss());
const problems = [];

// 1 and 2: every class rule we inline must still be in the sheet and still say the same thing. The base element rules
// (:root, html, body, a, the heading and list resets) are not compared: Tailwind v4 writes them across layers,
// @property blocks and differently-shaped selectors - the sheet's heading reset is `h1,...,h5,h6` where the copy says
// `h1,...,h5` - so an exact test there fails on rules that paint the same way. That drift is reported separately in
// the PR rather than papered over by this script.
const isClassRule = selector => selector.includes(".");
for (const [selector, decls] of inlined) {
  if (!isClassRule(selector)) continue;
  const theirs = built.get(selector);
  if (!theirs) {
    problems.push(`${selector}: inlined, but no longer in the built stylesheet`);
    continue;
  }
  const missing = decls.filter(decl => !theirs.includes(decl));
  if (missing.length > 0) {
    problems.push(`${selector}: inlined "${decls.join("; ")}" but the sheet says "${theirs.join("; ")}"`);
  }
}

// 3: every class the renderer emits must be styled by one side or the other.
const mentions = (selector, escaped) => {
  let from = 0;
  for (;;) {
    const at = selector.indexOf(escaped, from);
    if (at === -1) return false;
    // The class ends where the selector stops naming it: a pseudo-class, a combinator, a closing paren or a space.
    const next = selector[at + escaped.length] ?? "";
    if (!/[\w-]/.test(next)) return true;
    from = at + escaped.length;
  }
};
for (const token of emittedClasses()) {
  if (ALLOWED_UNSTYLED.has(token)) continue; // reason above
  const escaped = selectorFor(token);
  const styled = [...inlined.keys()].some(key => mentions(key, escaped))
    || [...built.keys()].some(key => mentions(key, escaped));
  if (!styled) problems.push(`.${token}: emitted by shared/companySeoHtml.ts, no rule in the inlined CSS and none in the sheet`);
}

if (problems.length > 0) {
  console.error("check-company-critical-css: the inlined company snapshot CSS disagrees with the built stylesheet:");
  for (const problem of problems) console.error(`  ${problem}`);
  console.error("Copy the sheet's rule into shared/companySeoCriticalCss.ts, or fix the class the renderer emits.");
  process.exit(1);
}
console.log(`check-company-critical-css: ${inlined.size} inlined rules and ${emittedClasses().length} emitted classes agree with ${sheetFiles.join(", ")}.`);
