// @vitest-environment node
import { describe, expect, it } from "vitest";
import { keyboardStep, primaryNameProblems, settleAnimations, summarizeScan } from "./liveQaA11y.mjs";
import { planIssueActions } from "./qa-file-bugs.mjs";
import { installReadOnlyGuard, runA11y } from "./live-qa-a11y.mjs";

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
  // hiddenFromTree: an open modal set aria-hidden on the page behind it; Playwright's role query skips such a
  // control unless includeHidden is set, so its name could not be compared at all.
  function pageFor(controls: { text: string; accessibleName: string; role: string; visible?: boolean; hiddenFromTree?: boolean }[]) {
    return {
      locator: () => ({
        count: async () => controls.length,
        nth: (index: number) => ({
          isVisible: async () => controls[index].visible !== false,
          evaluate: async () => ({ text: controls[index].text, role: controls[index].role }),
          and: (query: { role: string; name: string; exact: boolean; includeHidden?: boolean }) => ({
            count: async () => query.exact && (!controls[index].hiddenFromTree || query.includeHidden === true) && query.role === controls[index].role && query.name === controls[index].accessibleName ? 1 : 0,
          }),
        }),
      }),
      getByRole: (role: string, options: { name: string; exact: boolean; includeHidden?: boolean }) => ({ role, ...options }),
    };
  }

  it("compares a primary behind an open phone sheet by its own name, not as a missing one (BUG-1948)", async () => {
    const page = pageFor([
      { text: "Find your company", accessibleName: "Find your company", role: "button", hiddenFromTree: true },
      { text: "Send referral request", accessibleName: "Send referral request", role: "button" },
    ]);
    expect(await primaryNameProblems(page)).toEqual([]);
  });

  it("still reports a mismatched primary behind an open sheet", async () => {
    const problems = await primaryNameProblems(pageFor([{ text: "Find your company", accessibleName: "Search", role: "button", hiddenFromTree: true }]));
    expect(problems).toEqual(["[data-g-primary] >> nth=0: primary accessible name differs from visible action text"]);
  });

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

