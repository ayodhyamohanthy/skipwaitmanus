// @vitest-environment node
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ACCOUNTS } from "./live-qa-signed-in.mjs";
import { UI_STEPS, VIEWPORTS, allowCreate, allowMutation, canonicalTarget, cleanupOwned, completenessProblems, displayedQuoteProblems, findUncoveredCompany, freeQuote, ownedRequests, quotedDebitProblems, stepResult } from "./liveQaSeekerJourney.mjs";
import { runSeekerJourney, shouldRetryJourney } from "./live-qa-seeker-journey.mjs";

const note = "QA-seeker-fixed: synthetic run-owned request";
const cost = { units: 1, band: "early", source: [{ bucket: "free", units: 1, cycleKey: "2026-12" }] };
const quote = { level: 2, cost: 1, totalAvailable: 3, shortfall: 0, coverageStatus: "covered", acceptedCost: cost };
const body = { companySlug: "wipro", targetRoleUrl: "https://careers.wipro.com/job/Software-Engineer/213488-en_US", candidateMessage: note, attachmentIds: [9], expectedCost: cost };
const key = "seeker-journey-request-key";
const state = () => ({ beforeIds: new Set([1]), notes: new Set([note]), note, armed: true, quote, attachmentId: 9, key: null, postSeen: 1, requestIds: [2] });
const row = (id = 2, status = "pending", pitch = note, companyDomain = "wipro.com") => ({ id, status, pitch, companyDomain });
const spend = { kind: "credit_spend", credits: -1, bucket: "cycle", reference: { type: "referral_request", id: "2#1" } };
const refund = { kind: "withdrawal_refund", credits: 1, bucket: "cycle", reference: { type: "referral_request", id: "2#refund#1" } };
const entry = (value: typeof spend) => ({ id: 1, createdAt: "2026-12-06T00:00:00Z", ...value });
afterEach(() => vi.unstubAllEnvs());

it("preserves only the verified demo referrer's exact shared recipient", () => {
  const bound = { ...state(), sharedAlias: "demo-referrer", sharedCode: "demo-link-code" };
  expect(allowCreate({ ...body, fastTrackCompanySlug: "wipro", fastTrackAlias: "demo-referrer" }, key, bound)).toBe(true);
  expect(allowCreate({ ...body, fastTrackCode: "demo-link-code" }, key, bound)).toBe(true);
  expect(allowCreate({ ...body, fastTrackCompanySlug: "wipro", fastTrackAlias: "another-person" }, key, bound)).toBe(false);
  expect(allowCreate({ ...body, fastTrackCode: "another-person" }, key, bound)).toBe(false);
  expect(allowCreate({ ...body, fastTrackCode: "demo-link-code", fastTrackAlias: "demo-referrer" }, key, bound)).toBe(false);
});

