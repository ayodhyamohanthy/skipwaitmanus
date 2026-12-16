// @vitest-environment jsdom
import { queryAllByRole } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runNetwork } from "./live-qa-network.mjs";
import { ACCOUNTS, ORIGIN } from "./live-qa-signed-in.mjs";

type Scenario = {
  entry: "role" | "direct" | "missing";
  hydrationMs?: number;
  commitMs?: number;
  lcpMs?: number;
  submit?: "disabled" | "aria-disabled" | "busy";
};
type GuardRoute = {
  request: () => { url: () => string; method: () => string; isNavigationRequest: () => boolean; headers: () => Record<string, string>; postDataJSON: () => null };
  continue: () => Promise<void>;
  abort: () => Promise<void>;
};
type Entry = { route: string; status: number | null; fails: string[]; lcpMs?: number | null; commitMs?: number | null };
const SUBMIT = '[data-testid="seeker-sign-in"] button[type="submit"][data-g-primary="true"]';

// Virtual navigation time and a real DOM run the runner's own readiness predicate;
// unrelated public pages are usable, while offline/authenticated journeys are out of scope.
function fixture(scenario: Scenario) {
  let clock = 0, current = "", hydrated = false, submissions = 0;
  let guard: ((route: GuardRoute) => Promise<void>) | undefined;
  const clicks: string[] = [], writes: string[] = [], waits: number[] = [];
  const fills: { form: string | null; value: string; atMs: number }[] = [];
  const observers: { type: string; buffered: boolean }[] = [];
  vi.spyOn(performance, "now").mockImplementation(() => clock);
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    return new DOMRect(0, 0, this.closest("[hidden]") ? 0 : 200, 44);
  });
  vi.stubGlobal("PerformanceObserver", class {
    constructor(private readonly callback: (list: { getEntries: () => { startTime: number }[] }) => void) {}
    observe(options: { type: string; buffered: boolean }) {
      observers.push(options);
      this.callback({ getEntries: () => [{ startTime: scenario.lcpMs ?? 1200 }] });
    }
  });
  function form() {
    document.body.innerHTML = '<button type="button" data-g-primary="true">Continue with Google</button><form data-testid="seeker-sign-in"><label>Email address<input type="email"></label><button type="submit" data-g-primary="true" aria-disabled="true">Email me a sign-in link</button></form>';
    document.querySelector("form")?.addEventListener("submit", event => {
      event.preventDefault(); submissions += 1; writes.push("POST /api/auth/workos/email-code/send");
    });
  }
  function update() {
    if (current !== `${ORIGIN}/sign-in`) return;
    if (!hydrated && clock >= (scenario.hydrationMs ?? 600)) {
      hydrated = true;
      if (scenario.entry === "direct") form();
      else if (scenario.entry === "role") {
        document.body.innerHTML = '<button type="button">I want a referral <span>Find someone at your target company.</span></button><button type="button">I can refer someone</button>';
        document.querySelector("button")?.addEventListener("click", form);
      } else document.body.innerHTML = '<button type="button" data-g-primary="true">Continue with Google</button>';
    }
    const submit = document.querySelector(SUBMIT), input = document.querySelector('input[type="email"]');
    if (submit instanceof HTMLButtonElement && input instanceof HTMLInputElement) {
      submit.disabled = scenario.submit === "disabled";
      submit.setAttribute("aria-busy", String(scenario.submit === "busy"));
      submit.setAttribute("aria-disabled", String(!input.value || clock < (scenario.commitMs ?? 1600) || scenario.submit === "aria-disabled"));
    }
  }
  function poll(predicate: () => boolean, timeout: number, interval = 50) {
    waits.push(timeout);
    const start = clock, deadline = start + timeout;
    const expiredAt = start + (Math.floor(timeout / interval) + 1) * interval;
    do {
      update();
      if (predicate()) return;
      // Hydration and commit readiness are the only scheduled state changes;
      // clicks/fills are synchronous between waits. Check each transition on the
      // original polling grid, then skip unchanged ticks to just past the deadline.
      const nextTransition = Math.min(...[scenario.hydrationMs ?? 600, scenario.commitMs ?? 1600].filter(atMs => atMs > clock));
      clock = Math.min(start + Math.ceil((nextTransition - start) / interval) * interval, expiredAt);
    } while (clock <= deadline);
    throw Error("Fixture action timed out");
  }
  class Locator {
    constructor(private readonly query: () => Element[]) {}
    elements(): Element[] { update(); return this.query(); }
    first(): Locator { return new Locator(() => this.elements().slice(0, 1)); }
    or(other: Locator): Locator { return new Locator(() => [...new Set([...this.elements(), ...other.elements()])]); }
    visible(): boolean {
      return this.elements().some(element => !element.closest("[hidden]") && getComputedStyle(element).display !== "none" && getComputedStyle(element).visibility !== "hidden");
    }
    async isVisible() { return this.visible(); }
    async waitFor(options: { state: string; timeout: number }) {
      expect(options.state).toBe("visible"); poll(() => this.visible(), options.timeout);
    }
    async click(options: { timeout: number }) {
      poll(() => this.visible(), options.timeout);
      const element = this.elements()[0];
      if (!(element instanceof HTMLButtonElement)) throw Error("Expected a button");
      clicks.push(element.textContent ?? ""); element.click();
    }
    async fill(value: string, options: { timeout: number }) {
      poll(() => this.visible(), options.timeout);
      const element = this.elements()[0];
      if (!(element instanceof HTMLInputElement)) throw Error("Expected an input");
      element.value = value; element.dispatchEvent(new Event("input", { bubbles: true }));
      fills.push({ form: element.closest("[data-testid]")?.getAttribute("data-testid") ?? null, value, atMs: clock });
    }
  }
  const browser = {
    close: async () => {},
    newContext: async (options: { viewport: { width: number; height: number }; serviceWorkers: string }) => {
      expect(options.viewport).toEqual({ width: 390, height: 844 });
      const scripts: (() => void)[] = [];
      return {
        route: async (_pattern: string, callback: (route: GuardRoute) => Promise<void>) => { guard = callback; },
        close: async () => {}, setOffline: async () => {},
        request: { post: async (url: string) => { writes.push(`POST ${url}`); throw Error("No auth write expected"); } },
        newCDPSession: async () => ({ send: async () => {} }),
        newPage: async () => ({
          addInitScript: async (script: () => void) => { scripts.push(script); },
          goto: async (url: string, navigation: { timeout: number }) => {
            if (options.serviceWorkers === "allow") throw Error("Offline fixture not provided");
            expect(navigation.timeout).toBe(30000);
            current = url; clock = 0; hydrated = false;
            document.body.innerHTML = url.endsWith("/sign-in") ? "<main>Loading</main>" : '<button data-g-primary="true">Continue</button>';
            for (const script of scripts) script();
            return { status: () => 200 };
          },
          url: () => current,
          locator: (selector: string) => new Locator(() => [...document.querySelectorAll(selector)]),
          getByRole: (role: string, options: { name: string | RegExp; exact?: boolean }) => new Locator(() => queryAllByRole(document.body, role, options)),
          waitForFunction: async (predicate: (selector: string) => boolean, selector: string, options: { timeout: number; polling: number }) => {
            poll(() => predicate(selector), options.timeout, options.polling);
          },
          waitForTimeout: async (ms: number) => { clock += ms; },
          evaluate: async <T>(callback: () => T) => callback(),
          screenshot: async () => {},
        }),
      };
    },
  };
  async function run() {
    const result: { summary: { roles: { role: string; routes: Entry[] }[] } } = await runNetwork({
      launch: async () => browser, persist: async () => {}, makeDir: async () => {},
      fetchText: async (url: string) => url.endsWith("/ready")
        ? JSON.stringify({ ok: true, state: "ready", commitSha: "a".repeat(40) })
        : `<meta name="git-commit" content="${"b".repeat(40)}">`,
    });
    const entry = result.summary.roles.find(role => role.role === "network-public")?.routes.find(entry => entry.route === "/sign-in");
    if (!entry) throw Error("Sign-in was not measured");
    expect(writes).toEqual([]); expect(submissions).toBe(0);
    return entry;
  }
  async function authPost(pathname: string) {
    if (!guard) throw Error("Missing network guard");
    const decisions: string[] = [];
    await guard({
      request: () => ({ url: () => `${ORIGIN}${pathname}`, method: () => "POST", isNavigationRequest: () => false, headers: () => ({}), postDataJSON: () => null }),
      continue: async () => { decisions.push("continue"); }, abort: async () => { decisions.push("abort"); },
    });
    return decisions;
  }
  return { run, clicks, fills, waits, observers, authPost };
}

