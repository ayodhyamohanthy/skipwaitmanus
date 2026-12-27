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

/** A stylesheet as selector -> declarations, top level and one level of @media. */
function rules(css) {
  const out = new Map();
  const add = (selector, body) => {
    const key = selector.trim();
    const decls = normalize(body);
    const prior = out.get(key);
    out.set(key, prior ? [...prior, ...decls].sort() : decls);
  };
  let i = 0;
  while (i < css.length) {
    const open = css.indexOf("{", i);
    if (open === -1) break;
    const selector = css.slice(i, open).trim();
    if (selector.startsWith("@media")) {
      const close = matchingBrace(css, open);
      const inner = css.slice(open + 1, close);
      let j = 0;
      while (j < inner.length) {
        const io = inner.indexOf("{", j);
        if (io === -1) break;
        const ic = matchingBrace(inner, io);
        add(`${selector} ${inner.slice(j, io).trim()}`, inner.slice(io + 1, ic));
        j = ic + 1;
      }
      i = close + 1;
      continue;
    }
    const close = matchingBrace(css, open);
    add(selector, css.slice(open + 1, close));
    i = close + 1;
  }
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

// 1 and 2: every rule we inline must still say what the sheet says.
for (const [selector, decls] of inlined) {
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
for (const token of emittedClasses()) {
  if (ALLOWED_UNSTYLED.has(token)) continue; // reason above
  const selector = selectorFor(token);
  const styled = [...inlined.keys()].some(key => key.split(/\s+/).includes(selector))
    || [...built.keys()].some(key => key.split(/\s+/).includes(selector));
  if (!styled) problems.push(`.${token}: emitted by shared/companySeoHtml.ts, no rule in the inlined CSS and none in the sheet`);
}

if (problems.length > 0) {
  console.error("check-company-critical-css: the inlined company snapshot CSS disagrees with the built stylesheet:");
  for (const problem of problems) console.error(`  ${problem}`);
  console.error("Copy the sheet's rule into shared/companySeoCriticalCss.ts, or fix the class the renderer emits.");
  process.exit(1);
}
console.log(`check-company-critical-css: ${inlined.size} inlined rules and ${emittedClasses().length} emitted classes agree with ${sheetFiles.join(", ")}.`);
