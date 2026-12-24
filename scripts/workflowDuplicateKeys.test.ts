// D-900: a duplicate key in one mapping makes GitHub refuse the whole workflow file ("This run likely
// failed because of a workflow file issue") and no job runs. The D-864 once-per-head step left two `if:`
// keys in the dispatch step of all three catch-up workflows, so every push to main produced three failed
// runs and no catch-up ever ran.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { duplicateMappingKeys, workflowDuplicateKeys } from "./workflowDuplicateKeys.mjs";

const workflowText = (file: string) => readFileSync(new URL(`../.github/workflows/${file}`, import.meta.url), "utf8");

describe("duplicateMappingKeys", () => {
  it("finds the two if keys the D-864 once-per-head step left in a dispatch step", () => {
    const broken = [
      "jobs:",
      "  catch-up:",
      "    steps:",
      "      - name: Dispatch Deploy API on main",
      "        if: steps.once.outputs.skip != 'true'",
      "        if: steps.owed.outputs.deploy == 'true'",
      "        run: gh workflow run deploy-api.yml --ref main",
      "",
    ].join("\n");
    expect(duplicateMappingKeys(broken)).toEqual([{ key: "if", line: 6, first: 5 }]);
  });

  it("passes one combined if key and repeated keys in different mappings", () => {
    const valid = [
      "jobs:",
      "  catch-up:",
      "    steps:",
      "      - name: Decide",
      "        id: owed",
      "        if: steps.once.outputs.skip != 'true'",
      "        run: node scripts/deployApiCatchUp.mjs",
      "      - name: Dispatch Deploy API on main",
      "        if: steps.once.outputs.skip != 'true' && steps.owed.outputs.deploy == 'true'",
      "        env:",
      "          GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}",
      "        run: gh workflow run deploy-api.yml --ref main",
      "",
    ].join("\n");
    expect(duplicateMappingKeys(valid)).toEqual([]);
  });

  it("ignores block scalar bodies, comments and flow mappings", () => {
    const valid = [
      "jobs:",
      "  catch-up:",
      "    steps:",
      "      - name: Report",
      "        run: |",
      "          if: not a key",
      "          if: still not a key",
      "        env: { A: '1', B: '2' }",
      "        # if: a comment",
      "",
    ].join("\n");
    expect(duplicateMappingKeys(valid)).toEqual([]);
  });

  it("finds a duplicate key inside a nested mapping", () => {
    const broken = [
      "jobs:",
      "  catch-up:",
      "    env:",
      "      A: one",
      "      A: two",
      "",
    ].join("\n");
    expect(duplicateMappingKeys(broken)).toEqual([{ key: "A", line: 5, first: 4 }]);
  });
});

describe("the repository workflows", () => {
  it("have no duplicate mapping keys, so GitHub accepts every workflow file", () => {
    expect(workflowDuplicateKeys()).toEqual([]);
  });

  it("keep one combined if key on each catch-up dispatch step", () => {
    for (const [file, step, condition] of [
      ["deploy-api-catch-up.yml", "- name: Dispatch Deploy API on main", "steps.once.outputs.skip != 'true' && steps.owed.outputs.deploy == 'true'"],
      ["deploy-web-catch-up.yml", "- name: Dispatch Deploy Web on main", "steps.once.outputs.skip != 'true' && steps.owed.outputs.deploy == 'true'"],
      ["release-verify-catch-up.yml", "- name: Dispatch Release verify on main", "steps.once.outputs.skip != 'true' && steps.owed.outputs.verify == 'true'"],
    ] as const) {
      const text = workflowText(file);
      const dispatch = text.slice(text.indexOf(step));
      expect(dispatch.match(/^ {8}if:/gm), file).toHaveLength(1);
      expect(dispatch, file).toContain(`        if: ${condition}\n`);
    }
  });
});
