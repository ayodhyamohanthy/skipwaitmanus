// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { createJourneyClientFactory } from "./liveQaJourneyBrowser.mjs";
import { SANDBOX_COMPANY } from "./liveQaJourneyContracts.mjs";

vi.mock("node:fs/promises", () => ({ mkdir: vi.fn(async () => {}) }));
const ORIGIN = "https://skipwait.me";
const company = `/explore/${SANDBOX_COMPANY.slug}`;
type Fault = "goto" | "ready" | "idle" | "title" | "screenshot" | "viewport" | "dom" | "page" | "console" | "client";
function fixture(options: { fault?: Fault; finalUrl?: string; status?: number } = {}) {
  const events: string[] = [];
  const contexts: number[] = [], pages: number[] = [];
  const browser = { newContext: async () => {
    const contextId = contexts.push(contexts.length + 1);
    return {
      newPage: async () => {
        const id = pages.push(pages.length + 1);
        const handlers: { pageerror?: (error: Error) => void; console?: (message: { type: () => string; text: () => string }) => void;
          response?: (reply: { status: () => number; url: () => string; request: () => { method: () => string } }) => void } = {};
        let requested = "";
        events.push(`page:${contextId}:${id}`);
        const fail = (fault: Fault) => { if (options.fault === fault) throw new Error(`Fixture ${fault} failed`); };
        return {
          on: (event: keyof typeof handlers, handler: never) => { handlers[event] = handler; },
          setViewportSize: async (size: { width: number; height: number }) => { events.push(`viewport:${id}:${size.width}x${size.height}`); fail("viewport"); },
          goto: async (url: string) => {
            requested = url; events.push(`goto:${id}:${url}`); fail("goto");
            if (options.fault === "page") handlers.pageerror?.(new Error("Fixture render error"));
            if (options.fault === "console") handlers.console?.({ type: () => "error", text: () => "Fixture console error" });
            if (options.fault === "client") handlers.response?.({ status: () => 503, url: () => `${ORIGIN}/api/example?private=never`, request: () => ({ method: () => "GET" }) });
            return { status: () => options.status ?? 200 };
          },
          url: () => options.finalUrl ?? requested,
          waitForLoadState: async () => { events.push(`idle:${id}`); fail("idle"); },
          locator: (selector: string) => ({
            waitFor: async () => { events.push(`ready:${id}:${selector}`); fail("ready"); },
            count: async () => { events.push(`errors:${id}:${selector}`); return options.fault === "dom" ? 1 : 0; },
          }),
          title: async () => { events.push(`title:${id}`); fail("title"); return "Fixture title"; },
          screenshot: async () => { events.push(`screenshot:${id}`); fail("screenshot"); },
          close: async () => { events.push(`close:${id}`); },
        };
      },
    };
  } };
  return { clientFor: createJourneyClientFactory({ browser, redact: (text: string) => text }), events, contexts, pages };
}

