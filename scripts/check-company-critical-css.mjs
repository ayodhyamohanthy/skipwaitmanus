// PERF-explore-company-lcp: COMPANY_SEO_CRITICAL_CSS (shared/companySeoCriticalCss.ts) is hand-copied from the built app
// stylesheet, and the /explore/<slug> document inlines it while the real sheet loads non-blocking. The inlined copy is
// unlayered and stays in the document, so where it disagrees with the sheet it wins for every visitor. Runs after
// `pnpm build` in the production build job and fails when:
//   1. an inlined rule - a utility class OR a base element rule - disagrees with the built sheet, or the sheet no
//      longer declares it, or the sheet declares it under a condition the copy dropped (the sheet moved and the copy
//      did not follow);
//   2. an inlined class rule omits a declaration the sheet now makes for that class;
//   3. a class shared/companySeoHtml.ts emits has no rule in the inlined CSS and none in the sheet either - the
//      signature of a rename that half-landed, where the class still renders and nothing styles it;
//   4. there is no built stylesheet to compare against.
// ALLOWED_UNSTYLED names the classes emitted with no rule anywhere on purpose, each with its reason.
//
// The comparison itself lives in scripts/companyCriticalCssParity.mjs, unit-tested by companyCriticalCssParity.test.ts
// including the failure it exists for: a declaration that moves in the sheet while the copy stays stale.
//
// Reproduce against a deployed sheet without a local build:
//   curl -sS https://skipwait.me<the sheet path from the /explore/<slug> document> -o /tmp/sheet.css
//   node scripts/check-company-critical-css.mjs /tmp/sheet.css
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { compareInlineToSheet, parseInlineCss, parseSheet } from "./companyCriticalCssParity.mjs";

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

// An explicit sheet path lets this run against a deployed build without a local one; otherwise read what `pnpm build`
// just wrote. No sheet at all is a failure, not a skip: a check that quietly passes without its evidence is the
// failure mode this script exists to end.
const explicit = process.argv.slice(2);
const sheetFiles = explicit.length > 0
  ? explicit
  : (existsSync(ASSETS) ? readdirSync(ASSETS).filter(name => /^index-.*\.css$/.test(name)).map(name => join(ASSETS, name)) : []);
if (sheetFiles.length === 0) {
  console.error(`check-company-critical-css: no built stylesheet under ${ASSETS}. Build first, or pass a sheet path.`);
  process.exit(1);
}
for (const file of sheetFiles) {
  if (!existsSync(file)) {
    console.error(`check-company-critical-css: no stylesheet at ${file}.`);
    process.exit(1);
  }
}

const sheet = parseSheet(sheetFiles.map(file => readFileSync(file, "utf8")).join("\n"));
const inlineRules = parseInlineCss(inlinedCss());
const { problems } = compareInlineToSheet(inlineRules, sheet);
const failures = problems.map(problem => ({
  line: `${problem.conditions ? `${problem.conditions} ` : ""}${problem.selector}: ${problem.detail}`,
  kind: problem.kind,
}));

// The emitted-class check: every class the renderer can paint must be styled by one side or the other.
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
  const styled = inlineRules.some(rule => mentions(rule.selector, escaped))
    || [...sheet.rules.values()].some(() => false)
    || [...sheet.rules.keys()].some(key => mentions(key.slice(key.indexOf("|") + 1), escaped));
  if (!styled) failures.push({ line: `.${token}: emitted by shared/companySeoHtml.ts, no rule in the inlined CSS and none in the sheet`, kind: "unstyled" });
}

if (failures.length > 0) {
  console.error(`check-company-critical-css: the inlined company snapshot CSS disagrees with ${sheetFiles.map(f => f.split("/").pop()).join(", ")}:`);
  for (const failure of failures) console.error(`  ${failure.line}`);
  console.error("Copy the sheet's rule into shared/companySeoCriticalCss.ts, condition included, or fix the class the renderer emits.");
  process.exit(1);
}
console.log(`check-company-critical-css: ${inlineRules.length} inlined rules (base and class) and ${emittedClasses().length} emitted classes agree with ${sheetFiles.map(f => f.split("/").pop()).join(", ")}.`);
