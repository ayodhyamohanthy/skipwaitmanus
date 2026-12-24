// @vitest-environment node
// QA-auto-issues (D-409, owner Nov 26: automated testers raise bugs before users hit them): live QA turns each failing
// route or sign-in into ONE GitHub issue labelled bug + automated, comments on it when it fails again, and closes it
// when a later run of that role passes. Pure planning, so every case runs without GitHub.
import { describe, expect, it } from "vitest";
import { bugsFromSummary, keyOf, planIssueActions } from "./qa-file-bugs.mjs";

const route = (over: Record<string, unknown> = {}) => ({ route: "/explore", width: 1280, status: 200, title: "Explore", finalPath: "/explore", sideways: false, capture: null, navigationError: null, pageErrors: [], consoleErrors: [], failedRequests: [], clientErrors: [], fails: [], findings: [], ...over });
const summary = (roles: unknown[]) => ({ origin: "https://skipwait.me", release: { api: "a".repeat(40), web: "b".repeat(40) }, roles });
const RUN = "https://github.com/o/r/actions/runs/1";

describe("bugsFromSummary", () => {
  it("files nothing for a clean run", () => {
    expect(bugsFromSummary(summary([{ role: "seeker", signIn: { ok: true, status: 200 }, routes: [route(), route({ width: 390 })] }]))).toEqual([]);
  });

  it("files one bug per role and route, merging both widths, for a failure, a 5xx, a 4xx, a console error or sideways scroll", () => {
    const bugs = bugsFromSummary(summary([{ role: "seeker", signIn: { ok: true, status: 200 }, routes: [
      route({ fails: ["document answered 502"], status: 502 }),
      route({ width: 390, failedRequests: ["500 /api/x"], clientErrors: ["400 GET /api/y"], consoleErrors: ["boom"], sideways: true }),
      route({ route: "/plans" }),
    ] }]));
    expect(bugs).toHaveLength(1);
    expect(bugs[0].key).toBe(keyOf("seeker", "/explore"));
    expect(bugs[0].title).toBe("Live QA: seeker /explore — document answered 502");
    for (const text of ["1280", "390", "document answered 502", "500 /api/x", "400 GET /api/y", "boom", "scrolls sideways at 390", "a".repeat(8), "b".repeat(8)]) expect(bugs[0].body).toContain(text);
  });

  it("names the width in a 320 sideways finding instead of saying 390", () => {
    const bugs = bugsFromSummary(summary([{ role: "seeker", signIn: { ok: true, status: 200 }, routes: [
      route({ route: "/messages", width: 320, sideways: true }),
    ] }]));
    expect(bugs).toHaveLength(1);
    expect(bugs[0].body).toContain("- **320px** (document 200):\n  - scrolls sideways at 320");
    expect(bugs[0].body).not.toContain("scrolls sideways at 390");
  });

  it("files a sign-in failure for the role, and nothing for its routes", () => {
    const bugs = bugsFromSummary(summary([{ role: "referrer", signIn: { ok: false, status: 401, message: "secrets do not match" }, routes: [] }]));
    expect(bugs.map(b => [b.key, b.title])).toEqual([[keyOf("referrer", "sign-in"), "Live QA: referrer sign-in fails (401)"]]);
  });

  it("files a run-level bug when no summary was written", () => {
    expect(bugsFromSummary(null).map(b => b.key)).toEqual([keyOf("run", "no-summary")]);
  });

  it("files the /run and /release bugs but no per-route cascade or unattempted sign-in bug when the network run aborted before measuring (BUG-3630, BUG-3636)", () => {
    const bugs = bugsFromSummary(summary([
      {
        role: "network-public", signIn: { ok: true }, routes: [
          { route: "/run", width: 390, status: null, fails: ["Network QA could not complete; no passing proof"] },
          { route: "/release", width: 390, status: null, fails: ["Exact ready releases were missing or changed during QA"] },
          { route: "/", width: 390, status: null, fails: ["Required network check did not run"] },
          { route: "/explore", width: 390, status: null, fails: ["Required network check did not run"] },
          { route: "/offline", width: 390, status: null, fails: ["Required network check did not run"] },
        ],
      },
      { role: "network-seeker", signIn: { ok: false, status: null, message: "Demo sign-in was not verified" }, routes: [] },
    ]));
    expect(bugs.map(b => b.key)).toEqual([keyOf("network-public", "/run"), keyOf("network-public", "/release")]);
    expect(bugs.some(b => b.title.includes("Required network check did not run"))).toBe(false);
    expect(bugs.some(b => b.key === keyOf("network-seeker", "sign-in"))).toBe(false);
  });

  it("still files a real seeker sign-in failure when the run did not abort", () => {
    const bugs = bugsFromSummary(summary([
      { role: "network-public", signIn: { ok: true }, routes: [{ route: "/", width: 390, status: 200, fails: [] }] },
      { role: "network-seeker", signIn: { ok: false, status: 401, message: "secrets do not match" }, routes: [] },
    ]));
    expect(bugs.map(b => b.key)).toEqual([keyOf("network-seeker", "sign-in")]);
  });

  it("still files a per-route bug when a measured route fails without a run abort", () => {
    const bugs = bugsFromSummary(summary([{
      role: "network-public", signIn: { ok: true }, routes: [
        { route: "/", width: 390, status: 200, fails: ["LCP 5200 ms exceeds 4000 ms"] },
        { route: "/explore", width: 390, status: 200, fails: [] },
      ],
    }]));
    expect(bugs.map(b => b.key)).toEqual([keyOf("network-public", "/")]);
  });

  it("files only the a11y seeker sign-in bug, not the referrer /inbox and /demo-request cascade, when the demo seeker cannot sign in (BUG-4257)", () => {
    const cascade = "this run's demo request was not made, so the request view and decision controls were not checked (see /demo-request)";
    const bugs = bugsFromSummary(summary([
      { role: "a11y-public", signIn: { ok: true, status: null }, routes: [] },
      { role: "a11y-seeker", signIn: { ok: false, status: 401, message: "the repository secrets do not match the live release" }, routes: [] },
      {
        role: "a11y-referrer", signIn: { ok: true, status: 200 }, routes: [
          { route: "/inbox", width: 1280, status: 200, fails: [] },
          { route: "/inbox", width: 1280, status: 200, fails: [cascade] },
          { route: "/inbox", width: 390, status: 200, fails: [] },
          { route: "/inbox", width: 390, status: 200, fails: [cascade] },
          { route: "/demo-request", width: 0, status: null, fails: ["the demo seeker was not signed in (the repository secrets do not match the live release), so no demo request was made"] },
        ],
      },
    ]));
    expect(bugs.map(b => b.key)).toEqual([keyOf("a11y-seeker", "sign-in")]);
  });

  it("still files a real a11y-referrer /inbox failure and a non-sign-in /demo-request failure", () => {
    const made = bugsFromSummary(summary([
      { role: "a11y-seeker", signIn: { ok: true, status: 200 }, routes: [] },
      { role: "a11y-referrer", signIn: { ok: true, status: 200 }, routes: [
        { route: "/inbox", width: 1280, status: 200, fails: ["button Accept has no accessible name"] },
      ] },
    ]));
    expect(made.map(b => b.key)).toEqual([keyOf("a11y-referrer", "/inbox")]);
    const mixed = bugsFromSummary(summary([
      { role: "a11y-seeker", signIn: { ok: false, status: 401, message: "the repository secrets do not match the live release" }, routes: [] },
      { role: "a11y-referrer", signIn: { ok: true, status: 200 }, routes: [
        { route: "/inbox", width: 1280, status: 200, fails: ["this run's demo request was not made, so the request view and decision controls were not checked (see /demo-request)"] },
        { route: "/inbox", width: 390, status: 200, fails: ["button Accept has no accessible name"] },
      ] },
    ]));
    expect(mixed.map(b => b.key)).toEqual([keyOf("a11y-seeker", "sign-in"), keyOf("a11y-referrer", "/inbox")]);
    const setup = bugsFromSummary(summary([
      { role: "a11y-seeker", signIn: { ok: true, status: 200 }, routes: [] },
      { role: "a11y-referrer", signIn: { ok: true, status: 200 }, routes: [
        { route: "/inbox", width: 1280, status: 200, fails: ["this run's demo request was not made, so the request view and decision controls were not checked (see /demo-request)"] },
        { route: "/demo-request", width: 0, status: null, fails: ["the demo request needs the demo seeker's free-only allowance; nothing was sent or bought"] },
      ] },
    ]));
    expect(setup.map(b => b.key)).toEqual([keyOf("a11y-referrer", "/demo-request")]);
  });
});