describe("entrance animation settling (BUG-1948)", () => {
  type FakeAnimation = { endTime: number; playState: string; finished: Promise<unknown>; touched: string[] };
  const animation = (endTime: number, finished: Promise<unknown>, playState = "running"): FakeAnimation => ({ endTime, playState, finished, touched: [] });
  function locatorFor(animations: FakeAnimation[]) {
    const element = {
      getAnimations: (options: { subtree: boolean }) => options.subtree ? animations.map(item => new Proxy(item, {
        get(target, key) {
          if (key === "effect") return { getComputedTiming: () => ({ endTime: target.endTime }) };
          if (key === "finish" || key === "cancel" || key === "pause") return () => { target.touched.push(String(key)); };
          return target[key as keyof FakeAnimation];
        },
      })) : [],
    };
    return { evaluate: async <T, A>(fn: (element: never, arg: A) => T, arg: A) => fn(element as never, arg) };
  }

  it("waits for the composer's slide-in to end on its own before the keyboard walk", async () => {
    let end: (value: unknown) => void = () => {};
    const slide = animation(200, new Promise(resolve => { end = resolve; }));
    let settled: boolean | undefined;
    const waiting = settleAnimations(locatorFor([slide])).then(result => { settled = result; });
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(settled).toBeUndefined();
    end(undefined);
    await waiting;
    expect(settled).toBe(true);
    expect(slide.touched).toEqual([]);
  });

  it("ignores endless spinners and animations that already ended", async () => {
    const spinner = animation(Infinity, new Promise(() => {}));
    const done = animation(200, new Promise(() => {}), "finished");
    expect(await settleAnimations(locatorFor([spinner, done]))).toBe(true);
  });

  it("gives up after its bound instead of hanging, and reports it did not settle", async () => {
    const stalled = animation(200, new Promise(() => {}));
    expect(await settleAnimations(locatorFor([stalled]), { timeout: 20 })).toBe(false);
    expect(stalled.touched).toEqual([]);
  });

  it("refuses an unbounded wait", async () => {
    await expect(settleAnimations(locatorFor([]), { timeout: 0 })).rejects.toThrow();
    await expect(settleAnimations(locatorFor([]), { timeout: 60_000 })).rejects.toThrow();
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

describe("live page mutation firewall", () => {
  async function guard(url: string, method = "GET", navigation = false) {
    let handler: ((route: object) => Promise<void>) | undefined;
    const decisions: string[] = [];
    await installReadOnlyGuard({ route: async (_pattern: string, callback: (route: object) => Promise<void>) => { handler = callback; } });
    if (!handler) throw new Error("request guard was not installed");
    await handler({
      request: () => ({ url: () => url, method: () => method, isNavigationRequest: () => navigation }),
      continue: async () => { decisions.push("continue"); },
      abort: async () => { decisions.push("abort"); },
    });
    return decisions;
  }

  it("permits canonical documents/assets, but refuses external and administrator navigation", async () => {
    expect(await guard("https://skipwait.me/explore", "GET", true)).toEqual(["continue"]);
    expect(await guard("https://skipwait.me/assets/index.js")).toEqual(["continue"]);
    expect(await guard("https://skipwait.me/admin", "GET", true)).toEqual(["abort"]);
    expect(await guard("https://skipwait.me/api/admin/users")).toEqual(["abort"]);
    expect(await guard("https://outside.example.test/", "GET", true)).toEqual(["abort"]);
  });

  it("blocks sends, decisions, checkout and OTP email even if a keyboard action would submit one", async () => {
    for (const pathname of ["/api/company-referrals", "/api/company-referrals/7/claim", "/api/company-referrals/7/one-click-review", "/api/chargebee/banded/plan-checkout", "/api/auth/otp/send", "/api/auth/reviewer/sign-in"]) {
      expect(await guard(`https://skipwait.me${pathname}`, "POST"), pathname).toEqual(["abort"]);
    }
    expect(await guard("https://skipwait.me/api/company-referrals/7", "DELETE")).toEqual(["abort"]);
  });
});

describe("runner failure evidence", () => {
  it("saves explicit unverified coverage when Chromium cannot launch, without echoing secret-bearing errors", async () => {
    const files = new Map<string, string>();
    const secret = "fixture-secret-not-for-artifacts";
    const result = await runA11y({
      passwords: { seeker: secret },
      launch: async () => { throw new Error(`launch failed ${secret}`); },
      fetchText: async (url: string) => url.endsWith("/api/health/ready")
        ? JSON.stringify({ ok: true, state: "ready", commitSha: "a".repeat(40) })
        : `<meta name="git-commit" content="${"b".repeat(40)}">`,
      mkdir: async () => {},
      writeFile: async (file: string, text: string) => { files.set(file, text); },
      outDir: "/fixture-output",
    });
    expect(result.code).toBe(1);
    const evidence = files.get("/fixture-output/a11y/summary.json");
    expect(evidence).toBeDefined();
    expect(evidence).not.toContain(secret);
    const recorded = JSON.parse(evidence ?? "{}");
    expect(recorded.roles[0].routes).toContainEqual(expect.objectContaining({ route: "/run", fails: ["browser launch or accessibility execution failed"] }));
    for (const width of [1280, 390]) expect(recorded.roles[0].routes).toContainEqual(expect.objectContaining({ route: "/explore", width, fails: ["required screen was not scanned"] }));
    expect(recorded.roles.slice(1).every((role: { signIn: { ok: boolean } }) => !role.signIn.ok)).toBe(true);
  });

  it("records an unknown or moved release as a failure consumed by automatic issue filing", async () => {
    const result = await runA11y({ launch: async () => { throw new Error("no browser"); }, fetchText: async () => "{}", mkdir: async () => {}, writeFile: async () => {} });
    expect(result.summary.roles[0].routes).toContainEqual(expect.objectContaining({ route: "/release", fails: ["exact web/API releases were not ready and unchanged throughout the run"] }));
  });
});
