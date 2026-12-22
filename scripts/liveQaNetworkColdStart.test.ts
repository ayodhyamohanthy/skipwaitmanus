// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { runNetwork } from "./live-qa-network.mjs";
import { ORIGIN } from "./live-qa-signed-in.mjs";

const home = '<main><button data-testid="landing-bar-commit" data-g-primary="true">Search</button></main>';
const retry = '<main data-skipwait-screen="offline"><button data-g-primary="true">Try again</button></main>';
const failure = "Service-worker offline cold start could not complete";
type Scenario = {
  html?: string; url?: string; status?: number; workerResponse?: boolean;
  onlineHtml?: string; ready?: boolean; controlled?: boolean; noAnswer?: boolean;
  onlineBeforeReload?: boolean; onlineAfterReload?: boolean; noOnlineHint?: boolean;
};
type Entry = { route: string; status: number | null; fails: string[]; capture: string | null };

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

// Exercise the runner's actual selectors and browser predicates, not a mock "page passed" flag.
async function run(s: Scenario = {}) {
  let offline = false, offlineDocument = false, current = "about:blank";
  const events: string[] = [], waits: string[] = [];
  const worker = { state: "activated" };
  vi.stubGlobal("navigator", {
    get onLine() {
      if (s.noOnlineHint) return undefined;
      if (!offline) return true;
      return (offlineDocument ? s.onlineAfterReload : s.onlineBeforeReload) ?? false;
    },
    serviceWorker: {
      ready: Promise.resolve({ active: s.ready === false ? null : worker }),
      controller: s.controlled === false ? null : worker,
    },
  });
  function locator(selector: string, text?: RegExp) {
    // Playwright resolves the selector and text filter in the document current at click time.
    const matches = () => Array.from(document.querySelectorAll(selector))
      .filter(node => !text || text.test(node.textContent ?? ""));
    return {
      first() { return this; },
      async waitFor() { if (!matches().length) throw Error("not visible"); },
      filter({ hasText }: { hasText: RegExp }) { return locator(selector, hasText); },
      async click({ trial }: { trial: boolean }) {
        const [button, extra] = matches();
        if (!trial || !button || extra || button.closest('[hidden], :disabled, [aria-disabled="true"]')) throw Error("not actionable");
        events.push(`trial: ${button.textContent}`);
      },
    };
  }
  const page = {
    locator, url: () => current,
    goto: async (url: string, options: { waitUntil: string }) => {
      waits.push(options.waitUntil);
      current = url;
      document.body.innerHTML = home;
      return { status: () => 200 };
    },
    reload: async (options: { waitUntil: string }) => {
      waits.push(options.waitUntil);
      if (offline && s.noAnswer) throw Error("private details https://example.invalid/?secret=value");
      offlineDocument = offline;
      if (offline) current = s.url ?? `${ORIGIN}/offline?from=%2F`;
      document.body.innerHTML = offline ? s.html ?? retry : s.onlineHtml ?? home;
      return { status: () => offline ? s.status ?? 200 : 200, fromServiceWorker: () => s.workerResponse ?? true };
    },
    evaluate: async <T>(predicate: () => T) => predicate(),
    waitForFunction: async (predicate: () => boolean | Promise<boolean>) => {
      if (!await predicate()) throw Error("timed out");
    },
    screenshot: async () => { events.push("capture"); },
  };
  const context = {
    newPage: async () => page,
    setOffline: async (value: boolean) => { offline = value; events.push(value ? "offline" : "online"); },
    close: async () => { events.push("closed"); },
  };
  const browser = {
    newContext: vi.fn(async ({ serviceWorkers }: { serviceWorkers: string }) => serviceWorkers === "allow"
      ? context
      : { route: async () => { throw Error("unrelated slow-network page"); }, close: async () => {} }),
    close: async () => {},
  };
  const result: { summary: { roles: { routes: Entry[] }[] } } = await runNetwork({
    launch: async () => browser, persist: async () => {}, makeDir: async () => {},
    fetchText: async (url: string) => url.endsWith("/ready")
      ? JSON.stringify({ ok: true, state: "ready", commitSha: "a".repeat(40) })
      : `<meta name="git-commit" content="${"b".repeat(40)}">`,
  });
  expect(browser.newContext).toHaveBeenCalledWith({ viewport: { width: 390, height: 844 }, serviceWorkers: "allow" });
  const entry = result.summary.roles[0].routes.find(row => row.route === "/offline");
  if (!entry) throw Error("Cold start was not measured");
  expect(events.slice(-2)).toEqual(["online", "closed"]);
  return { entry, events, waits };
}

