// @vitest-environment node
// BUG #2661: /explore at 390 slow 4G measured LCP 4116–4408 ms. Static imports of AskDrawer and
// useAskComposer put the 22 KB-gzip composer chunk plus its drawer dependencies in explore.html's
// 39-module preload graph, competing with the app entry on slow 4G. They now live behind one
// lazy wrapper; this pin keeps a later edit from putting them back in the first-paint graph.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const read = (file: string) => readFileSync(path.resolve(import.meta.dirname, file), "utf8");

describe("Explore keeps the ask drawer off first paint (BUG #2661)", () => {
  const explore = read("../Explore.tsx");

  it("does not statically import AskDrawer or useAskComposer from Explore.tsx", () => {
    expect(explore).not.toMatch(/from\s+["']\.\/explore\/AskDrawer["']/);
    expect(explore).not.toMatch(/from\s+["']\.\/explore\/useAskComposer["']/);
    expect(explore).toMatch(/lazy\(\(\) => import\("\.\/explore\/ExploreAskDrawer"\)\)/);
  });

  it("loads AskDrawer and the composer together in the lazy wrapper", () => {
    const wrapper = read("./ExploreAskDrawer.tsx");
    expect(wrapper).toMatch(/from\s+["']\.\/AskDrawer["']/);
    expect(wrapper).toMatch(/from\s+["']\.\/useAskComposer["']/);
  });
});
