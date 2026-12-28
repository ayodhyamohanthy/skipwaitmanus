// @vitest-environment node
// BUG-4356 round 2: the /requests slow-4G LCP at 390 is the page heading. The prerendered /requests
// snapshot is revealed before React mounts. When its heading had no rule it kept the browser default
// (32px), so the later 36px screen heading was a larger element and recorded a new LCP (4256 ms).
// The snapshot heading now carries the screen heading's rule, so its early paint is the LCP.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { entrySnapshots } from "./prerender-public-pages";

const ROOT = path.resolve(__dirname, "..");
const CSS = readFileSync(path.join(ROOT, "client/src/index.css"), "utf8");
const PAGE = readFileSync(path.join(ROOT, "client/src/pages/MyRequests.tsx"), "utf8");
const SCREEN_SELECTOR = '[data-skipwait-screen="my-requests"] h1';
const SNAPSHOT_SELECTOR = '[data-skipwait-snapshot="requests"] h1';

interface CssRule { readonly selectors: readonly string[]; readonly body: string }

const stripComments = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, "");

/** Direct rules of a CSS block, each with its comma-separated selector list and inner rules for a media block. */
function rulesIn(block: string): CssRule[] {
  const rules: CssRule[] = [];
  let at = 0;
  while (at < block.length) {
    const open = block.indexOf("{", at);
    if (open < 0) break;
    const prelude = stripComments(block.slice(at, open)).trim();
    let depth = 0;
    let end = open;
    for (; end < block.length; end += 1) {
      if (block[end] === "{") depth += 1;
      else if (block[end] === "}") { depth -= 1; if (depth === 0) break; }
    }
    const body = block.slice(open + 1, end);
    if (prelude.startsWith("@media")) rules.push(...rulesIn(body));
    else if (prelude) rules.push({ selectors: prelude.split(",").map(selector => selector.trim()), body: body.trim() });
    at = end + 1;
  }
  return rules;
}

const topLevelRules = rulesIn(stripComments(CSS).replace(/\s+/g, " "));

/** The declarations of every rule that names `selector` (top level or inside a media query). */
function declarationsFor(selector: string): string[] {
  return rulesIn(stripComments(CSS)).filter(rule => rule.selectors.includes(selector)).map(rule => rule.body);
}

describe("the prerendered /requests heading is the phone LCP (BUG-4356 round 2)", () => {
  it("renders the screen heading in the /requests snapshot revealed before React mounts", () => {
    const snapshot = entrySnapshots().find(page => page.route === "/requests");
    expect(snapshot).toBeDefined();
    const heading = /^<main data-skipwait-snapshot="requests"><h1>([^<]+)<\/h1>/.exec(snapshot!.markup)?.[1];
    expect(heading).toBeTruthy();
    // The snapshot's heading is the screen's own heading, so the early paint is the page's real text.
    expect(PAGE).toContain(`>${heading}<`);
  });

  it("gives the snapshot heading the screen heading's desktop and 390px typography", () => {
    const screen = declarationsFor(SCREEN_SELECTOR);
    const snapshot = declarationsFor(SNAPSHOT_SELECTOR);
    expect(screen.length).toBe(2);
    expect(snapshot).toEqual(screen);
    expect(snapshot.filter(body => body.includes("font-size:44px"))).toHaveLength(1);
    expect(snapshot.filter(body => body.includes("font-size:36px"))).toHaveLength(1);
    expect(topLevelRules.some(rule => rule.selectors.includes(SCREEN_SELECTOR) && rule.selectors.includes(SNAPSHOT_SELECTOR))).toBe(true);
  });
});