describe("BUG-4773 public service-worker cold start", () => {
  it("rejects a 200 error boundary with a heading and its own Try again button", async () => {
    const html = '<main data-skipwait-screen="error"><h1>Something went wrong on our side.</h1><button>Try again</button></main>';
    expect((await run({ html })).entry).toMatchObject({
      status: 200, fails: [failure, "Offline retry was not usable"], capture: "offline-cold-start-390.png",
    });
  });

  it.each([
    '<main data-skipwait-snapshot="offline"><h1>You are offline</h1></main>',
    '<main data-skipwait-screen="loading"></main>',
    retry.replace("<button", "<button disabled"), retry.replace("<button", '<button aria-disabled="true"'),
    retry.replace("<button", '<button aria-busy="true"'), retry.replace("Try again", "Go home"), home,
  ])("rejects an unusable or mismatched offline document: %s", async html => {
    expect((await run({ html })).entry.fails).toEqual([failure, "Offline retry was not usable"]);
  });

  it.each([
    { url: `${ORIGIN}/offline?from=%2F`, html: retry, action: "Try again" },
    { url: `${ORIGIN}/`, html: home, action: "Search" },
  ])("captures $url only after the action is usable without activating it", async scenario => {
    const { entry, events, waits } = await run(scenario);
    expect(entry).toMatchObject({ status: 200, fails: [], capture: "offline-cold-start-390.png" });
    expect(events).toEqual(["trial: Search", "offline", `trial: ${scenario.action}`, "capture", "online", "closed"]);
    expect(waits).toEqual(["domcontentloaded", "domcontentloaded", "domcontentloaded"]);
  });

  it("rejects even a visible search button inside a prerendered home snapshot", async () => {
    const html = `<div data-skipwait-snapshot="landing-mobile">${home}</div>`;
    expect((await run({ url: `${ORIGIN}/`, html })).entry.fails).toEqual([failure, "Cached home action was not usable"]);
  });

  it("accepts a worker-served retry when Chromium resets the new document's online hint", async () => {
    const { entry } = await run({ onlineBeforeReload: false, onlineAfterReload: true });
    expect(entry).toMatchObject({ status: 200, fails: [] });
  });

  it("accepts worker proof without a supported navigator.onLine hint", async () => {
    expect((await run({ noOnlineHint: true })).entry.fails).toEqual([]);
  });

  it.each([
    [{ ready: false }, "Service worker was not ready"],
    [{ controlled: false }, "Service worker did not control the online page"],
    [{ onlineHtml: "<main>Loading</main>" }, "Online home action was not usable"],
    [{ onlineBeforeReload: true }, "Browser could not go offline"],
    [{ noAnswer: true }, "Offline reload did not answer"],
  ] as const)("records only the failed stage for %j and captures the public page", async (scenario, stage) => {
    const { entry } = await run(scenario);
    expect(entry).toMatchObject({ status: null, fails: [failure, stage], capture: "offline-cold-start-390.png" });
    expect(JSON.stringify(entry)).not.toContain("private details");
  });

  it.each([{ status: 503 }, { status: 302 }, { workerResponse: false }])("rejects unproven worker responses %j", async scenario => {
    expect((await run(scenario)).entry.fails).toContain(failure);
  });

  it.each([`${ORIGIN}/requests`, "https://example.invalid/offline", `${ORIGIN}/offline?secret=value`])("never captures or reports an unexpected URL %s", async url => {
    const { entry, events } = await run({ url });
    expect(entry.fails).toContain(failure);
    expect(JSON.stringify(entry)).not.toContain(url);
    expect(events).not.toContain("capture");
  });
});