describe("planIssueActions", () => {
  const open = (key: string, number: number) => ({ number, title: "x", body: `body\n<!-- live-qa-key: ${key} -->` });
  const failing = summary([{ role: "seeker", signIn: { ok: true, status: 200 }, routes: [route({ fails: ["uncaught error: x"] })] }]);

  it("creates an issue for a new bug, with bug and automated labels and the key marker", () => {
    const [action] = planIssueActions({ summary: failing, openIssues: [], runUrl: RUN });
    expect(action).toMatchObject({ kind: "create", labels: ["bug", "automated"] });
    expect(action.body).toContain(`<!-- live-qa-key: ${keyOf("seeker", "/explore")} -->`);
    expect(action.body).toContain(RUN);
  });

  it("comments on the open issue instead of opening a duplicate", () => {
    expect(planIssueActions({ summary: failing, openIssues: [open(keyOf("seeker", "/explore"), 7)], runUrl: RUN }))
      .toEqual([expect.objectContaining({ kind: "comment", number: 7 })]);
  });

  it("closes an open issue when its role ran and the route now passes", () => {
    const clean = summary([{ role: "seeker", signIn: { ok: true, status: 200 }, routes: [route()] }]);
    expect(planIssueActions({ summary: clean, openIssues: [open(keyOf("seeker", "/explore"), 7)], runUrl: RUN }))
      .toEqual([expect.objectContaining({ kind: "close", number: 7 })]);
  });

  it("never closes an issue for a role this run did not check, or whose sign-in failed", () => {
    const referrerOnly = summary([{ role: "referrer", signIn: { ok: true, status: 200 }, routes: [route()] }]);
    expect(planIssueActions({ summary: referrerOnly, openIssues: [open(keyOf("seeker", "/explore"), 7)], runUrl: RUN })).toEqual([]);
    const seekerDown = summary([{ role: "seeker", signIn: { ok: false, status: 429, message: "rate limited" }, routes: [] }]);
    const actions = planIssueActions({ summary: seekerDown, openIssues: [open(keyOf("seeker", "/explore"), 7)], runUrl: RUN });
    expect(actions.some(a => a.kind === "close")).toBe(false);
  });

  it("keeps prior issues open after an incomplete journey while still reporting observed failures", () => {
    for (const complete of [false, "malformed"]) {
      const partial = summary([{ role: "seeker-journey", signIn: { ok: true, status: 200 }, complete, routes: [route({ fails: ["Company search failed"] })] }]);
      const actions = planIssueActions({ summary: partial, openIssues: [open(keyOf("seeker-journey", "/ask#sent"), 8)], runUrl: RUN });
      expect(actions.some(action => action.kind === "close")).toBe(false);
      expect(actions).toEqual([expect.objectContaining({ kind: "create", title: "Live QA: seeker-journey /explore — Company search failed" })]);
    }
  });

  it("never touches issues without its key marker", () => {
    const clean = summary([{ role: "seeker", signIn: { ok: true, status: 200 }, routes: [route()] }]);
    expect(planIssueActions({ summary: clean, openIssues: [{ number: 9, title: "human bug", body: "no marker" }], runUrl: RUN })).toEqual([]);
  });

  it("closes the run-level issue once a summary exists again", () => {
    const clean = summary([{ role: "seeker", signIn: { ok: true, status: 200 }, routes: [route()] }]);
    expect(planIssueActions({ summary: clean, openIssues: [open(keyOf("run", "no-summary"), 3)], runUrl: RUN }))
      .toEqual([expect.objectContaining({ kind: "close", number: 3 })]);
  });

  it("keeps the a11y-referrer /inbox and /demo-request issues open when the demo seeker could not sign in (BUG-4257)", () => {
    const cascade = "this run's demo request was not made, so the request view and decision controls were not checked (see /demo-request)";
    const down = summary([
      { role: "a11y-seeker", signIn: { ok: false, status: 401, message: "the repository secrets do not match the live release" }, routes: [] },
      { role: "a11y-referrer", signIn: { ok: true, status: 200 }, routes: [
        { route: "/inbox", width: 1280, status: 200, fails: [cascade] },
        { route: "/demo-request", width: 0, status: null, fails: ["the demo seeker was not signed in (the repository secrets do not match the live release), so no demo request was made"] },
      ] },
    ]);
    const actions = planIssueActions({ summary: down, openIssues: [open(keyOf("a11y-referrer", "/inbox"), 4257), open(keyOf("a11y-referrer", "/demo-request"), 4258)], runUrl: RUN });
    expect(actions.some(action => action.kind === "close")).toBe(false);
  });
});
