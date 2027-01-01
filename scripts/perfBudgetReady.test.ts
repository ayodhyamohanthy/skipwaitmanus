// @vitest-environment jsdom
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import GoalMobileLanding from "../client/src/pages/goal/home/GoalMobileLanding";
import { landingIsland } from "./prerender-public-pages";
import { GOAL_LANDING_H1 } from "../shared/landingContent";
import { readFileSync } from "node:fs";
import path from "node:path";
import { PERF_ROUTES, newPerfEvidence, perfDataReady, perfDomReady, recordPerfResponse, type PerfRouteId } from "../e2e/perfBudgetReady";

const domReady = (id: PerfRouteId) => perfDomReady({ id, homeHeading: GOAL_LANDING_H1 });

// BUG-7817: the empty states the pages render today, read from their source. The predicate runs serialized in the
// browser, so it keeps its own copy of the words; these readings make a copy change fail here instead of in e2e
// shard 1, where an empty queue read as "not ready" after ef30e2e0e7 renamed two of the titles.
const source = (file: string) => readFileSync(path.resolve(__dirname, "..", file), "utf8");
/** Every GoalEmptyState title in MyCompanyInbox's no-requests branch (paused, active, at capacity). */
function queueEmptyTitles(): string[] {
  const inbox = source("client/src/pages/MyCompanyInbox.tsx");
  const start = inbox.indexOf("else if (!requests.length) {");
  const end = inbox.indexOf("<GoalErrorState", start);
  const block = start >= 0 && end > start ? inbox.slice(start, end) : "";
  return [...block.matchAll(/<GoalEmptyState[^>]*?\btitle="([^"]+)"/g)].map(match => match[1]);
}
/** Both no-conversations reasons GoalInbox gives when no thread is active. */
function inboxEmptyReasons(): string[] {
  const match = source("client/src/pages/goal/inbox/GoalInbox.tsx").match(/const reason = hasClosedThreads \? "([^"]+)" : "([^"]+)";/);
  return match ? [match[1], match[2]] : [];
}

const empty = (title: string) => `<div data-testid="goal-empty-state"><p>${title}</p><p>Details</p></div>`;
const row = '<div data-testid="goal-list-row">A real request</div>';
const content: Record<PerfRouteId, string> = {
  home: renderToStaticMarkup(createElement(GoalMobileLanding)),
  explore: '<main data-skipwait-screen="find-a-referral"><p data-testid="goal-directory-summary">1 company</p><ul aria-label="Companies"><li data-testid="goal-company-acme">Acme</li></ul></main>',
  requests: '<main data-skipwait-screen="my-requests"><section aria-labelledby="requests-next-step"><button data-g-primary="true">Explore</button></section></main>',
  "referrer-home": '<main data-skipwait-screen="referrer-home"><div role="progressbar" aria-label="3 of 3 referral capacity remaining"></div><section aria-labelledby="referrer-requests-heading"><h2 id="referrer-requests-heading">Requests waiting</h2></section></main>',
  queue: `<main><section aria-labelledby="queue-h">${row}</section></main>`,
  inbox: `<main data-skipwait-screen="inbox">${row}</main>`,
};
const mount = (id: PerfRouteId, suffix = "") => { document.body.innerHTML = content[id] + suffix; };
const homeControl = (selector: string): HTMLElement => {
  const element = document.querySelector(`[data-testid="goal-mobile-landing"] ${selector}`);
  if (!(element instanceof HTMLElement)) throw new Error(`Missing landing control: ${selector}`);
  return element;
};
const access = { verifiedCompanyAccess: true, workEmailDomain: "acme.example", codeRequired: false };
const list = { requests: [] };
const observe = (evidence: ReturnType<typeof newPerfEvidence>, path: string, payload: object, status = 200) => recordPerfResponse(evidence, { path, status, body: JSON.stringify(payload) }, "123", "acme.example");