describe("seeker write admission", () => {
  it("admits only the observed free-only UI allocation and its same-key replay", () => {
    expect(allowCreate(body, key, state())).toBe(true);
    expect(allowCreate(body, key, { ...state(), key })).toBe(true);
    for (const changed of [
      { ...body, companySlug: "another-company" }, { ...body, targetRoleUrl: "https://careers.example.test/job" },
      { ...body, candidateMessage: "pre-existing note" }, { ...body, attachmentIds: [10] },
      { ...body, expectedCost: { ...cost, source: [{ ...cost.source[0], bucket: "purchased", cycleKey: null }] } },
      { ...body, fastTrackCode: "someone-else" }, { ...body, opportunityId: 1 }, { ...body, catalogJobId: 1 },
      { ...body, expectedCost: { ...cost, source: [{ ...cost.source[0], cycleKey: "old-cycle" }] } },
    ]) expect(allowCreate(changed, key, state())).toBe(false);
    expect(allowCreate(body, key, { ...state(), armed: false })).toBe(false);
    expect(allowCreate(body, "different-journey-request-key", { ...state(), key })).toBe(false);
    expect(allowCreate(body, "short", state())).toBe(false);
  });
  // FIRSTVISIT-packet-contact (§2.8): the live composer prefills the demo seeker's own sign-in email as contactEmail,
  // so the run's own send must be admitted while any other contact value is refused.
  it("admits the demo seeker's own prefilled contact email and refuses any other contact", () => {
    expect(allowCreate({ ...body, contactEmail: ACCOUNTS.seeker.email }, key, state())).toBe(true);
    expect(allowCreate({ ...body, contactEmail: "someone-else@example.test" }, key, state())).toBe(false);
    expect(allowCreate({ ...body, contactPhone: "+91 98765 43210" }, key, state())).toBe(true);
    expect(allowCreate({ ...body, contactLinkedIn: "https://www.linkedin.com/in/demo" }, key, state())).toBe(true);
  });
  it("refuses wrong actors, pre-existing rows, another company, and irreversible outcome controls before a write", () => {
    const action = { audience: "seeker", email: ACCOUNTS.seeker.email, method: "POST", pathname: "/api/company-referrals/2/withdraw", rows: [row()] };
    expect(allowMutation(action, state())).toBe(true);
    for (const changed of [
      { ...action, email: "outsider@example.test" }, { ...action, audience: "referrer", email: ACCOUNTS.referrer.email },
      { ...action, rows: [row(2, "pending", note, "another.example")] }, { ...action, rows: [row(2, "pending", "not this run")] },
      { ...action, pathname: "/api/company-referrals/1/withdraw", rows: [row(1)] },
      { ...action, pathname: "/api/company-referrals/2/confirm-referred" },
      { ...action, pathname: "/api/company-referrals/2/progress", body: { status: "offer" } },
      { ...action, pathname: "/api/chargebee/banded/plan-checkout" }, { ...action, pathname: "/api/admin/users" },
    ]) expect(allowMutation(changed, state())).toBe(false);
    const accept = { ...action, audience: "referrer", email: ACCOUNTS.referrer.email, pathname: "/api/company-referrals/2/one-click-review", body: { decision: "approved", ethicsConfirmed: true, vouchBasis: "profile_match" } };
    expect(allowMutation(accept, state())).toBe(true);
    expect(allowMutation({ ...accept, body: { decision: "approved", ethicsConfirmed: false, vouchBasis: "profile_match" } }, state())).toBe(false);
    // D-511: the demo referrer has never worked with the demo seeker, so the only honest answer is a profile match.
    for (const body of [{ decision: "approved", ethicsConfirmed: true }, { decision: "approved", ethicsConfirmed: true, vouchBasis: "known_work" }, { decision: "approved", ethicsConfirmed: true, vouchBasis: "friend" }, { decision: "approved", ethicsConfirmed: true, vouchBasis: "profile_match", extra: 1 }]) {
      expect(allowMutation({ ...accept, body }, state())).toBe(false);
    }
  });
  it("rejects a crossed source/cost and a displayed quote or debit that disagrees", () => {
    expect(freeQuote({ ...quote, acceptedCost: { ...cost, source: [{ ...cost.source[0], bucket: "included" }] } })).toBeNull();
    expect(displayedQuoteProblems("Uses 2 from your balance", quote)).not.toEqual([]);
    expect(quotedDebitProblems({ quote, displayed: "Uses 1 from your balance when visible", requestId: 2, entries: [entry(spend)] })).toEqual([]);
    for (const entries of [[], [entry({ ...spend, credits: -2 })], [entry(spend), entry(spend)], [entry({ ...spend, bucket: "purchased" })]]) {
      expect(quotedDebitProblems({ quote, displayed: "Uses 1 from your balance", requestId: 2, entries })).not.toEqual([]);
    }
  });
  it("rejects sideways origins, admin/payment reads, and malformed request lists", () => {
    for (const url of ["https://outside.example.test/", "/api/%61dmin/users", "/api/chargebee/banded/offer", "https://user:pass@skipwait.me/"]) expect(() => canonicalTarget(url)).toThrow();
    expect(() => ownedRequests([{ id: "bad" }], state())).toThrow();
  });
});

