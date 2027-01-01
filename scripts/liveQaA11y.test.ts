// @vitest-environment node
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { keyboardStep, primaryNameProblems, remeasureBottomBarTargets, settleAnimations, settleScroll, summarizeScan } from "./liveQaA11y.mjs";
import { planIssueActions } from "./qa-file-bugs.mjs";
import { A11Y_DEMO_NOTE, SIGNED_IN, PUBLIC, SEARCH, createA11yDemoRequest, demoRequestLinkSelector, installReadOnlyGuard, runA11y, withdrawA11yDemoRequests } from "./live-qa-a11y.mjs";

const root = path.resolve(__dirname, "..");
const node = (target: string[]) => ({ target, html: '<button data-private="not-for-evidence">Private content</button>' });
const violation = (id: string, impact: string, target = ["#commit"]) => ({ id, impact, nodes: [node(target)] });

const SEEKER_ROUTES_COVERED = ["/work", "/onboarding", "/share", "/warm-paths", "/thread", "/premium", "/developer-console", "/start", "/suggest-company", "/forgot-password", "/reset-password"];

describe("signed-in route coverage (QA-seeker-routes-live-coverage)", () => {
  it("scans the safe seeker routes signed in at 1280 and 390, keeping /requests and /ask", () => {
    for (const route of ["/requests", "/ask", ...SEEKER_ROUTES_COVERED]) expect(SIGNED_IN.seeker).toContain(route);
  });

  it("lists only static safe routes: never /admin and never a parameterized path that needs a run-owned id", () => {
    const routes = [...PUBLIC, ...Object.values(SIGNED_IN).flat()];
    expect(routes.some(route => route.startsWith("/admin"))).toBe(false);
    expect(routes.some(route => /(?:^|\/):/.test(route))).toBe(false);
    const app = readFileSync(path.join(root, "client/src/App.tsx"), "utf8");
    for (const route of [...SIGNED_IN.seeker, ...SIGNED_IN.referrer]) expect(app, route).toContain(`path="${route}"`);
  });
});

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

