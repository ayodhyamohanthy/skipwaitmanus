import assert from "node:assert/strict";
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { resolve } from "node:path";

const folder = resolve("design/goal-ui/captures/d048-k-kit-privacy-link/bb40");
const json = name => JSON.parse(readFileSync(resolve(folder, name), "utf8"));
const baseline = json("baseline.json");
const before = json("before-browser.json");
const after = json("after-browser.json");
const navigation = json("navigation-browser.json");
const sha256 = value => createHash("sha256").update(value).digest("hex");
const source = readFileSync("client/src/pages/TrustPrivacy.tsx", "utf8");
const original = execFileSync("git", ["show", `${baseline.head}:client/src/pages/TrustPrivacy.tsx`], { encoding: "utf8" });
assert.equal(sha256(original), baseline.sourceSha256);
assert.equal(source, original
  .replace('import { Button } from "@/components/kit/button";', 'import { GoalButton } from "@/components/goal/GoalButton";')
  .replace('<Button asChild variant="outline" className="text-foreground"><Link href="/settings">Open privacy controls</Link></Button>', '<GoalButton asChild variant="outline"><Link href="/settings">Open privacy controls</Link></GoalButton>'));
const baseTest = execFileSync("git", ["show", `${baseline.head}:client/src/pages/trustPrivacy.test.tsx`], { encoding: "utf8" });
const currentTest = readFileSync("client/src/pages/trustPrivacy.test.tsx", "utf8");
const additions = '    const privacyControls = screen.getByRole("link", { name: "Open privacy controls" });\n' +
  '    expect(privacyControls.tagName).toBe("A");\n' +
  '    expect(privacyControls.getAttribute("data-testid")).toBe("goal-button");\n' +
  '    expect(privacyControls.classList.contains("brand-button")).toBe(false);\n' +
  '    expect(privacyControls.closest("button")).toBeNull();\n' +
  '    expect(privacyControls.hasAttribute("data-g-primary")).toBe(false);\n';
assert.equal(currentTest.replace(additions, ""), baseTest);
const oldRatchet = JSON.parse(execFileSync("git", ["show", `${baseline.head}:client/src/test/goalDesignRatchet.baseline.json`], { encoding: "utf8" }));
const currentRatchet = JSON.parse(readFileSync("client/src/test/goalDesignRatchet.baseline.json", "utf8"));
for (const value of Object.values(oldRatchet)) if (Array.isArray(value)) {
  for (let index = value.length - 1; index >= 0; index--) {
    if (value[index]?.file === "client/src/pages/TrustPrivacy.tsx") value.splice(index, 1);
  }
}
assert.deepEqual(currentRatchet, oldRatchet);
const comparisons = before.records.map((old, index) => {
  const next = after.records[index];
  const journey = navigation.records[index];
  assert.deepEqual(next.viewport, old.viewport);
  assert.equal(next.text, old.text);
  assert.equal(next.articleSha256, old.articleSha256);
  assert.deepEqual(next.links, old.links);
  assert.deepEqual(next.sectionHeadings, old.sectionHeadings);
  for (const record of [old, next, journey]) {
    assert.equal(record.documentWidth, record.viewport.width);
    assert.equal(record.control.tag, "A");
    assert.equal(record.control.href, "/settings");
    assert.equal(record.control.primary, false);
    assert.equal(record.control.enclosingButton, false);
    assert.equal(record.focus.active, true);
    assert.equal(record.focus.focusVisible, true);
    assert.equal(record.enterDestination, "/settings");
    assert.deepEqual(record.pageErrors, []);
  }
  assert.equal(next.control.testId, "goal-button");
  assert.ok(!next.control.className.includes("brand-button"));
  assert.equal(next.control.borderRadius, "6px");
  assert.equal(next.control.bounds.height, next.viewport.width < 1024 ? 44 : 40);
  assert.ok(next.control.bounds.x >= 0);
  assert.ok(next.control.bounds.x + next.control.bounds.width <= next.viewport.width);
  assert.equal(journey.clickDestination, "/settings");
  assert.equal(journey.signInHref, "/sign-in?returnTo=%2Fsettings%3Fsection%3Dprivacy");
  return { viewport: next.viewport, articleSha256: next.articleSha256, textAndLinksIdentical: true, allPriorAssertionsRetained: true, noOverflowOrPageException: true, afterBounds: next.control.bounds, clickAndEnterDestination: journey.clickDestination, guestPrivacySignInHref: journey.signInHref, focusVisible: true, inkFocusPassed: false, unchangedFocusOutline: next.focus.outline };
});
const files = readdirSync(folder).filter(name => name.endsWith(".png")).map(name => ({ file: name, sha256: sha256(readFileSync(resolve(folder, name))) }));
const result = { task: "D-048-K-kit-privacy-link", session: "GPT-6.1 Sol · bb40", handoffPreparedOn: "2026-12-06", originalVerificationOn: "2026-12-05", handoffBranch: "agent/session/bb40-privacy-link-handoff", landed: false, currentTaskHolder: false, baselineHead: baseline.head, checkedAt: new Date().toISOString(), exactAllowedSourceChange: true, exactSingleRatchetRemoval: true, priorTestCasesAndAssertionsUnchanged: true, comparisons, screenshots: files, limitations: ["Pre-existing global blue focus outline remains", "Missing local WorkOS configuration produces known console messages", "Full suite, exact-head CI, canonical/Sentry and signed-in acceptance unverified"] };
writeFileSync(resolve(folder, "receipt.json"), JSON.stringify(result, null, 2) + "\n");
console.log(JSON.stringify({ exactAllowedSourceChange: true, priorTestCasesAndAssertionsUnchanged: true, viewportsCompared: comparisons.length, screenshots: files.length, textLinksAndHeadingsEqual: true, noOverflowOrPageExceptions: true, clickAndEnterGuestJourneysPassed: true, inkFocusPassed: false }, null, 2));