describe("journey browser capture boundary", () => {
  it("allows only the role-specific exact matrix with isolated contexts, fresh pages and both viewports", async () => {
    const h = fixture();
    const seeker = h.clientFor("seeker"), referrer = h.clientFor("referrer");
    for (const [client, target] of [[seeker, company], [referrer, "/queue"], [referrer, "/conversation/9001"], [seeker, "/conversation/9001"], [seeker, "/landed"]] as const) {
      for (const width of [1280, 390]) {
        const reply = await client.capture(target, width);
        expect(reply.navigationError).toBeNull();
        expect(reply.status).toBe(200);
        expect(reply.capture).toContain(`${target.slice(1).replaceAll("/", "-")}-${width}.png`);
      }
    }
    expect(h.contexts).toHaveLength(2);
    expect(h.pages).toHaveLength(10);
    expect(h.events.filter(event => event.startsWith("page:"))).toEqual([
      "page:1:1", "page:1:2", "page:2:3", "page:2:4", "page:2:5", "page:2:6", "page:1:7", "page:1:8", "page:1:9", "page:1:10",
    ]);
    expect(h.events.filter(event => event.startsWith("ready:"))).toEqual([
      ...[1, 2].map(id => `ready:${id}:[data-skipwait-screen="explore-company"] h1`),
      ...[3, 4].map(id => `ready:${id}:[aria-labelledby="queue-h"] h2`),
      ...[5, 6].map(id => `ready:${id}:[data-testid="goal-referrer-conversation"] h1:text-is("Submit through your company.")`),
      ...[7, 8].map(id => `ready:${id}:[data-skipwait-screen="referral-conversation"]:not([data-testid="goal-referrer-conversation"]) input[aria-label="Message"]`),
      ...[9, 10].map(id => `ready:${id}:main[data-skipwait-screen="landed"] section[aria-label="Your next step"]`),
    ]);
    for (let id = 1; id <= 10; id++) {
      expect(h.events).toContain(`viewport:${id}:${id % 2 ? "1280x900" : "390x844"}`);
      expect(h.events).toContain(`close:${id}`);
      expect(h.events.some(event => event.startsWith(`ready:${id}:`))).toBe(true);
      expect(h.events.some(event => event.startsWith(`errors:${id}:`))).toBe(true);
      expect(h.events.indexOf(`screenshot:${id}`)).toBeGreaterThan(h.events.indexOf(`idle:${id}`));
    }
  });

  it.each(["admin", "public", "", "toString", "constructor", "__proto__", null, {}])("rejects unknown role %j before context creation", role => {
    const h = fixture();
    expect(() => h.clientFor(role)).toThrow(/role/);
    expect(h.contexts).toEqual([]);
  });

  it.each(["seeker", "referrer"])("refuses external, query, fragment, normalized and unsafe %s capture paths before opening pages", async role => {
    const h = fixture(), client = h.clientFor(role);
    for (const target of ["https://skipwait.me/queue", "https://evil.invalid/queue", "//evil.invalid/queue", "\\queue", "/queue\n",
      "/queue?from=qa", "/queue?", "/queue#fragment", "/queue/", "/x/../queue", "/%71ueue", "/conversation/9001?from=inbox",
      "/conversation/0", "/conversation/-1", "/conversation/1.5", "/conversation/9001/", "/conversation/1e3", "/conversation/9007199254740992",
      "/explore/other", `${company}?open`, `${company}/`, "/landed?thanks", "/admin", "/thanks", "/hire",
      ...(role === "seeker" ? ["/queue"] : [company, "/landed"])]) {
      await expect(client.capture(target, 1280), target).rejects.toThrow();
    }
    expect(h.pages).toEqual([]);
  });

  it.each([0, 500, -1, 390.5, Number.NaN])("refuses unsupported viewport %s", async width => {
    const h = fixture();
    await expect(h.clientFor("seeker").capture(company, width)).rejects.toThrow();
    expect(h.pages).toEqual([]);
  });

  it.each([`${ORIGIN}/sign-in`, "https://evil.invalid/explore/wipro", `${ORIGIN}${company}?open`, `${ORIGIN}${company}#fragment`])("rejects redirect %s and closes the page", async finalUrl => {
    const h = fixture({ finalUrl });
    const result = await h.clientFor("seeker").capture(company, 1280);
    expect(result.navigationError).toBeTruthy();
    expect(result.capture).toBeNull();
    expect(h.events).toContain("close:1");
  });

  it.each(["goto", "ready", "title", "screenshot", "viewport", "dom"] as const)("fails %s instead of accepting HTTP 200, and always closes the page", async fault => {
    const h = fixture({ fault });
    const result = await h.clientFor("seeker").capture(company, 1280);
    expect(result.navigationError).toBeTruthy();
    expect(result.capture).toBeNull();
    expect(h.events).toContain("close:1");
  });

  // D-048-K-kit-request-states verification (25 Dec 2026): the accepted conversation polls live messages every 5 s, so
  // Playwright's network-idle window can elapse without the page ever going quiet. That is a busy page, not a broken
  // navigation: the ready selector, product-error states and response/error listeners still gate the capture.
  it("treats a network-idle timeout as a busy page, not a navigation failure", async () => {
    const h = fixture({ fault: "idle" });
    const result = await h.clientFor("seeker").capture(company, 1280);
    expect(result.navigationError).toBeNull();
    expect(result.capture).toContain(`${company.slice(1).replaceAll("/", "-")}-1280.png`);
    expect(h.events).toContain("idle:1");
    expect(h.events).toContain("close:1");
  });

  it.each(["page", "console", "client"] as const)("retains %s product errors after readiness", async fault => {
    const h = fixture({ fault });
    const result = await h.clientFor("seeker").capture(company, 390);
    expect(result[fault === "page" ? "pageErrors" : fault === "console" ? "consoleErrors" : "clientErrors"]).toHaveLength(1);
    expect(JSON.stringify(result)).not.toContain("private=never");
    expect(h.events).toContain("close:1");
  });
});