describe("uncovered company proof (BUG-2671)", () => {
  it("reads a company's own detail because the list carries no presence badge (D-176)", async () => {
    const read = vi.fn(async (slug: string) => ({ company: { slug, name: slug === "merkle" ? "Merkle" : "Wipro", referrerPresence: slug === "merkle" ? "none" : "present" } }));
    const found = await findUncoveredCompany([{ slug: "wipro", name: "Wipro" }, { slug: "merkle", name: "Merkle" }], read);
    expect(found).toEqual({ slug: "merkle", name: "Merkle", referrerPresence: "none" });
    expect(read.mock.calls).toEqual([["wipro"], ["merkle"]]);
  });

  it("never trusts a presence field in the list and skips covered companies", async () => {
    const read = vi.fn(async (slug: string) => ({ company: { slug, name: slug, referrerPresence: slug === "uncovered" ? "none" : "present" } }));
    expect(await findUncoveredCompany([
      { slug: "covered", referrerPresence: "none" }, { slug: "uncovered", referrerPresence: "present" },
    ], read)).toEqual({ slug: "uncovered", name: "uncovered", referrerPresence: "none" });
    expect(read.mock.calls).toEqual([["covered"], ["uncovered"]]);
  });

  it("ignores unsafe slugs, failed reads and mismatched details, and bounds the reads", async () => {
    const read = vi.fn(async (slug: string) => {
      if (slug === "error") throw Error("read failed");
      if (slug === "wrong") return { company: { slug: "other", name: "Other", referrerPresence: "none" } };
      if (slug === "bad-shape") return { company: { slug, name: "Bad" } };
      return { company: { slug, name: slug, referrerPresence: "present" } };
    });
    expect(await findUncoveredCompany([
      { slug: "Bad_Slug" }, { slug: "../private" }, { slug: "error" }, { slug: "wrong" }, { slug: "bad-shape" },
    ], read)).toBeUndefined();
    expect(read.mock.calls.map(call => call[0])).toEqual(["error", "wrong", "bad-shape"]);
    const many = Array.from({ length: 30 }, (_, index) => ({ slug: `company-${index}` }));
    const bounded = vi.fn(async (slug: string) => ({ company: { slug, name: slug, referrerPresence: "present" } }));
    expect(await findUncoveredCompany(many, bounded)).toBeUndefined();
    expect(bounded).toHaveBeenCalledTimes(20);
  });

  it("returns nothing for a malformed list", async () => {
    const read = vi.fn(async () => ({ company: { slug: "uncovered", name: "Uncovered", referrerPresence: "none" } }));
    for (const list of [undefined, null, "companies", {}, [null, { slug: 42 }, { slug: "" }]]) {
      expect(await findUncoveredCompany(list as never, read)).toBeUndefined();
    }
    expect(read).not.toHaveBeenCalled();
  });
});

describe("run-bound, response-loss-safe cleanup", () => {
  it("never touches a pre-existing request, even one carrying the same note", async () => {
    let rows = [row(1), row(2, "approved"), row(3, "pending", "another note")];
    const writes: string[] = [];
    const result = await cleanupOwned({ mine: async () => rows, ledger: async () => [entry(spend), entry(refund)], mutate: async (audience: string, requestId: number, action: string) => { writes.push(`${audience}:${requestId}:${action}`); rows = rows.map(item => item.id === requestId ? { ...item, status: action === "step-back" ? "pending" : "withdrawn" } : item); } }, state());
    expect(writes).toEqual(["referrer:2:step-back", "seeker:2:withdraw"]);
    expect(result.ok).toBe(true);
    expect(rows[0].status).toBe("pending");
  });
  it("reconciles a lost withdrawal reply without blindly retrying, but does not report green", async () => {
    let status = "pending", writes = 0;
    const result = await cleanupOwned({ mine: async () => [row(2, status)], ledger: async () => [entry(spend), entry(refund)], mutate: async () => { writes++; status = "withdrawn"; throw Error("lost response"); } }, state());
    expect(writes).toBe(1);
    expect(result.ok).toBe(false);
    expect(result.fails).toContain("Withdrawal response was lost or refused");
  });
  it("cannot pass partial cleanup, a lost create without a matching row, a missing ledger or a terminal request", async () => {
    for (const rows of [[row()], [], [row(2, "offer")]]) {
      const mutate = vi.fn(async () => {});
      const result = await cleanupOwned({ mine: async () => rows, ledger: async () => [], mutate }, state());
      expect(result.ok).toBe(false);
      if (!rows.length || rows[0].status === "offer") expect(mutate).not.toHaveBeenCalled();
    }
  });
});

