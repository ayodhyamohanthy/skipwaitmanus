// PERF-explore-company-lcp / PERF-explore-critical-css: two documents inline a hand-copied slice of the built app
// stylesheet and load the real sheet non-blocking - the /explore/<slug> company pages and the /explore listing. The
// inlined copy is unlayered and stays in the document, so where it disagrees with the sheet it wins for every visitor.
// Runs after `pnpm build` in the production build job and fails when:
//   1. an inlined rule - a utility class OR a base element rule - disagrees with the built sheet, or the sheet no
//      longer declares it, or the sheet declares it under a condition the copy dropped (the sheet moved and the copy
//      did not follow);
//   2. an inlined class rule omits a declaration the sheet now makes for that class;
//   3. a class a server renderer emits has no rule in either copy and none in the sheet either - the signature of a
//      rename that half-landed, where the class still renders and nothing styles it;
//   4. there is no built stylesheet to compare against.
// ALLOWED_UNSTYLED names the classes emitted with no rule anywhere on purpose, each with its reason.
//
// The comparison itself lives in scripts/companyCriticalCssParity.mjs, unit-tested by companyCriticalCssParity.test.ts
// including the failure it exists for: a declaration that moves in the sheet while the copy stays stale.
//
// Reproduce against a deployed sheet without a local build:
//   curl -sS https://skipwait.me<the sheet path from the document> -o /tmp/sheet.css
//   node scripts/check-company-critical-css.mjs /tmp/sheet.css
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { canonicalSelector, compareInlineToSheet, parseInlineCss, parseSheet } from "./companyCriticalCssParity.mjs";

const ROOT = process.cwd();
const ASSETS = join(ROOT, "dist/public/assets");

/** Every module whose constant is inlined into a document, and the renderers whose emitted classes must be styled. */
const COPIES = [
  { module: "shared/companySeoCriticalCss.ts", constant: "COMPANY_SEO_CRITICAL_CSS", label: "company page",
    renderers: ["shared/companySeoHtml.ts"],
    // The company snapshot paints no list, form or dense text block, and carrying the sheet's html line-height there
    // measured 0.006 worse on that page's CLS (mobile, 4x CPU, 1.6Mbps/150ms, N=3: 0.3210 without it, 0.3270 with).
    // The listing's snapshot needs it: without it the page paints 145px short. Each copy declares what its own document
    // needs, and completeness only requires what this entry asks for.
    htmlLineHeight: "optional" },
  { module: "shared/exploreCriticalCss.ts", constant: "EXPLORE_CRITICAL_CSS", label: "explore listing",
    renderers: ["shared/exploreDemandHtml.ts", "shared/exploreQueryHtml.ts"],
    // Rules the listing's first paint cannot do without, so deleting one fails here rather than showing up as a layout
    // shift nobody is measuring. Both were found the hard way: without the line-height the snapshot paints 145px short
    // of its final height, and without the form reset its search input is 9px short. Drift in either value is caught by
    // the comparison above; this catches the rule going away.
    mustInline: ["html", "button,input,select,optgroup,textarea"] },
];

// A class may be emitted with no rule on either side only for a stated reason, and the reason has to say why it cannot
// be inlined. An allowlist without reasons becomes a list of everything and the check stops checking.
const ALLOWED_UNSTYLED = new Map([
  ["text-g-title", "the app stylesheet has no rule for it either (shared/companySeoCriticalCss.test.ts records the same), "
    + "so it paints exactly as it does today; inlining a rule we invent would change the page"],
]);

/** The module's own source, evaluated for its constant. It is our source, and it has no imports beyond its own siblings. */
function constantOf(modulePath, constant) {
  const source = readFileSync(join(ROOT, modulePath), "utf8");
  // The base rules live in their own module so both copies share one of them.
  const base = readFileSync(join(ROOT, "shared/criticalBaseCss.ts"), "utf8").replace(/^export /gm, "").split(/\n(?=export )/)[0];
  const own = source.replace(/^export /gm, "").replace(/^import .*$/gm, "").split(/\n(?=function )/)[0];
  return new Function(`${base}\n${own}\nreturn ${constant};`)();
}

/** The class tokens a renderer emits, read from its own markup. */
function emittedClasses(rendererPath) {
  const source = readFileSync(join(ROOT, rendererPath), "utf8");
  const tokens = new Set();
  for (const match of source.matchAll(/\bclass(?:Name)?\s*=\s*["'`]([^"'`]*)["'`]/g)) {
    // Template placeholders (`${TEXT_LINK}`) are not classes.
    for (const token of match[1].split(/\s+/)) if (token && !/[$(){}]/.test(token)) tokens.add(token);
  }
  return [...tokens];
}

/** Tailwind's escaping: `mt-2`, `max-w-[696px]`, `gdesk:px-8` -> the selector the sheet writes. */
const selectorFor = token => "." + token.replace(/[:[\]./%]/g, character => `\\${character}`);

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
const failures = [];
let checkedRules = 0;
let checkedClasses = 0;
for (const copy of COPIES) {
  const inlineRules = parseInlineCss(constantOf(copy.module, copy.constant));
  checkedRules += inlineRules.length;
  const { problems } = compareInlineToSheet(inlineRules, sheet, { htmlLineHeight: copy.htmlLineHeight });
  for (const problem of problems) {
    failures.push({
      line: `${copy.label} (${copy.module}) ${problem.conditions ? `${problem.conditions} ` : ""}${problem.selector}: ${problem.detail}`,
    });
  }
  for (const selector of copy.mustInline ?? []) {
    if (!inlineRules.some(rule => rule.selector === canonicalSelector(selector))) {
      failures.push({ line: `${copy.label} (${copy.module}) ${selector}: this document's first paint needs this rule inlined and the copy does not carry it` });
    }
  }
  for (const renderer of copy.renderers) {
    const classes = emittedClasses(renderer);
    checkedClasses += classes.length;
    for (const token of classes) {
      if (ALLOWED_UNSTYLED.has(token)) continue; // reason above
      const escaped = selectorFor(token);
      const styled = inlineRules.some(rule => mentions(rule.selector, escaped))
        || [...sheet.rules.keys()].some(key => mentions(key.slice(key.indexOf("|") + 1), escaped));
      if (!styled) failures.push({ line: `${copy.label} .${token}: emitted by ${renderer}, no rule in the inlined CSS and none in the sheet` });
    }
  }
}

if (failures.length > 0) {
  console.error(`check-company-critical-css: the inlined CSS disagrees with ${sheetFiles.map(f => f.split("/").pop()).join(", ")}:`);
  for (const failure of failures) console.error(`  ${failure.line}`);
  console.error("Copy the sheet's rule into the copy, condition included, or fix the class the renderer emits.");
  process.exit(1);
}
console.log(`check-company-critical-css: ${checkedRules} inlined rules (base and class) across ${COPIES.length} documents and ${checkedClasses} emitted classes agree with ${sheetFiles.map(f => f.split("/").pop()).join(", ")}.`);
