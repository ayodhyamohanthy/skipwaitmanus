// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GOAL_LANDING_H1, GOAL_LANDING_H1_NAMES, GOAL_LANDING_H1_PREFIX, LANDING_COMPANIES } from "../shared/landingContent";
import { PERF_ROUTES, newPerfEvidence, perfDataReady, perfDomReady, recordPerfResponse, type PerfRouteId } from "../e2e/perfBudgetReady";

const domReady = (id: PerfRouteId) => perfDomReady({ id, homeHeading: GOAL_LANDING_H1 });

const empty = (title: string) => `<div data-testid="goal-empty-state"><p>${title}</p><p>Details</p></div>`;
const row = '<div data-testid="goal-list-row">A real request</div>';
const content: Record<PerfRouteId, string> = {
  home: `<div data-testid="goal-mobile-landing"><main><h1>${GOAL_LANDING_H1_PREFIX} <span aria-hidden="true" data-testid="hero-logo-slot">${LANDING_COMPANIES.map(company => `<img src="/brand/companies/${company.slug}.svg" alt="">`).join("")}</span><span class="sr-only">${GOAL_LANDING_H1_NAMES}</span></h1><form role="search"><input name="q"><button type="submit">Search</button></form></main></div>`,
  explore: '<main data-skipwait-screen="find-a-referral"><p data-testid="goal-directory-summary">1 company</p><ul aria-label="Companies"><li data-testid="goal-company-acme">Acme</li></ul></main>',
  requests: '<main data-skipwait-screen="my-requests"><section aria-labelledby="requests-next-step"><button data-g-primary="true">Explore</button></section></main>',
  "referrer-home": '<main data-skipwait-screen="referrer-home"><div role="progressbar" aria-label="3 of 3 monthly referral capacity remaining"></div><section aria-labelledby="referrer-requests-heading"><h2 id="referrer-requests-heading">Requests waiting</h2></section></main>',
  queue: `<main><section aria-labelledby="queue-h">${row}</section></main>`,
  inbox: `<main data-skipwait-screen="inbox">${row}</main>`,
};
const mount = (id: PerfRouteId, suffix = "") => { document.body.innerHTML = content[id] + suffix; };
const access = { verifiedCompanyAccess: true, workEmailDomain: "acme.example", codeRequired: false };
const list = { requests: [] };
const observe = (evidence: ReturnType<typeof newPerfEvidence>, path: string, payload: object, status = 200) => recordPerfResponse(evidence, { path, status, body: JSON.stringify(payload) }, "123", "acme.example");

beforeEach(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const top = this.hasAttribute("data-below-fold") ? 1000 : 100;
    return { x: 10, y: top, top, left: 10, right: 310, bottom: top + 40, width: 300, height: 40, toJSON: () => ({}) };
  });
});
afterEach(() => { vi.restoreAllMocks(); document.body.innerHTML = ""; });

describe("performance readiness is resolved content, not the shell", () => {
  it("uses the exact six safe route ids", () => {
    expect(PERF_ROUTES.map(route => route.id)).toEqual(["home", "explore", "requests", "referrer-home", "queue", "inbox"]);
    expect(PERF_ROUTES.map(route => route.readiness)).toEqual(PERF_ROUTES.map(route => route.id));
  });
  it.each(PERF_ROUTES)("rejects shell-only $id and accepts its populated content", ({ id }) => {
    document.body.innerHTML = '<nav>SkipWait</nav><main><h1>Page</h1><a href="/queue">Queue</a></main>';
    expect(domReady(id)).toBe(false);
    mount(id);
    expect(domReady(id)).toBe(true);
  });
  it("rejects the retired home heading even with ready search controls", () => {
    mount("home");
    document.querySelector("h1")?.replaceChildren("Referrals, straight from people inside.");
    expect(domReady("home")).toBe(false);
  });
  it.each(['data-testid="goal-skeleton-rows"', 'data-testid="goal-error-state"', 'data-testid="asks-slots-error"', 'data-skipwait-loading="true"', 'aria-busy="true"', 'data-skipwait-screen="referrer-step-up"', 'data-testid="goal-offline-state"', 'role="alert"'])("rejects %s beside otherwise ready content", marker => {
    mount("inbox", `<div ${marker}>Not ready</div>`);
    expect(domReady("inbox")).toBe(false);
  });
  it.each(["display:none", "visibility:hidden", "opacity:0"])("rejects a hidden ready marker (%s)", style => {
    mount("requests");
    document.querySelector("section")?.setAttribute("style", style);
    expect(domReady("requests")).toBe(false);
  });
  it("rejects below-fold markers, hidden ancestors and disabled landing search", () => {
    mount("inbox"); document.querySelector('[data-testid="goal-list-row"]')?.setAttribute("data-below-fold", "");
    expect(domReady("inbox")).toBe(false);
    mount("inbox"); document.querySelector("main")?.setAttribute("hidden", "");
    expect(domReady("inbox")).toBe(false);
    mount("home"); document.querySelector("button")?.setAttribute("disabled", "");
    expect(domReady("home")).toBe(false);
  });
  it("accepts only the route's honest empty state", () => {
    document.body.innerHTML = `<main data-skipwait-screen="find-a-referral">${empty("No matching companies yet")}</main>`;
    expect(domReady("explore")).toBe(true);
    for (const title of ["New requests are paused", "No requests right now.", "Ready to help?"]) {
      document.body.innerHTML = `<main>${empty(title)}</main>`; expect(domReady("queue")).toBe(true);
    }
    document.body.innerHTML = `<main>${empty("Verify your work email.")}</main>`;
    expect(domReady("queue")).toBe(false);
    document.body.innerHTML = '<main data-skipwait-screen="inbox"><section aria-labelledby="goal-next-step-heading"><p>No conversations yet.</p></section></main>';
    expect(domReady("inbox")).toBe(true);
  });
  it("rejects partial inbox alerts and the still-loading sentence even with rows", () => {
    mount("inbox", '<p role="status">Still checking for replies and new referral requests.</p>');
    expect(domReady("inbox")).toBe(false);
    mount("inbox", '<div role="alert">Some conversations could not load.</div>');
    expect(domReady("inbox")).toBe(false);
  });
});