describe("complete evidence and secret confinement", () => {
  it("never passes a missing UI step, capture, accessible tree, release or cleanup", () => {
    const routes = VIEWPORTS.flatMap(({ width }) => UI_STEPS.map(step => ({ ...stepResult(step, width, "/ask", "User action", "Actual assertion"), captures: ["proof.png"], snapshots: ["proof.yml"] })));
    const summary = { roles: [{ signIn: { ok: true }, routes }], cleanup: { ok: true }, network: [{ fails: [] }, { fails: [] }], release: { api: "a".repeat(40), web: "b".repeat(40) }, stableRelease: true };
    expect(completenessProblems(summary)).toEqual([]);
    expect(completenessProblems({ ...summary, roles: [{ signIn: { ok: true }, routes: routes.slice(1) }] })).not.toEqual([]);
    expect(completenessProblems({ ...summary, roles: [{ signIn: { ok: true }, routes: [{ ...routes[0], captures: [] }, ...routes.slice(1)] }] })).not.toEqual([]);
    expect(completenessProblems({ ...summary, cleanup: { ok: false } })).not.toEqual([]);
    expect(completenessProblems({ ...summary, stableRelease: false })).not.toEqual([]);
  });
  it("refuses a local invocation before launching or sending a secret, and persists no secret", async () => {
    vi.stubEnv("GITHUB_ACTIONS", "false");
    const launch = vi.fn(), persisted: string[] = [];
    const result = await runSeekerJourney({ passwords: { seeker: "seeker-secret-canary", referrer: "referrer-secret-canary" }, launch, fetchText: async () => "{}", makeDir: async () => {}, persist: async (_path: string, text: string) => { persisted.push(text); } });
    expect(result.code).toBe(1);
    expect(result.summary.failureCode).toBe("invalid_dispatch_context");
    expect(launch).not.toHaveBeenCalled();
    expect(persisted.join("")).not.toMatch(/seeker-secret-canary|referrer-secret-canary|cookie|Bearer/);
  });

  it("records a closed sign-in failure without persisting credentials or identity values", async () => {
    vi.stubEnv("GITHUB_ACTIONS", "true");
    vi.stubEnv("GITHUB_EVENT_NAME", "workflow_dispatch");
    const secret = "seeker-secret-canary";
    const context = { request: { post: vi.fn().mockResolvedValue({ status: () => 401 }) }, close: vi.fn().mockResolvedValue(undefined) };
    const browser = { newContext: vi.fn().mockResolvedValue(context), close: vi.fn().mockResolvedValue(undefined) };
    const persisted: string[] = [];
    const result = await runSeekerJourney({
      passwords: { seeker: secret, referrer: "referrer-secret-canary" }, launch: vi.fn().mockResolvedValue(browser),
      fetchText: async (url: string) => url.endsWith("/api/health/ready")
        ? JSON.stringify({ ok: true, state: "ready", commitSha: "a".repeat(40) })
        : `<meta name="git-commit" content="${"b".repeat(40)}">`,
      makeDir: async () => {}, persist: async (_path: string, text: string) => { persisted.push(text); },
    });
    expect(result.code).toBe(1);
    expect(result.summary.failureCode).toBe("sign_in_rejected");
    expect(result.summary.roles[0].signIn).toEqual({
      ok: false, status: 401, message: "Demo sign-in was rejected",
      attempts: [{ audience: "seeker", status: 401, identityVerified: false, failureCode: "sign_in_rejected" }],
    });
    expect(JSON.stringify(result.summary) + persisted.join("")).not.toContain(secret);
    expect(JSON.stringify(result.summary) + persisted.join("")).not.toContain("referrer-secret-canary");
  });
  it("records an unverified identity without exposing its email", async () => {
    vi.stubEnv("GITHUB_ACTIONS", "true");
    vi.stubEnv("GITHUB_EVENT_NAME", "workflow_dispatch");
    const context = {
      request: {
        post: vi.fn().mockResolvedValue({ status: () => 200 }),
        get: vi.fn().mockResolvedValue({ status: () => 200, json: async () => ({ result: { data: { json: { email: "not-the-demo-identity@example.test" } } } }) }),
      },
      close: vi.fn().mockResolvedValue(undefined),
    };
    const browser = { newContext: vi.fn().mockResolvedValue(context), close: vi.fn().mockResolvedValue(undefined) };
    const result = await runSeekerJourney({
      passwords: { seeker: "seeker-secret-canary", referrer: "referrer-secret-canary" }, launch: vi.fn().mockResolvedValue(browser),
      fetchText: async (url: string) => url.endsWith("/api/health/ready")
        ? JSON.stringify({ ok: true, state: "ready", commitSha: "a".repeat(40) })
        : `<meta name="git-commit" content="${"b".repeat(40)}">`,
      makeDir: async () => {}, persist: async () => {},
    });
    expect(result.code).toBe(1);
    expect(result.summary.failureCode).toBe("identity_unverified");
    expect(result.summary.roles[0].signIn.attempts).toEqual([
      { audience: "seeker", status: 200, identityVerified: false, failureCode: "identity_unverified" },
    ]);
    expect(JSON.stringify(result.summary)).not.toContain("not-the-demo-identity@example.test");
  });
});

