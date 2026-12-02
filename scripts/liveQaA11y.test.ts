// @vitest-environment node
import { describe, expect, it } from "vitest";
import { keyboardStep, primaryNameProblems, summarizeScan } from "./liveQaA11y.mjs";
import { planIssueActions } from "./qa-file-bugs.mjs";

const node = (target: string[]) => ({ target, html: '<button data-private="not-for-evidence">Private content</button>' });
const violation = (id: string, impact: string, target = ["#commit"]) => ({ id, impact, nodes: [node(target)] });

describe("accessibility scan admission", () => {
  it("fails serious and critical rules with route, width and actionable selectors", () => {
    const result = summarizeScan({ route: "/requests", width: 390, violations: [violation("button-name", "critical"), violation("color-contrast", "serious", ["main", ".action"])] });
    expect(result.fails).toHaveLength(2);
    expect(result.fails.join("\n")).toMatch(/\/requests.*390.*button-name.*#commit/);
    expect(result.fails.join("\n")).toMatch(/color-contrast.*main.*\.action/);
    expect(JSON.stringify(result)).not.toContain("Private content");
  });

  it("keeps minor and moderate violations visible without failing the scan", () => {
    const result = summarizeScan({ route: "/help", width: 1280, violations: [violation("landmark-one-main", "moderate"), violation("region", "minor")] });
    expect(result.fails).toEqual([]);
    expect(result.findings).toHaveLength(2);
    expect(result.findings.join("\n")).toContain("1280");
  });

  it("does not publish selector attribute values, query strings, email addresses or raw axe nodes", () => {
    const result = summarizeScan({ route: "/ask?token=private-token", width: 390, violations: [violation("label", "serious", ['a[href="/r/private-token?email=private@example.test"]'])] });
    const evidence = JSON.stringify(result);
    expect(evidence).not.toMatch(/private-token|private@example\.test|data-private|html/);
    expect(evidence).toContain("label");
  });

  it("refuses malformed or unknown-severity results rather than reporting a passing scan", () => {
    expect(() => summarizeScan({ route: "/jobs", width: 390, violations: null })).toThrow();
    expect(() => summarizeScan({ route: "/jobs", width: 390, violations: [violation("label", "unexpected")] })).toThrow();
  });
});

function keyboardFixture(states: { selector: string; visible?: boolean; focusVisible?: boolean; insideDialog?: boolean }[]) {
  let index = -1;
  const presses: string[] = [];
  return {
    presses,
    page: {
      keyboard: { press: async (key: string) => { presses.push(key); index = (index + 1) % states.length; } },
      locator: (selector: string) => ({
        count: async () => states.some(state => state.selector === selector) ? 1 : 0,
        isVisible: async () => states.some(state => state.selector === selector && state.visible !== false),
        evaluate: async () => states[index]?.selector === selector,
      }),
      evaluate: async () => {
        const state = states[index];
        return { selector: state?.selector ?? "body", visible: state?.visible !== false, focusVisible: state?.focusVisible !== false, insideDialog: state?.insideDialog !== false };
      },
    },
  };
}

describe("keyboard-only step safety", () => {
  it("reaches the target with Tab, then activates only the requested safe key", async () => {
    const fixture = keyboardFixture([{ selector: "#first" }, { selector: "#search" }]);
    const result = await keyboardStep(fixture.page, { selector: "#search", activate: "Enter", maxTabs: 4 });
    expect(result.ok).toBe(true);
    expect(fixture.presses).toEqual(["Tab", "Tab", "Enter"]);
  });

  it("stops on a missing focus indicator instead of skipping to a later target", async () => {
    const fixture = keyboardFixture([{ selector: "#first", focusVisible: false }, { selector: "#commit" }]);
    const result = await keyboardStep(fixture.page, { selector: "#commit", maxTabs: 4 });
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/focus/i);
    expect(fixture.presses).toEqual(["Tab"]);
  });

  it("rejects focus behind an open dialog without activating the target", async () => {
    const fixture = keyboardFixture([{ selector: "#background", insideDialog: false }, { selector: "#dialog-commit" }]);
    const result = await keyboardStep(fixture.page, { selector: "#dialog-commit", maxTabs: 4 });
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/dialog/i);
    expect(fixture.presses).toEqual(["Tab"]);
  });

  it("fails an unreachable target at the bounded tab limit, without clicking or submitting", async () => {
    const fixture = keyboardFixture([{ selector: "#first" }, { selector: "#second" }]);
    const result = await keyboardStep(fixture.page, { selector: "#commit", maxTabs: 3 });
    expect(result.ok).toBe(false);
    expect(fixture.presses).toEqual(["Tab", "Tab", "Tab"]);
  });

  it("refuses an unapproved key before interacting with the page", async () => {
    const fixture = keyboardFixture([{ selector: "#commit" }]);
    await expect(keyboardStep(fixture.page, { selector: "#commit", activate: "Control+Enter" })).rejects.toThrow();
    expect(fixture.presses).toEqual([]);
  });
});

