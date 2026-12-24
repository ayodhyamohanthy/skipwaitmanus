// AUDIT-page-identity (WCAG 2.4.2): every goal route names its own browser tab
// and shows exactly one h1. assertGoalPage checks a mounted page's heading; this
// static check keeps every goal page wired to a distinct title, so a new page
// cannot ship with the landing page's title (or no title) by accident.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { GOAL_PAGE_TITLES } from "./pageTitle";

const GOAL_DIR = __dirname;
const TITLE_CALL = /useGoalPageTitle\s*\(|useGoalTitle\s*\(|applySeo\s*\(/;

// Goal route pages without a GOAL_PAGE contract (their tests assert the contract
// inline): they must still name their own tab through a title call.
const OTHER_GOAL_ROUTE_PAGES = [
  "agents/GoalAgents.tsx",
  "alerts/GoalAlerts.tsx",
  "assistants/GoalApprove.tsx",
  "assistants/GoalAssistants.tsx",
  "assistants/GoalConnectAssistant.tsx",
  "assistants/GoalConnectAssistantRoute.tsx",
  "developers/GoalDeveloperConsole.tsx",
  "developers/GoalDevelopers.tsx",
  "invite/GoalInvite.tsx",
  "links/GoalPrivateLinkLanding.tsx",
  "onboarding/GoalOnboarding.tsx",
  "post-opportunity/GoalPostOpportunity.tsx",
  "referrer/GoalReferrerImpact.tsx",
  "seeker-small/GoalLanded.tsx",
  "seeker-small/GoalShareHub.tsx",
  "seeker-small/GoalSuggestCompany.tsx",
  "start/GoalStart.tsx",
];

function walk(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) files.push(...walk(path));
    else if (/\.tsx?$/.test(entry) && !/\.test\.tsx?$/.test(entry)) files.push(path);
  }
  return files;
}

/** Real route pages: files owning a GOAL_PAGE contract. */
function goalPageContractFiles(): string[] {
  return walk(GOAL_DIR).filter(file => /export\s+const\s+GOAL_PAGE\b/.test(readFileSync(file, "utf8")));
}

describe("goal page identity", () => {
  it("gives every title in the table a unique, non-empty value", () => {
    const entries = Object.entries(GOAL_PAGE_TITLES);
    expect(entries.length).toBeGreaterThan(0);
    for (const [, title] of entries) expect(title.trim().length).toBeGreaterThan(0);
    const values = entries.map(([, title]) => title);
    expect(new Set(values).size).toBe(values.length);
  });

  it("wires every goal route page to a title of its own", () => {
    const files = [
      ...goalPageContractFiles(),
      ...OTHER_GOAL_ROUTE_PAGES.map(rel => join(GOAL_DIR, rel)),
    ];
    const missing = files.filter(file => !TITLE_CALL.test(readFileSync(file, "utf8")));
    expect(missing).toEqual([]);
  });

  it("uses every title key it declares and never an undeclared key", () => {
    const declared = new Set(Object.keys(GOAL_PAGE_TITLES));
    const used = new Set<string>();
    for (const file of walk(GOAL_DIR)) {
      const source = readFileSync(file, "utf8");
      for (const match of Array.from(source.matchAll(/useGoalPageTitle\s*\(\s*"([^"]+)"\s*\)/g))) {
        used.add(match[1]);
        expect(declared.has(match[1]), `${file} names unknown title key "${match[1]}"`).toBe(true);
      }
    }
    const unused = Array.from(declared).filter(key => !used.has(key));
    expect(unused).toEqual([]);
  });
});