// Refs #2888: a deploy can land while the manual seeker journey is in flight. Retry the whole journey on one stable
// release instead of filing a per-run "/release#identity" bug when the web/API identity changes between start and end.
describe("release stability retry (Refs #2888)", () => {
  const r = (api: string, web: string) => ({ api: api.repeat(40), web: web.repeat(40) });
  function releases(list: { api: string; web: string }[]) {
    let index = 0;
    return async (url: string) => {
      const release = list[Math.min(index, list.length - 1)];
      if (url.endsWith("/api/health/ready")) return JSON.stringify({ ok: true, state: "ready", commitSha: release.api });
      index += 1;
      return `<meta name="git-commit" content="${release.web}">`;
    };
  }
  function rejectingJourney() {
    let launches = 0;
    const context = { request: { post: vi.fn().mockResolvedValue({ status: () => 401 }) }, close: vi.fn().mockResolvedValue(undefined) };
    const browser = { newContext: vi.fn().mockResolvedValue(context), close: vi.fn().mockResolvedValue(undefined) };
    return { launch: vi.fn(async () => { launches += 1; return browser; }), launches: () => launches };
  }
  async function runWith(list: { api: string; web: string }[]) {
    vi.stubEnv("GITHUB_ACTIONS", "true");
    vi.stubEnv("GITHUB_EVENT_NAME", "workflow_dispatch");
    const fake = rejectingJourney();
    const result = await runSeekerJourney({
      passwords: { seeker: "seeker-secret-canary", referrer: "referrer-secret-canary" },
      launch: fake.launch, fetchText: releases(list), makeDir: async () => {}, persist: async () => {},
    });
    return { result, launches: fake.launches() };
  }

  it("retries the journey when the live web release changes mid-run", async () => {
    const oldRelease = r("a", "b"), newRelease = r("a", "c");
    const { result, launches } = await runWith([oldRelease, newRelease, newRelease]);
    expect(launches).toBe(2);
    expect(result.summary.release).toEqual(newRelease);
    expect(result.summary.stableRelease).toBe(true);
    expect(result.summary.roles[0].routes.some((entry: { route: string }) => entry.route === "/release#identity")).toBe(false);
  });

  it("retries the journey when the live API release changes mid-run", async () => {
    const oldRelease = r("a", "b"), newRelease = r("c", "b");
    const { result, launches } = await runWith([oldRelease, newRelease, newRelease]);
    expect(launches).toBe(2);
    expect(result.summary.release).toEqual(newRelease);
    expect(result.summary.stableRelease).toBe(true);
    expect(result.summary.roles[0].routes.some((entry: { route: string }) => entry.route === "/release#identity")).toBe(false);
  });

  it("keeps the /release#identity failure after bounded retries when every attempt sees a release change", async () => {
    const { result, launches } = await runWith([r("a", "1"), r("b", "2"), r("c", "3"), r("d", "4"), r("e", "5"), r("f", "6")]);
    expect(launches).toBe(3);
    expect(result.summary.stableRelease).toBe(false);
    expect(result.summary.roles[0].routes.some((entry: { route: string; fails: string[] }) =>
      entry.route === "/release#identity" && entry.fails.includes("Ready API/web releases were not stable throughout the run"))).toBe(true);
  });

  it("does not retry when the release stayed stable", async () => {
    const { result, launches } = await runWith([r("a", "b")]);
    expect(launches).toBe(1);
    expect(result.summary.stableRelease).toBe(true);
    expect(result.summary.roles[0].routes.some((entry: { route: string }) => entry.route === "/release#identity")).toBe(false);
  });

  it("retries only when the release changed, the attempt cleaned up and attempts remain", () => {
    const start = r("a", "b");
    expect(shouldRetryJourney({ start, after: r("a", "c"), cleanup: null, attempt: 1 })).toBe(true);
    expect(shouldRetryJourney({ start, after: r("c", "b"), cleanup: { ok: true }, attempt: 1 })).toBe(true);
    expect(shouldRetryJourney({ start, after: start, cleanup: null, attempt: 1 })).toBe(false);
    expect(shouldRetryJourney({ start, after: r("a", "c"), cleanup: { ok: false }, attempt: 1 })).toBe(false);
    expect(shouldRetryJourney({ start, after: r("a", "c"), cleanup: null, attempt: 3 })).toBe(false);
    expect(shouldRetryJourney({ start: { api: null, web: null }, after: r("a", "c"), cleanup: null, attempt: 1 })).toBe(false);
  });
});