describe("primary action names", () => {
  function pageFor(controls: { text: string; accessibleName: string; role: string; visible?: boolean }[]) {
    return {
      locator: () => ({
        count: async () => controls.length,
        nth: (index: number) => ({
          isVisible: async () => controls[index].visible !== false,
          evaluate: async () => ({ text: controls[index].text, role: controls[index].role }),
          and: (query: { role: string; name: string; exact: boolean }) => ({ count: async () => query.exact && query.role === controls[index].role && query.name === controls[index].accessibleName ? 1 : 0 }),
        }),
      }),
      getByRole: (role: string, options: { name: string; exact: boolean }) => ({ role, ...options }),
    };
  }

  it("checks the computed button and link names, without treating an off-screen alternative as the active commit", async () => {
    const page = pageFor([
      { text: "Send referral request", accessibleName: "Send referral request", role: "button" },
      { text: "Request a referral", accessibleName: "Request a referral", role: "link" },
      { text: "Hidden", accessibleName: "Mismatch", role: "button", visible: false },
    ]);
    expect(await primaryNameProblems(page)).toEqual([]);
  });

  it("reports a primary name mismatch without publishing either name", async () => {
    const problems = await primaryNameProblems(pageFor([{ text: "Private visible phrase", accessibleName: "Different private phrase", role: "button" }]));
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/\[data-g-primary\].*accessible name/);
    expect(problems[0]).not.toMatch(/Private visible|Different private/);
  });
});

describe("automatic accessibility issue isolation", () => {
  const issue = (role: string, number: number) => ({ number, body: `<!-- live-qa-key: ${role}:/jobs -->` });
  const summary = (role: string, fails: string[]) => ({ roles: [{ role, signIn: { ok: true }, routes: [{ route: "/jobs", width: 390, status: 200, fails }] }] });

  it("does not close an accessibility defect when navigation alone passes", () => {
    const actions = planIssueActions({ summary: summary("seeker", []), openIssues: [issue("a11y-seeker", 1)], runUrl: "https://example.test/run/1" });
    expect(actions).toEqual([]);
  });

  it("keeps rule/selector/width evidence in a deduplicated failure and closes it only after an a11y pass", () => {
    const failure = "/jobs | 390px | button-name (critical) | #commit";
    const current = [issue("a11y-public", 2), issue("seeker", 3)];
    const failed = planIssueActions({ summary: summary("a11y-public", [failure]), openIssues: current, runUrl: "https://example.test/run/2" });
    expect(failed).toEqual([expect.objectContaining({ kind: "comment", number: 2, body: expect.stringContaining(failure) })]);
    expect(planIssueActions({ summary: summary("a11y-public", []), openIssues: current, runUrl: "https://example.test/run/3" })).toEqual([expect.objectContaining({ kind: "close", number: 2 })]);
  });
});
