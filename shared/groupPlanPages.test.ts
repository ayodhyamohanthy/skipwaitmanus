import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { GROUP_PLAN_PAGE_ROUTES, GROUP_PLAN_PAGES_ENABLED, isGroupPlanPagePath } from "./groupPlanPages";

const root = path.resolve(import.meta.dirname, "..");

describe("the edge half of the Group Plan page switch (GROUP-buyer-ui, D-826)", () => {
  it("matches the client switch the Pages build ships", () => {
    const workflow = readFileSync(path.join(root, ".github/workflows/deploy-pages.yml"), "utf8");
    const values = [...workflow.matchAll(/^\s*VITE_GROUP_PLAN:\s*"(true|false)"\s*$/gm)].map(match => match[1]);
    expect(values).toHaveLength(1);
    expect(values[0]).toBe(String(GROUP_PLAN_PAGES_ENABLED));
  });

  it("names every Group Plan page App.tsx routes, and nothing else", () => {
    const app = readFileSync(path.join(root, "client/src/App.tsx"), "utf8");
    const routed = [...app.matchAll(/<Route path="(\/groups[^"]*)">/g)].map(match => match[1]);
    expect(routed.sort()).toEqual(["/groups", "/groups/claim", "/groups/claim/:token", "/groups/permissions"]);
    for (const route of routed) expect(isGroupPlanPagePath(route!.replace(":token", "a1b2c3"))).toBe(true);
    for (const route of GROUP_PLAN_PAGE_ROUTES) expect(isGroupPlanPagePath(route)).toBe(true);
    for (const pathname of ["/groups/", "/groups/claim/", "/groups/claim/a1b2c3/", "/groups/permissions/"]) expect(isGroupPlanPagePath(pathname)).toBe(true);
    for (const pathname of ["/group", "/groupsx", "/groups/quote/1", "/groups/claim/a/b", "/groups//claim", "/explore/groups", "/"]) expect(isGroupPlanPagePath(pathname)).toBe(false);
  });
});