beforeEach(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const top = this.hasAttribute("data-below-fold") ? 1000 : 100;
    return { x: 10, y: top, top, left: 10, right: 310, bottom: top + 40, width: 300, height: 40, toJSON: () => ({}) };
  });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); document.body.innerHTML = ""; });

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
  // PERF-hero-static-island: this is the shape production actually serves - the hero in the static island
  // outside #root, and the phone landing without its own header and hero. The fixture above mounts the phone
  // landing alone, which is the shape the harness used to assume; that assumption is what let the probe time
  // out on the island branch in CI while these unit tests stayed green.
  it("accepts the shipped landing, whose hero paints from the static island outside #root", () => {
    document.body.innerHTML = `<div id="sw-hero-island" data-sw-island="hero" data-sw-island-canonical="/">${landingIsland()}</div>`
      + renderToStaticMarkup(createElement(GoalMobileLanding, { heroIsland: true }));
    expect(document.querySelector('[data-testid="goal-mobile-landing"] h1')).toBeNull();
    expect(domReady("home")).toBe(true);
  });
  it("still rejects a landing whose hero is in neither the island nor the app root", () => {
    document.body.innerHTML = renderToStaticMarkup(createElement(GoalMobileLanding, { heroIsland: true }));
    expect(domReady("home")).toBe(false);
  });
  it("rejects a shipped landing whose island hero is disabled at the commit point", () => {
    document.body.innerHTML = `<div id="sw-hero-island" data-sw-island="hero">${landingIsland()}</div>`
      + renderToStaticMarkup(createElement(GoalMobileLanding, { heroIsland: true }));
    document.querySelector("#sw-hero-island button[type=\"submit\"]")?.setAttribute("disabled", "");
    expect(domReady("home")).toBe(false);
  });
  it("rejects the retired home heading even with ready referral controls", () => {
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
  it("rejects below-fold markers, hidden ancestors and disabled landing commit", () => {
    mount("inbox"); document.querySelector('[data-testid="goal-list-row"]')?.setAttribute("data-below-fold", "");
    expect(domReady("inbox")).toBe(false);
    mount("inbox"); document.querySelector("main")?.setAttribute("hidden", "");
    expect(domReady("inbox")).toBe(false);
    mount("home"); homeControl('button[type="submit"]').setAttribute("disabled", "");
    expect(domReady("home")).toBe(false);
  });
  it("accepts every empty state the queue and inbox render today (BUG-7817)", () => {
    const queueTitles = queueEmptyTitles();
    expect(queueTitles).toHaveLength(3);
    for (const title of queueTitles) {
      document.body.innerHTML = `<main>${empty(title)}</main>`;
      expect(domReady("queue"), `queue empty state "${title}"`).toBe(true);
    }
    const inboxReasons = inboxEmptyReasons();
    expect(inboxReasons).toHaveLength(2);
    for (const reason of inboxReasons) {
      document.body.innerHTML = `<main data-skipwait-screen="inbox"><section aria-labelledby="goal-next-step-heading"><p>${reason}</p></section></main>`;
      expect(domReady("inbox"), `inbox reason "${reason}"`).toBe(true);
    }
  });
  it("accepts only the route's honest empty state", () => {
    document.body.innerHTML = `<main data-skipwait-screen="find-a-referral">${empty("No matching companies yet")}</main>`;
    expect(domReady("explore")).toBe(true);
    for (const title of ["New referral requests are paused", "No referrals to review right now.", "Ready to help?"]) {
      document.body.innerHTML = `<main>${empty(title)}</main>`; expect(domReady("queue")).toBe(true);
    }
    document.body.innerHTML = `<main>${empty("Verify your work email.")}</main>`;
    expect(domReady("queue")).toBe(false);
    for (const retired of ["New requests are paused", "No requests right now."]) {
      document.body.innerHTML = `<main>${empty(retired)}</main>`; expect(domReady("queue"), `retired title "${retired}"`).toBe(false);
    }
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

describe("unified landing readiness", () => {
  it("accepts the mounted default landing with the shared search and job link field", () => {
    render(createElement(GoalMobileLanding));
    expect(homeControl('input[name="q"]').getAttribute("type")).toBe("text");
    expect(homeControl('form[action="/explore"]').getAttribute("method")).toBe("get");
    expect(homeControl('button[type="submit"]').textContent?.trim()).toBe("Search");
    expect(domReady("home")).toBe(true);
  });
  it("rejects a retired Search-only shell even with the exact heading", () => {
    mount("home");
    homeControl("form").outerHTML = '<form role="search" action="/explore" method="get"><input name="q"><button type="submit">Search</button></form>';
    expect(domReady("home")).toBe(false);
  });
  it.each([
    ["disabled", ""], ["aria-disabled", "true"], ["readonly", ""], ["type", "hidden"],
    ["hidden", ""], ["aria-hidden", "true"], ["style", "display:none"], ["data-below-fold", ""],
  ])("rejects an unusable landing input (%s=%s)", (attribute, value) => {
    mount("home");
    expect(domReady("home")).toBe(true);
    homeControl("input").setAttribute(attribute, value);
    expect(domReady("home")).toBe(false);
  });
  it.each(["missing", "jobUrl"])("rejects a missing or wrong landing input (%s)", name => {
    mount("home");
    expect(domReady("home")).toBe(true);
    if (name === "missing") homeControl("input").remove();
    else homeControl("input").setAttribute("name", name);
    expect(domReady("home")).toBe(false);
  });
  it.each([
    ["action", ""], ["action", "/ask"], ["action", "https://elsewhere.example/ask"], ["method", "post"],
  ])("rejects a wrong search destination (%s=%s)", (attribute, value) => {
    mount("home");
    expect(domReady("home")).toBe(true);
    homeControl("form").setAttribute(attribute, value);
    expect(domReady("home")).toBe(false);
  });
  it.each([
    ["type", "button"], ["data-g-primary", "false"], ["disabled", ""], ["aria-disabled", "true"],
    ["hidden", ""], ["style", "visibility:hidden"], ["data-below-fold", ""],
  ])("rejects an unusable search button (%s=%s)", (attribute, value) => {
    mount("home");
    expect(domReady("home")).toBe(true);
    homeControl('button[type="submit"]').setAttribute(attribute, value);
    expect(domReady("home")).toBe(false);
  });
  it.each(["missing", "Request a referral"])("rejects a missing or wrong search button (%s)", label => {
    mount("home");
    expect(domReady("home")).toBe(true);
    if (label === "missing") homeControl('button[type="submit"]').remove();
    else homeControl('button[type="submit"]').replaceChildren(label);
    expect(domReady("home")).toBe(false);
  });
  it.each(['data-testid="goal-error-state"', 'data-testid="goal-offline-state"', 'aria-busy="true"'])("retains the landing's %s guard", marker => {
    mount("home");
    expect(domReady("home")).toBe(true);
    document.body.insertAdjacentHTML("beforeend", `<div ${marker}>Not ready</div>`);
    expect(domReady("home")).toBe(false);
  });
  it("rejects the real landing while offline", () => {
    mount("home");
    expect(domReady("home")).toBe(true);
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    expect(domReady("home")).toBe(false);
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
  it("accepts one verdict-and-lists call for inbox, and refuses it without the lists or the verification", () => {
    const ready = (verdict: object, inboxNew: unknown, inboxCompleted: unknown, path = "/api/company-referrals/access?inbox=1") => {
      const evidence = newPerfEvidence();
      observe(evidence, "/api/trpc/auth.me?batch=1", [{ result: { data: { json: { id: 123 } } } }]);
      observe(evidence, "/api/company-referrals/mine", list);
      observe(evidence, path, { ...verdict, inboxNew, inboxCompleted });
      return perfDataReady("inbox", evidence);
    };
    expect(ready(access, list, list)).toBe(true);
    expect(ready(access, null, list)).toBe(false);
    expect(ready({ ...access, verifiedCompanyAccess: false }, list, list)).toBe(false);
    expect(ready({ ...access, codeRequired: true }, list, list)).toBe(false);
    expect(ready(access, list, list, "/api/company-referrals/access")).toBe(false);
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