describe("the demo request's inbox link", () => {
  it("targets only this run's request, first in reading order, because the inbox links a fresh request twice", () => {
    expect(demoRequestLinkSelector(4242)).toBe('a[href="/conversation/4242?from=inbox"] >> nth=0');
  });

  it("refuses an id that is not a positive whole number, so it can never match another request", () => {
    for (const bad of [0, -1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1]) expect(() => demoRequestLinkSelector(bad)).toThrow();
  });
});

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

  // Issue #3729: reduced motion sets transition-duration: .01ms on every element, which activates the initial
  // transition-property: all; the focus ring's box-shadow is still transparent on the first frame after Tab.
  // The walk waits for the focused element's finite animations before measuring the snapshot.
  it("waits for the focus ring transition before measuring the snapshot (issue #3729)", async () => {
    let settled = false;
    const presses: string[] = [];
    const page = {
      keyboard: { press: async (key: string) => { presses.push(key); } },
      locator: () => ({ count: async () => 1, evaluate: async () => true }),
      evaluate: async (fn: unknown) => {
        if (typeof fn === "function" && String(fn).includes("getAnimations")) { settled = true; return true; }
        return { selector: "#commit", visible: true, focusVisible: settled, insideDialog: true };
      },
    };
    const result = await keyboardStep(page, { selector: "#commit", maxTabs: 4 });
    expect(result.ok).toBe(true);
    expect(presses).toEqual(["Tab"]);
  });

  // Issue #5455: the goal shell scrolls smoothly (`html { scroll-behavior: smooth }`), so a Tab to a control below
  // the fold is still moving when the snapshot is read; at 320 px /conversation/:demo-request reported "focus is
  // not visible in the viewport" on "Pass privately" mid-scroll. The walk reads the snapshot again until the
  // focused control is visible in the viewport, instead of failing on the mid-scroll frame.
  it("waits for a smooth focus scroll to arrive before measuring visibility (issue #5455)", async () => {
    let snapshots = 0;
    const presses: string[] = [];
    const page = {
      keyboard: { press: async (key: string) => { presses.push(key); } },
      locator: () => ({ count: async () => 1, evaluate: async () => true }),
      evaluate: async (fn: unknown) => {
        if (typeof fn === "function" && String(fn).includes("getAnimations")) return true;
        snapshots += 1;
        return { selector: "#pass", visible: snapshots > 1, focusVisible: true, insideDialog: true };
      },
    };
    const result = await keyboardStep(page, { selector: "#pass", maxTabs: 4 });
    expect(result.ok).toBe(true);
    expect(presses).toEqual(["Tab"]);
    expect(snapshots).toBe(2);
  });

  it("still fails a focus that never scrolls into view after the wait (issue #5455)", async () => {
    const fixture = keyboardFixture([{ selector: "#pass", visible: false }]);
    const result = await keyboardStep(fixture.page, { selector: "#pass", maxTabs: 4 });
    expect(result.ok).toBe(false);
    expect(result.reason).toBe("focus is not visible in the viewport");
  });

  // Issue #5455: the axe scan that follows a keyboard walk read a layout still sliding past the sticky header's
  // account button, and reported the Inbox back link as target-size ("partially obscured") when it is clear at rest.
  it("waits for the smooth focus scroll to stop before an axe scan reads layout (issue #5455)", async () => {
    const offsets = [[0, 0], [0, 40], [0, 120], [0, 300], [0, 300]];
    let index = 0;
    const page = { evaluate: async () => { const [x, y] = offsets[Math.min(index++, offsets.length - 1)]; return { x, y }; } };
    expect(await settleScroll(page, { timeout: 500, interval: 1 })).toBe(true);
    expect(index).toBe(5);
  });

  it("does not wait on a page that reports no scroll offsets (issue #5455)", async () => {
    let calls = 0;
    const page = { evaluate: async () => { calls += 1; return { selector: "a", visible: true }; } };
    expect(await settleScroll(page, { timeout: 500, interval: 1 })).toBe(false);
    expect(calls).toBe(1);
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
  // shownText / fullName model a decorative aria-hidden part (an arrow): it is on screen, a screen reader skips it,
  // and Playwright's includeHidden reads it into the name anyway (checked in Chromium with Playwright 1.63, #2064).
  type Control = { text: string; accessibleName: string; role: string; visible?: boolean; hiddenFromTree?: boolean; shownText?: string; fullName?: string };
  function pageFor(controls: Control[]) {
    const queries: { name?: string | RegExp; includeHidden?: boolean }[] = [];
    return {
      queries,
      locator: () => ({
        count: async () => controls.length,
        nth: (index: number) => ({
          isVisible: async () => controls[index].visible !== false,
          evaluate: async () => ({ text: controls[index].text, shownText: controls[index].shownText ?? controls[index].text, role: controls[index].role }),
          and: (query: { role: string; name?: string | RegExp; exact?: boolean; includeHidden?: boolean }) => ({
            count: async () => {
              queries.push({ name: query.name, includeHidden: query.includeHidden });
              const control = controls[index];
              if (query.role !== control.role || control.hiddenFromTree && query.includeHidden !== true) return 0;
              if (query.name === undefined) return 1;
              const name = query.includeHidden ? control.fullName ?? control.accessibleName : control.accessibleName;
              const matches = query.name instanceof RegExp ? query.name.test(name) : query.name === name;
              return matches ? 1 : 0;
            },
          }),
        }),
      }),
      getByRole: (role: string, options: { name?: string | RegExp; exact?: boolean; includeHidden?: boolean }) => ({ role, ...options }),
    };
  }

  it("names a primary with a decorative arrow by its words, as a screen reader hears it (#2064)", async () => {
    const page = pageFor([{ text: "Find your company", shownText: "Find your company →", accessibleName: "Find your company", fullName: "Find your company →", role: "button" }]);
    expect(await primaryNameProblems(page)).toEqual([]);
    expect(page.queries.some(query => query.includeHidden)).toBe(false);
  });

  it("names a primary with a decorative arrow behind an open sheet too", async () => {
    const page = pageFor([{ text: "Find your company", shownText: "Find your company →", accessibleName: "Find your company", fullName: "Find your company →", role: "button", hiddenFromTree: true }]);
    expect(await primaryNameProblems(page)).toEqual([]);
  });

  it("still reports a primary in the tree whose own name differs, even when includeHidden would happen to match", async () => {
    const problems = await primaryNameProblems(pageFor([{ text: "Find your company", accessibleName: "Search", fullName: "Find your company", role: "button" }]));
    expect(problems).toEqual(["[data-g-primary] >> nth=0: primary accessible name differs from visible action text"]);
  });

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

  it("accepts an icon-only primary whose accessible name is non-empty (D-543 / #2541)", async () => {
    const page = pageFor([{ text: "", shownText: "→", accessibleName: "Request a referral", role: "button" }]);
    expect(await primaryNameProblems(page)).toEqual([]);
  });

  it("accepts an icon-only primary behind an open sheet by its own non-empty name", async () => {
    const page = pageFor([{ text: "", shownText: "→", accessibleName: "Request a referral", role: "button", hiddenFromTree: true }]);
    expect(await primaryNameProblems(page)).toEqual([]);
  });

  it("still reports an icon-only primary with no accessible name", async () => {
    const problems = await primaryNameProblems(pageFor([{ text: "", shownText: "→", accessibleName: "", role: "button" }]));
    expect(problems).toEqual(["[data-g-primary] >> nth=0: primary accessible name differs from visible action text"]);
  });

  it("still reports visible words whose aria-label differs", async () => {
    const problems = await primaryNameProblems(pageFor([{ text: "Request a referral", shownText: "Request a referral", accessibleName: "Send request", role: "button" }]));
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

describe("targets under the phone's bottom bar are re-measured after scrolling (QA-a11y-precision)", () => {
  // The axe node shape for target-size: the obscuring or crowding neighbours are the check's related nodes.
  const sizeNode = (target: string, related: string[]) => ({ target: [target], html: "<a>private</a>", any: [{ id: "target-size", relatedNodes: related.map(selector => ({ target: [selector] })) }], all: [], none: [] });
  const sizeViolation = (...nodes: ReturnType<typeof sizeNode>[]) => ({ id: "target-size", impact: "serious", nodes });
  type Measure = { barOnly: boolean; clear?: boolean; scrollY?: number } | Error;
  function fixture(measures: Record<string, Measure>, rerunTargets: string[] = []) {
    const calls = { measured: [] as string[], restored: [] as number[], reruns: [] as string[][] };
    const page = {
      evaluate: async (_fn: unknown, arg: { target: string; related: string[]; bar: string } | number) => {
        if (typeof arg === "number") { calls.restored.push(arg); return null; }
        calls.measured.push(arg.target);
        const measure = measures[arg.target];
        if (measure instanceof Error) throw measure;
        return measure ?? { barOnly: false };
      },
    };
    class Builder {
      rules: string[] = [];
      constructor(_options: { page: unknown }) {}
      withRules(rules: string[]) { this.rules = rules; return this; }
      async analyze() {
        calls.reruns.push(this.rules);
        return { violations: rerunTargets.length ? [sizeViolation(...rerunTargets.map(target => sizeNode(target, ["nav[data-goal-bottom-bar] > a"])))] : [] };
      }
    }
    return { page, Builder, calls };
  }
  const BAR_LINK = "nav[data-goal-bottom-bar] > a:nth-child(1)";

  it("passes the #2014 shape: a 44px link the bar covered at the fold measures clear once scrolled, and the scroll is put back", async () => {
    const { page, Builder, calls } = fixture({ ".share-role": { barOnly: true, clear: true, scrollY: 0 } });
    const contrast = violation("color-contrast", "serious", [".muted"]);
    const result = await remeasureBottomBarTargets(page, [sizeViolation(sizeNode(".share-role", [BAR_LINK])), contrast], Builder);
    expect(result.violations).toEqual([contrast]);
    expect(result.cleared).toEqual([".share-role"]);
    expect(calls.reruns).toEqual([["target-size"]]);
    expect(calls.restored).toEqual([0]);
  });

  it("keeps a real undersized target failing when it still fails clear of the bar", async () => {
    const { page, Builder } = fixture({ ".tiny": { barOnly: true, clear: true, scrollY: 0 } }, [".tiny"]);
    const original = sizeViolation(sizeNode(".tiny", [BAR_LINK]));
    const result = await remeasureBottomBarTargets(page, [original], Builder);
    expect(result.violations).toEqual([original]);
    expect(result.cleared).toEqual([]);
    expect(summarizeScan({ route: "/explore/wipro", width: 390, violations: result.violations }).fails).toHaveLength(1);
  });

  it("keeps the finding when the page cannot scroll the target clear of the bar (no bottom padding), without re-running axe", async () => {
    const { page, Builder, calls } = fixture({ ".last-link": { barOnly: true, clear: false, scrollY: 0 } });
    const original = sizeViolation(sizeNode(".last-link", [BAR_LINK]));
    const result = await remeasureBottomBarTargets(page, [original], Builder);
    expect(result.violations).toEqual([original]);
    expect(result.kept).toEqual([".last-link: cannot be scrolled clear of the phone bottom bar"]);
    expect(calls.reruns).toEqual([]);
    expect(calls.restored).toEqual([0]);
  });

  it("never touches a target-size finding caused by anything but the bar, a pure size finding or another rule", async () => {
    const { page, Builder, calls } = fixture({ ".crowded": { barOnly: false } });
    const crowded = sizeViolation(sizeNode(".crowded", [".neighbour"]));
    const small = sizeViolation({ ...sizeNode(".small", []), any: [{ id: "target-size", relatedNodes: [] }] });
    const name = violation("button-name", "critical");
    const result = await remeasureBottomBarTargets(page, [crowded, small, name], Builder);
    expect(result.violations).toEqual([crowded, small, name]);
    expect(calls.measured).toEqual([".crowded"]);
    expect(calls.reruns).toEqual([]);
  });

  it("drops only the cleared node of a finding that names several targets", async () => {
    const { page, Builder } = fixture({ ".share-role": { barOnly: true, clear: true, scrollY: 120 }, ".tiny": { barOnly: true, clear: true, scrollY: 120 } }, [".tiny"]);
    const result = await remeasureBottomBarTargets(page, [sizeViolation(sizeNode(".share-role", [BAR_LINK]), sizeNode(".tiny", [BAR_LINK]))], Builder);
    expect(result.violations).toHaveLength(1);
    expect(result.violations[0].nodes.map((node: { target: string[] }) => node.target[0])).toEqual([".tiny"]);
    expect(result.cleared).toEqual([".share-role"]);
  });

  it("fails closed: a measurement or re-scan error keeps the original finding", async () => {
    const { page, Builder } = fixture({ ".share-role": new Error("detached") });
    const original = sizeViolation(sizeNode(".share-role", [BAR_LINK]));
    expect((await remeasureBottomBarTargets(page, [original], Builder)).violations).toEqual([original]);
    const again = fixture({ ".share-role": { barOnly: true, clear: true, scrollY: 0 } });
    class Broken extends again.Builder { async analyze(): Promise<never> { throw new Error("axe failed"); } }
    expect((await remeasureBottomBarTargets(again.page, [original], Broken)).violations).toEqual([original]);
  });
});

describe("the referrer checks make and clean up their own demo request (QA-a11y-precision)", () => {
  type Row = { id: number; status: string; pitch: string; companyDomain: string; key?: string; debit?: boolean };
  type Reply = { status: number; body: unknown };
  // A sandbox server with the live routes' contracts: keyed create replays, repeat-safe withdraw, keyed ledger rows,
  // and the D-393/D-458 sandbox top-up that replenishes the demo seeker's free bucket at request creation.
  function sandbox(options: { free?: number; purchased?: number; plan?: string; leftovers?: Row[]; loseFirstCreateReply?: boolean; loseFirstWithdrawReply?: boolean } = {}) {
    const rows: Row[] = [...(options.leftovers ?? [])];
    const ledger: { id: number; kind: string; credits: number; bucket: string; reference: { type: string; id: string }; createdAt: string }[] = [];
    let free = options.free ?? 3;
    const purchased = options.purchased ?? 0;
    let nextId = 900;
    let documents = 0;
    let lostCreate = Boolean(options.loseFirstCreateReply);
    let lostWithdraw = Boolean(options.loseFirstWithdrawReply);
    const posts: string[] = [];
    const entry = (kind: string, credits: number, ref: string) => ledger.push({ id: ledger.length + 1, kind, credits, bucket: "cycle", reference: { type: "referral_request", id: ref }, createdAt: "2026-12-03T00:00:00.000Z" });
    const api = {
      get: async (target: string): Promise<Reply> => {
        if (target === "/api/credits/summary") return { status: 200, body: { summary: { plan: options.plan ?? "free", monthlyAllowance: 3, monthlyCreditsRemaining: free, purchasedCreditsRemaining: purchased, promoCreditsRemaining: 0, totalAvailable: free + purchased, ledger: { balance: free + purchased } } } };
        if (target === "/api/companies/wipro") return { status: 200, body: { company: { slug: "wipro", name: "Wipro", domains: ["wipro.com"] } } };
        if (target === "/api/company-referrals/mine") return { status: 200, body: { requests: rows.map(({ key: _key, ...row }) => row) } };
        if (target.startsWith("/api/credits/ledger")) return { status: 200, body: { entries: ledger } };
        return { status: 404, body: null };
      },
      post: async (target: string, body?: Record<string, unknown>, headers?: Record<string, string>): Promise<Reply> => {
        posts.push(target);
        if (target === "/api/documents") { documents += 1; return { status: 201, body: { id: 70 + documents, fileName: "qa-demo-resume.png", mimeType: "image/png", fileSize: 70, url: `/api/documents/${70 + documents}` } }; }
        if (target === "/api/company-referrals") {
          const key = headers?.["Idempotency-Key"] ?? "";
          let row = rows.find(item => item.key === key);
          if (!row) {
            const id = nextId++;
            // D-393/D-458: the sandbox seeker's free bucket is topped up to the room its pending requests leave.
            const held = rows.filter(item => item.status === "pending" && item.debit).length;
            const topUp = Math.max(0, Math.max(1, 3 - held) - free);
            if (topUp > 0) {
              free += topUp;
              ledger.push({ id: ledger.length + 1, kind: "admin_adjustment", credits: topUp, bucket: "cycle", reference: { type: "sandbox_topup", id: String(id) }, createdAt: "2026-12-03T00:00:00.000Z" });
            }
            row = { id, status: "pending", pitch: String(body?.candidateMessage ?? ""), companyDomain: "wipro.com", key, debit: true };
            rows.push(row);
            free -= 1;
            entry("credit_spend", -1, `${row.id}#1`);
          }
          if (lostCreate) { lostCreate = false; throw new Error("socket hang up"); }
          return { status: 201, body: { requestId: row.id, companyDomain: "wipro.com", coverageStatus: "covered" } };
        }
        const withdraw = /^\/api\/company-referrals\/(\d+)\/withdraw$/.exec(target);
        if (withdraw) {
          const row = rows.find(item => item.id === Number(withdraw[1]));
          if (!row) return { status: 404, body: { error: "not in your account" } };
          if (row.status === "pending") { row.status = "withdrawn"; free += 1; entry("withdrawal_refund", 1, `${row.id}#refund#1`); }
          if (lostWithdraw) { lostWithdraw = false; throw new Error("socket hang up"); }
          return { status: 200, body: { withdrawn: true, requestId: row.id, status: "withdrawn" } };
        }
        return { status: 404, body: null };
      },
    };
    return { api, rows, posts, ledger };
  }
  const marked = (id: number, status = "pending"): Row => ({ id, status, pitch: A11Y_DEMO_NOTE, companyDomain: "wipro.com", debit: status === "pending" });

  it("creates one covered demo request from the free allowance and withdraws it, leaving none and proving both ledger keys", async () => {
    const server = sandbox();
    const created = await createA11yDemoRequest(server.api, { key: "qa-a11y-fixture-0001" });
    expect(created.problems).toEqual([]);
    expect(created.id).toBe(900);
    const cleanup = await withdrawA11yDemoRequests(server.api, { proveLedgerFor: created.id });
    expect(cleanup.problems).toEqual([]);
    expect(cleanup.withdrawn).toEqual([900]);
    expect(cleanup.remaining).toEqual([]);
    expect(cleanup.ledger.map((row: { reference: { id: string } }) => row.reference.id)).toEqual(["900#1", "900#refund#1"]);
    expect(server.rows.filter(row => row.status === "pending")).toEqual([]);
  });

  it("is idempotent on retry: a lost create reply replays the same request, and a lost withdraw reply is confirmed, not repeated", async () => {
    const server = sandbox({ loseFirstCreateReply: true, loseFirstWithdrawReply: true });
    const created = await createA11yDemoRequest(server.api, { key: "qa-a11y-fixture-0002" });
    expect(created.problems).toEqual([]);
    expect(server.rows).toHaveLength(1);
    const cleanup = await withdrawA11yDemoRequests(server.api, { proveLedgerFor: created.id });
    expect(cleanup.problems).toEqual([]);
    expect(cleanup.remaining).toEqual([]);
    expect(server.ledger.filter(row => row.kind === "withdrawal_refund")).toHaveLength(1);
    const again = await withdrawA11yDemoRequests(server.api, {});
    expect(again).toEqual(expect.objectContaining({ withdrawn: [], remaining: [], problems: [] }));
  });

  it("sweeps a crashed earlier run's demo request, and never touches the seeker's other requests", async () => {
    const other: Row = { id: 41, status: "pending", pitch: "A real request the demo seeker wrote", companyDomain: "wipro.com" };
    const server = sandbox({ leftovers: [marked(40), other, marked(39, "withdrawn")] });
    const swept = await withdrawA11yDemoRequests(server.api, {});
    expect(swept.withdrawn).toEqual([40]);
    expect(server.rows.find(row => row.id === 41)?.status).toBe("pending");
    expect(server.posts.filter(target => target.endsWith("/withdraw"))).toEqual(["/api/company-referrals/40/withdraw"]);
  });

  it("creates the demo request when pending sandbox requests hold the free allowance, because the server tops up the sandbox free bucket", async () => {
    // Three other pending sandbox requests hold all three free credits; the a11y sweep leaves them alone.
    const others: Row[] = [41, 42, 43].map(id => ({ id, status: "pending", pitch: "QA-network-other run", companyDomain: "wipro.com", debit: true }));
    const server = sandbox({ free: 0, leftovers: others });
    const created = await createA11yDemoRequest(server.api, { key: "qa-a11y-fixture-0003" });
    expect(created.problems).toEqual([]);
    expect(created.id).toBe(900);
    expect(server.rows.filter(row => row.status === "pending").map(row => row.id)).toEqual([41, 42, 43, 900]);
    const cleanup = await withdrawA11yDemoRequests(server.api, { proveLedgerFor: created.id });
    expect(cleanup.problems).toEqual([]);
    expect(cleanup.withdrawn).toEqual([900]);
    expect(cleanup.ledger.map((row: { reference: { id: string } }) => row.reference.id)).toEqual(["900#1", "900#refund#1"]);
    expect(server.rows.filter(row => row.status === "pending").map(row => row.id)).toEqual([41, 42, 43]);
  });

  it("creates and withdraws the demo request when the demo seeker holds a D-393 Chargebee TEST-site plan (BUG-6791)", async () => {
    const server = sandbox({ plan: "early_to_mid" });
    const created = await createA11yDemoRequest(server.api, { key: "qa-a11y-fixture-0005" });
    expect(created.problems).toEqual([]);
    expect(created.id).toBe(900);
    const cleanup = await withdrawA11yDemoRequests(server.api, { proveLedgerFor: created.id });
    expect(cleanup.problems).toEqual([]);
    expect(cleanup.withdrawn).toEqual([900]);
    expect(cleanup.remaining).toEqual([]);
    expect(cleanup.ledger.map((row: { reference: { id: string } }) => row.reference.id)).toEqual(["900#1", "900#refund#1"]);
    expect(server.rows.filter(row => row.status === "pending")).toEqual([]);
  });

  it("sends nothing when the demo seeker's wallet is not free-only", async () => {
    const server = sandbox({ purchased: 1 });
    const created = await createA11yDemoRequest(server.api, { key: "qa-a11y-fixture-0004" });
    expect(created.id).toBeNull();
    expect(created.problems.join(" ")).toMatch(/free-only/);
    expect(server.posts).toEqual([]);
  });

  it("reports a request it could not withdraw by id instead of claiming a clean run", async () => {
    const server = sandbox({ leftovers: [marked(50)] });
    const stuck = { ...server.api, post: async (target: string): Promise<Reply> => target.endsWith("/withdraw") ? { status: 409, body: { error: "conflicts with the current state" } } : server.api.post(target) };
    const cleanup = await withdrawA11yDemoRequests(stuck, {});
    expect(cleanup.remaining).toEqual([50]);
    expect(cleanup.problems.join(" ")).toMatch(/request 50/);
  });

  it("fails closed when the request list cannot be read, without withdrawing or proving anything", async () => {
    const server = sandbox({ leftovers: [marked(60)] });
    const unreadable = { ...server.api, get: async (target: string): Promise<Reply> => target === "/api/company-referrals/mine" ? { status: 200, body: { requests: "not a list" } } : server.api.get(target) };
    const cleanup = await withdrawA11yDemoRequests(unreadable, { proveLedgerFor: 60 });
    expect(cleanup.withdrawn).toEqual([]);
    expect(cleanup.remaining).toEqual([60]);
    expect(cleanup.problems.join(" ")).toMatch(/could not be listed/);
    expect(server.posts).toEqual([]);
  });

  // Script the signed-out referrer journey and the demo API. Other keyboard targets stay inert.
  function runnerFixture(server: ReturnType<typeof sandbox>, { acceptAnswer = true, returnTo = "/referrer-setup" } = {}) {
    const events: string[] = [];
    const signIns: string[] = [];
    const referrerSteps: string[] = [];
    const page = () => {
      let url = "about:blank";
      let answered = false;
      let focus: string | null = null;
      const role = '[role="group"][aria-label="I am here to"] > button:nth-child(2)';
      const yes = '[data-testid="refer-policy"] button:text-is("Yes")';
      const commit = 'a[data-testid="refer-commit"]';
      // The link is focusable even when the policy choice fails to register.
      const targets = () => url.endsWith("/sign-in") ? [role] : url.includes("/refer?") ? [yes, commit] : [];
      return {
        setViewportSize: async () => {}, close: async () => {}, screenshot: async () => {},
        goto: async (target: string) => { url = target; return { status: () => 200 }; },
        url: () => url,
        locator: (selector: string) => ({
          first: () => ({ waitFor: async () => {} }),
          count: async () => targets().includes(selector) ? 1 : 0, evaluate: async () => selector === focus,
          waitFor: async () => {
            if (selector.includes('data-answer="yes"') && !answered) throw Error("answer did not register");
            if (selector.includes("referrer-work-email-otp")) {
              if (!url.includes("/sign-in?intent=referrer")) throw Error("work email unavailable");
              if (selector.includes('input[type="email"]')) referrerSteps.push("email visible");
            }
          },
        }),
        waitForLoadState: async () => {}, waitForResponse: async () => ({}),
        waitForURL: async (match: (url: URL) => boolean) => { if (!match(new URL(url))) throw Error("unexpected route"); },
        keyboard: {
          press: async (key: string) => {
            const controls = targets();
            if (!controls.length && !url.includes("intent=referrer")) return;
            referrerSteps.push(key);
            if (key === "Tab") focus = controls[controls.indexOf(focus ?? "") + 1] ?? null;
            else if (focus === role && key === "Space") url = new URL("/refer?returnTo=%2Freferrer-setup", url).href;
            else if (focus === yes && key === "Space") answered = acceptAnswer;
            else if (focus === commit && key === "Enter") url = new URL(`/sign-in?intent=referrer&returnTo=${encodeURIComponent(returnTo)}`, url).href;
          },
          type: async () => { if (url.includes("intent=referrer")) referrerSteps.push("typed"); },
        },
        evaluate: async () => ({ selector: "a", visible: true, focusVisible: true, insideDialog: true }),
        getByRole: () => ({ isVisible: async () => false }),
      };
    };
    const reply = (status: number, body: unknown) => ({ status: () => status, json: async () => body });
    const browser = {
      close: async () => {},
      newContext: async (options: { storageState?: { who: string } } = {}) => {
        let who = options.storageState?.who ?? "";
        const call = async (method: string, url: string, options: { data?: Record<string, unknown>; headers?: Record<string, string> } = {}) => {
          const { pathname, search } = new URL(url);
          if (pathname === "/api/auth/reviewer/sign-in") { who = String(options.data?.email ?? ""); signIns.push(who); return reply(200, { ok: true }); }
          if (pathname === "/api/trpc/auth.me") return reply(200, { result: { data: { json: { email: who } } } });
          if (pathname === "/api/company-referrals/inbox") {
            events.push(`${who.split("@")[0]} inbox`);
            return reply(200, { requests: server.rows.filter(row => row.status === "pending").map(({ id, status }) => ({ id, status })) });
          }
          if (who !== "seeker@reviewer.skipwait.me") return reply(403, null);
          if (method === "GET") { const answer = await server.api.get(`${pathname}${search}`); return reply(answer.status, answer.body); }
          events.push(`seeker ${pathname}`);
          const answer = await server.api.post(pathname, options.data, options.headers);
          return reply(answer.status, answer.body);
        };
        return {
          route: async () => {}, close: async () => {}, newPage: async () => page(), storageState: async () => ({ who }),
          request: { get: (url: string, options?: object) => call("GET", url, options), post: (url: string, options?: object) => call("POST", url, options) },
        };
      },
    };
    class Axe { constructor(_options: { page: unknown }) {} withTags() { return this; } withRules() { return this; } async analyze() { return { violations: [] }; } }
    const steadyRelease = async (url: string) => url.endsWith("/api/health/ready")
      ? JSON.stringify({ ok: true, state: "ready", commitSha: "a".repeat(40) })
      : `<meta name="git-commit" content="${"b".repeat(40)}">`;
    const run = (passwords: Record<string, string>, fetchText: (url: string) => Promise<string> = steadyRelease) => runA11y({
      passwords, launch: async () => browser, AxeBuilder: Axe, mkdir: async () => {}, writeFile: async () => {}, now: 1764720000000, fetchText,
    });
    return { events, signIns, referrerSteps, run };
  }

  it("BUG-7480: follows the employer policy by keyboard at every width and stops at the work-email input", async () => {
    const { run, referrerSteps } = runnerFixture(sandbox());
    const { summary } = await run({});
    const referrer = summary.roles.find(role => role.role === "a11y-referrer");
    expect(referrer.routes.filter(entry => entry.route === "/sign-in")).toEqual([1280, 390, 320].map(width =>
      expect.objectContaining({ width, status: 200, fails: [], capture: expect.stringContaining("referrer-intent") })));
    expect(referrerSteps).toEqual([1280, 390, 320].flatMap(() => ["Tab", "Space", "Tab", "Space", "Tab", "Enter", "email visible"]));
  });

  it.each([{ acceptAnswer: false }, { returnTo: "/requests" }])("BUG-7480: fails the sign-in scan on an unconfirmed answer or lost destination (%j)", async options => {
    const { run, referrerSteps } = runnerFixture(sandbox(), options);
    const { summary } = await run({});
    const referrer = summary.roles.find(role => role.role === "a11y-referrer");
    expect(referrer.routes).toContainEqual(expect.objectContaining({ route: "/sign-in", fails: expect.arrayContaining(["work-email sign-in screen could not be reached"]) }));
    if (options.acceptAnswer === false) expect(referrerSteps).not.toContain("Enter");
  });

  it("makes the request before the referrer checks, withdraws it after them and records its id, ledger keys and cleanup", async () => {
    // The crashed run's leftover still holds one of the three free referrals until it is swept.
    const server = sandbox({ free: 2, leftovers: [marked(40)] });
    const { events, signIns, run } = runnerFixture(server);
    const { summary } = await run({ seeker: "fixture-seeker", referrer: "fixture-referrer" });
    expect(signIns).toEqual(["seeker@reviewer.skipwait.me", "referrer@reviewer.skipwait.me"]);
    expect(summary.demoRequest).toEqual(expect.objectContaining({ id: 900, swept: [40], withdrawn: [900], remaining: [], ledgerKeys: ["900#1", "900#refund#1"] }));
    expect(events.filter(event => !event.endsWith("/api/documents"))).toEqual([
      "seeker /api/company-referrals/40/withdraw", "seeker /api/company-referrals",
      "referrer inbox", "referrer inbox", "referrer inbox", "seeker /api/company-referrals/900/withdraw",
    ]);
    expect(server.rows.filter(row => row.status === "pending")).toEqual([]);
    const referrer = summary.roles.find((role: { role: string }) => role.role === "a11y-referrer");
    expect(referrer.routes.some((entry: { route: string }) => entry.route === "/demo-request")).toBe(false);
  });

  it("files the setup failure and checks no one else's request when the demo seeker cannot sign in", async () => {
    const server = sandbox();
    const { events, run } = runnerFixture(server);
    const { code, summary } = await run({ referrer: "fixture-referrer" });
    expect(code).toBe(1);
    expect(summary.demoRequest).toEqual(expect.objectContaining({ id: null, withdrawn: [], remaining: [] }));
    expect(events).toEqual([]);
    const referrer = summary.roles.find((role: { role: string }) => role.role === "a11y-referrer");
    expect(referrer.routes).toContainEqual(expect.objectContaining({ route: "/demo-request", fails: [expect.stringMatching(/REVIEWER_SEEKER_PASSWORD/)] }));
    expect(referrer.routes.filter((entry: { route: string; fails: string[] }) => entry.route === "/inbox" && entry.fails.some(text => /demo request was not made/.test(text)))).toHaveLength(3);
  });

  it("QA-seeker-routes-live-coverage: scans each added seeker route at 1280, 390 and 320 with no failure and no write beyond the run-owned demo request", async () => {
    const server = sandbox();
    const { events, run } = runnerFixture(server);
    const { summary } = await run({ seeker: "fixture-seeker", referrer: "fixture-referrer" });
    const seeker = summary.roles.find((role: { role: string }) => role.role === "a11y-seeker");
    expect(seeker.routes).toEqual(expect.arrayContaining(SEEKER_ROUTES_COVERED.flatMap(route => [1280, 390, 320].map(width => expect.objectContaining({ route, width, status: 200, fails: [] })))));
    expect(events.filter(event => !event.endsWith("/api/documents"))).toEqual([
      "seeker /api/company-referrals", "referrer inbox", "referrer inbox", "referrer inbox", "seeker /api/company-referrals/900/withdraw",
    ]);
  });

  // LIVE QA #3139: a deploy can land while the accessibility scan is in flight; retry on one stable release.
  const sha = letter => letter.repeat(40);
  const releaseFetch = ({ api = [], web = [] }: { api?: string[]; web?: string[] }) => {
    let apiReads = 0, webReads = 0;
    const fetchText = async (url: string) => url.endsWith("/api/health/ready")
      ? JSON.stringify({ ok: true, state: "ready", commitSha: api[Math.min(apiReads++, api.length - 1)] ?? sha("a") })
      : `<meta name="git-commit" content="${web[Math.min(webReads++, web.length - 1)] ?? sha("b")}">`;
    return { fetchText, reads: () => ({ api: apiReads, web: webReads }) };
  };

  it("retries the whole scan when the web release moved mid-run and passes on the stable second attempt", async () => {
    const server = sandbox();
    const { signIns, run } = runnerFixture(server);
    const release = releaseFetch({ web: [sha("b"), sha("c"), sha("c"), sha("c")] });
    const { summary } = await run({ seeker: "fixture-seeker", referrer: "fixture-referrer" }, release.fetchText);
    expect(release.reads()).toEqual({ api: 4, web: 4 });
    expect(signIns).toHaveLength(4);
    expect(summary.release).toEqual({ api: sha("a"), web: sha("c") });
    expect(summary.roles[0].routes.some(entry => entry.route === "/release")).toBe(false);
    expect(server.rows.filter(row => row.status === "pending")).toEqual([]);
  });

  it("retries when the API release moved mid-run and passes on the stable second attempt", async () => {
    const server = sandbox();
    const { signIns, run } = runnerFixture(server);
    const release = releaseFetch({ api: [sha("a"), sha("d"), sha("d"), sha("d")] });
    const { summary } = await run({ seeker: "fixture-seeker", referrer: "fixture-referrer" }, release.fetchText);
    expect(release.reads()).toEqual({ api: 4, web: 4 });
    expect(signIns).toHaveLength(4);
    expect(summary.release).toEqual({ api: sha("d"), web: sha("b") });
    expect(summary.roles[0].routes.some(entry => entry.route === "/release")).toBe(false);
  });

  it("D-848: records an inconclusive run and files no bugs when the release keeps moving through every attempt", async () => {
    const server = sandbox();
    const { signIns, run } = runnerFixture(server);
    const release = releaseFetch({ web: ["b", "c", "d", "e", "f", "g"].map(sha) });
    const { code, summary } = await run({ seeker: "fixture-seeker", referrer: "fixture-referrer" }, release.fetchText);
    expect(code).toBe(0);
    expect(release.reads()).toEqual({ api: 6, web: 6 });
    expect(signIns).toHaveLength(6);
    expect(summary.release.web).toBe(sha("f"));
    expect(summary.inconclusive).toBe(true);
    expect(summary.roles).toEqual([]);
    expect(planIssueActions({ summary, openIssues: [], runUrl: "https://example.test/run" })).toEqual([]);
    expect(server.rows.filter(row => row.status === "pending")).toEqual([]);
  });

  it("never retries when the previous attempt's demo request cleanup was not proved", async () => {
    const server = sandbox();
    const originalPost = server.api.post;
    server.api.post = async (target: string, body?: Record<string, unknown>, headers?: Record<string, string>) =>
      target.endsWith("/withdraw") ? { status: 409, body: { error: "conflicts with the current state" } } : originalPost(target, body, headers);
    const { signIns, run } = runnerFixture(server);
    const release = releaseFetch({ web: [sha("b"), sha("c"), sha("c"), sha("c")] });
    const { code, summary } = await run({ seeker: "fixture-seeker", referrer: "fixture-referrer" }, release.fetchText);
    expect(code).toBe(1);
    expect(release.reads()).toEqual({ api: 2, web: 2 });
    expect(signIns).toHaveLength(2);
    const referrer = summary.roles.find((role: { role: string }) => role.role === "a11y-referrer");
    const demoProblem = referrer.routes.find((entry: { route: string }) => entry.route === "/demo-request");
    expect(demoProblem?.fails.some((text: string) => /could not be withdrawn/.test(text))).toBe(true);
    expect(summary.roles[0].routes).toContainEqual(expect.objectContaining({ route: "/release", fails: ["exact web/API releases were not ready and unchanged throughout the run"] }));
  });
});

describe("seeker journey search selector (BUG-4915)", () => {
  it("matches the /explore combobox accessible name", () => {
    const explore = readFileSync(path.join(root, "client/src/pages/Explore.tsx"), "utf8");
    const label = /role="combobox"[\s\S]{0,200}?aria-label="([^"]+)"/.exec(explore)?.[1];
    expect(label).toBeTruthy();
    expect(SEARCH).toContain(`aria-label="${label}"`);
  });
});