afterEach(() => { document.body.innerHTML = ""; vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("BUG-2090 public phone sign-in measurement", () => {
  it("awaits delayed role hydration, selects only the seeker and measures its filled form", async () => {
    const h = fixture({ entry: "role", hydrationMs: 1800, commitMs: 2600 });
    expect(await h.run()).toMatchObject({ status: 200, lcpMs: 1200, commitMs: 2600, fails: [] });
    expect(h.clicks).toEqual(["I want a referral Find someone at your target company."]);
    expect(h.fills).toEqual([{ form: "seeker-sign-in", value: ACCOUNTS.seeker.email, atMs: 1800 }]);
    expect(h.waits.every(timeout => timeout === 30000)).toBe(true);
    expect(h.observers).toEqual(Array.from({ length: 5 }, () => ({ type: "largest-contentful-paint", buffered: true })));
  });

  it("fills a directly rendered seeker form without clicking another action", async () => {
    const h = fixture({ entry: "direct", hydrationMs: 700 });
    expect(await h.run()).toMatchObject({ commitMs: 1600, fails: [] });
    expect(h.clicks).toEqual([]);
    expect(h.fills).toEqual([{ form: "seeker-sign-in", value: ACCOUNTS.seeker.email, atMs: 700 }]);
  });

  it("fails closed when neither the role nor the form appears", async () => {
    const h = fixture({ entry: "missing" });
    expect((await h.run()).fails).toContain("Slow-network measurement could not complete");
    expect(h.clicks).toEqual([]); expect(h.fills).toEqual([]);
    expect(h.waits.at(-1)).toBe(30000);
  });

  it.each(["disabled", "aria-disabled", "busy"] as const)("keeps a %s seeker submit red even with an enabled Google primary", async submit => {
    const h = fixture({ entry: "direct", submit });
    expect(await h.run()).toMatchObject({ commitMs: null, fails: ["Primary action did not become usable", "Commit usable time was not measured"] });
    expect(h.clicks).toEqual([]); expect(h.fills).toHaveLength(1);
  });

  it("includes role selection and hydration in the original navigation's commit budget", async () => {
    const h = fixture({ entry: "role", hydrationMs: 3500, commitMs: 5050 });
    expect(await h.run()).toMatchObject({ lcpMs: 1200, commitMs: 5050, fails: ["Commit usable 5050 ms exceeds 5000 ms"] });
    expect(h.fills[0]?.atMs).toBe(3500);
  });

  it("retains the exact inclusive LCP and commit limits", async () => {
    expect(await fixture({ entry: "role", lcpMs: 4000, commitMs: 5000 }).run()).toMatchObject({ lcpMs: 4000, commitMs: 5000, fails: [] });
    expect(await fixture({ entry: "direct", lcpMs: 4001 }).run()).toMatchObject({ fails: ["LCP 4001 ms exceeds 4000 ms"] });
  });

  it("keeps authentication POSTs blocked after the read-only role-and-fill path", async () => {
    const h = fixture({ entry: "role" });
    await h.run();
    for (const route of ["/api/auth/workos/email-code/send", "/api/auth/otp/send", "/api/auth/password/sign-in", "/api/auth/reviewer/sign-in"]) {
      expect(await h.authPost(route)).toEqual(["abort"]);
    }
  });
});