describe("navigation-scoped successful API evidence", () => {
  it("requires mine, verified access and both inbox lists; a row is insufficient", () => {
    const evidence = newPerfEvidence();
    observe(evidence, "/api/trpc/auth.me?batch=1", [{ result: { data: { json: { id: 123 } } } }]);
    observe(evidence, "/api/company-referrals/mine", list);
    observe(evidence, "/api/company-referrals/access", access);
    expect(perfDataReady("inbox", evidence)).toBe(false);
    observe(evidence, "/api/referrer/home-bundle?parts=inbox", { access, inboxNew: list, inboxCompleted: null });
    expect(perfDataReady("inbox", evidence)).toBe(false);
    observe(evidence, "/api/company-referrals/inbox?scope=new", list);
    expect(perfDataReady("inbox", evidence)).toBe(false);
    observe(evidence, "/api/company-referrals/inbox?scope=completed", list, 500);
    expect(perfDataReady("inbox", evidence)).toBe(false);
    observe(evidence, "/api/company-referrals/inbox?scope=completed", list);
    expect(perfDataReady("inbox", evidence)).toBe(true);
    expect(perfDataReady("inbox", newPerfEvidence())).toBe(false);
  });
  it("accepts the complete inbox bundle and refuses step-up or wrong-company access", () => {
    for (const verdict of [access, { ...access, codeRequired: true }, { ...access, workEmailDomain: "elsewhere.example" }]) {
      const evidence = newPerfEvidence();
      observe(evidence, "/api/trpc/auth.me?batch=1", [{ result: { data: { json: { id: 123 } } } }]);
      observe(evidence, "/api/company-referrals/mine", list);
      observe(evidence, "/api/referrer/home-bundle?parts=inbox", { access: verdict, inboxNew: list, inboxCompleted: list });
      expect(perfDataReady("inbox", evidence)).toBe(verdict === access);
    }
  });
  it("checks exact auth identity, malformed lists, and navigation-only queue data", () => {
    const evidence = newPerfEvidence();
    observe(evidence, "/api/trpc/other,auth.me?batch=1", [{ result: { data: { json: null } } }, { result: { data: { json: { id: 999 } } } }]);
    expect(evidence.identityMatched).toBe(false);
    observe(evidence, "/api/trpc/auth.me?batch=1", [{ result: { data: { json: { id: 123 } } } }]);
    observe(evidence, "/api/company-referrals/access", access);
    observe(evidence, "/api/company-referrals/inbox?scope=new", list);
    observe(evidence, "/api/company-referrals/inbox?scope=saved", {});
    expect(perfDataReady("queue", evidence)).toBe(false);
    observe(evidence, "/api/company-referrals/inbox?scope=saved", list);
    expect(perfDataReady("queue", evidence)).toBe(true);
    observe(evidence, "/api/company-referrals/access", { ...access, codeRequired: true });
    expect(perfDataReady("queue", evidence)).toBe(false);
  });
});