// Issue #3729: the app keeps `html { scroll-behavior: smooth }` on, so the keyboard walk's focus snapshot can read
// the focused Send button still outside the viewport right after Tab. Reduced motion turns the global smooth scroll
// off (client/src/index.css `@media (prefers-reduced-motion: reduce)`), so both journey contexts request it.
describe("reduced motion for the keyboard walk (issue #3729)", () => {
  it("creates the seeker and referrer contexts with reduced motion beside the existing viewport and serviceWorkers", async () => {
    vi.stubEnv("GITHUB_ACTIONS", "true");
    vi.stubEnv("GITHUB_EVENT_NAME", "workflow_dispatch");
    const reply = (body: object | null, status = 200) => ({ status: () => status, json: async () => body });
    const contexts = (["seeker", "referrer"] as const).map(audience => ({
      request: {
        post: vi.fn(async () => reply({}, 200)),
        get: vi.fn(async (target: string) => {
          const pathname = new URL(target).pathname;
          if (pathname === "/api/trpc/auth.me") return reply({ result: { data: { json: { email: ACCOUNTS[audience].email } } } });
          return reply({ error: "stop" }, 503);
        }),
      },
      close: vi.fn(async () => {}),
    }));
    let index = 0;
    const browser = { newContext: vi.fn(async (_options: Record<string, unknown>) => contexts[index++]), close: vi.fn(async () => {}) };
    const result = await runSeekerJourney({
      passwords: { seeker: "seeker-secret-canary", referrer: "referrer-secret-canary" },
      launch: vi.fn().mockResolvedValue(browser),
      fetchText: async (url: string) => url.endsWith("/api/health/ready")
        ? JSON.stringify({ ok: true, state: "ready", commitSha: "a".repeat(40) })
        : `<meta name="git-commit" content="${"b".repeat(40)}">`,
      makeDir: async () => {}, persist: async () => {},
    });
    expect(result.summary.failureCode).toBe("sandbox_company_unavailable");
    expect(browser.newContext).toHaveBeenCalledTimes(2);
    for (const [options] of browser.newContext.mock.calls) {
      expect(options).toEqual({ viewport: VIEWPORTS[0], serviceWorkers: "block", reducedMotion: "reduce" });
    }
  });

  it("keeps the quote step's keyboard walk to the Send button", () => {
    const source = readFileSync(new URL("./live-qa-seeker-journey.mjs", import.meta.url), "utf8");
    expect(source).toContain("keyboardStep(page, { selector: 'main button[data-g-primary=\"true\"]' })");
  });
});
