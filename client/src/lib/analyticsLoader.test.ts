// S-10 (seeker passwords packet): the optional Umami loader in client/index.html must never run on
// /reset-password, where the address bar briefly holds a single-use WorkOS reset token, and never sends query
// strings anywhere. D-4702 / ANALYTICS-umami-consent: it also runs only after the visitor chooses "Accept all"
// (localStorage["skipwait:cookie-consent"]), never before a choice and never after "Essential only"; a choice made
// after the page loaded is signalled with the "skipwait:cookie-consent-change" window event.
// Runs the real inline loader with build-time values filled in, as Vite would.
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { stripUnsetAnalyticsPlaceholders } from "../../../vite.config";

const STORAGE_KEY = "skipwait:cookie-consent";
const CHANGE_EVENT = "skipwait:cookie-consent-change";

const html = readFileSync("client/index.html", "utf8");
const loader = Array.from(html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi), match => match[1]).find(source => source.includes("%VITE_ANALYTICS_ENDPOINT%"));

interface FakeHead {
  appendChild: (node: FakeScript) => void;
  removeChild: (node: FakeScript) => void;
}

interface FakeScript {
  attributes: Record<string, string>;
  parentNode: FakeHead | null;
  setAttribute: (name: string, value: string) => void;
}

/** Runs the real inline loader with a fake DOM, storage and window, and returns what it loaded. */
function bootLoader(source: string, pathname: string, initialChoice: string | null = "all") {
  const stored = { value: initialChoice };
  const appended: FakeScript[] = [];
  const listeners: Array<() => void> = [];
  const head: FakeHead = {
    appendChild(node) {
      node.parentNode = head;
      appended.push(node);
    },
    removeChild(node) {
      const index = appended.indexOf(node);
      if (index >= 0) appended.splice(index, 1);
      node.parentNode = null;
    },
  };
  const makeScript = (): FakeScript => {
    const attributes: Record<string, string> = {};
    const node: FakeScript = {
      attributes,
      parentNode: null,
      setAttribute: (name: string, value: string) => { attributes[name] = value; },
    };
    Object.defineProperty(node, "src", { set(value: string) { attributes.src = value; } });
    Object.defineProperty(node, "defer", { set(value: boolean) { attributes.defer = String(value); } });
    return node;
  };
  const document = { createElement: makeScript, head };
  const localStorage = { getItem: (key: string) => (key === STORAGE_KEY ? stored.value : null) };
  const window = {
    localStorage,
    addEventListener: (name: string, listener: () => void) => { if (name === CHANGE_EVENT) listeners.push(listener); },
  };
  runInNewContext(source, { document, location: { pathname }, localStorage, window });
  return {
    scripts: (): Array<Record<string, string>> => appended.map(node => node.attributes),
    changeChoice: (next: string | null) => {
      stored.value = next;
      for (const listener of listeners) listener();
    },
  };
}

function runSource(source: string, pathname: string, choice: string | null = "all"): Array<Record<string, string>> {
  return bootLoader(source, pathname, choice).scripts();
}

function builtSource(): string {
  if (!loader) throw new Error("analytics loader not found in client/index.html");
  return loader.replace("%VITE_ANALYTICS_ENDPOINT%", "https://stats.example").replace("%VITE_ANALYTICS_WEBSITE_ID%", "site-1");
}

function run(pathname: string, built = true, choice: string | null = "all"): Array<Record<string, string>> {
  if (!loader) throw new Error("analytics loader not found in client/index.html");
  const source = built ? builtSource() : loader;
  return runSource(source, pathname, choice);
}

/** The inline Umami loader in a built HTML document (its values may already be empty strings). */
function loaderOf(sourceHtml: string): string {
  const found = Array.from(sourceHtml.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi), match => match[1]).find(source => source.includes("data-exclude-search"));
  if (!found) throw new Error("analytics loader not found in the built HTML");
  return found;
}

describe("the optional analytics loader", () => {
  it("never loads on /reset-password, even after Accept all", () => {
    expect(run("/reset-password")).toEqual([]);
    expect(run("/reset-password/")).toEqual([]);
    expect(run("/reset-password", true, "all")).toEqual([]);
  });

  it("elsewhere loads only with build-time values and Accept all, and never reports query strings", () => {
    expect(run("/explore", false)).toEqual([]);
    const [script] = run("/explore");
    expect(script).toEqual(expect.objectContaining({ src: "https://stats.example/umami", "data-website-id": "site-1", "data-exclude-search": "true" }));
  });
});

// D-4702 / ANALYTICS-umami-consent: the loader reads the same stored choice the banner writes
// (localStorage["skipwait:cookie-consent"]); before a choice or after "Essential only" nothing loads.
describe("the optional analytics loader consent gate (D-4702)", () => {
  it("loads no script before the visitor makes a choice", () => {
    expect(run("/explore", true, null)).toEqual([]);
  });

  it("loads no script after Essential only", () => {
    expect(run("/explore", true, "essential")).toEqual([]);
  });

  it("loads the script with data-exclude-search after Accept all", () => {
    expect(run("/explore", true, "all")).toEqual([
      expect.objectContaining({ src: "https://stats.example/umami", "data-website-id": "site-1", "data-exclude-search": "true" }),
    ]);
  });

  it("loads no script when the build has no values, even after Accept all", () => {
    expect(run("/explore", false, "all")).toEqual([]);
  });

  it("starts the script when the visitor accepts all after the page loaded", () => {
    const page = bootLoader(builtSource(), "/explore", null);
    expect(page.scripts()).toEqual([]);
    page.changeChoice("all");
    expect(page.scripts()).toEqual([
      expect.objectContaining({ src: "https://stats.example/umami", "data-website-id": "site-1", "data-exclude-search": "true" }),
    ]);
  });

  it("stops the script on a withdrawal to Essential only and loads nothing further", () => {
    const page = bootLoader(builtSource(), "/explore", "all");
    expect(page.scripts()).toHaveLength(1);
    page.changeChoice("essential");
    expect(page.scripts()).toEqual([]);
    page.changeChoice("all");
    expect(page.scripts()).toHaveLength(1);
  });
});

describe("the consent-change signal from the app (D-4702)", () => {
  it("CookieConsent saves through the wrapper that dispatches the event the inline loader listens for", () => {
    const component = readFileSync("client/src/components/CookieConsent.tsx", "utf8");
    expect(component).toMatch(/dispatchEvent\(new Event\("skipwait:cookie-consent-change"\)\)/);
    expect(loader).toContain(`"${CHANGE_EVENT}"`);
  });

  it("CookieConsent offers the analytics choice when only Umami is configured", () => {
    const component = readFileSync("client/src/components/CookieConsent.tsx", "utf8");
    expect(component).toMatch(/essentialOnly = !isClarityConfigured\(\) && !isMixpanelConfigured\(\) && !isUmamiConfigured\(\)/);
  });
});

describe("the build transform for unset analytics placeholders (issue #102)", () => {
  it("leaves no %VITE_ placeholder in the built HTML when the env is unset, and the loader returns early", () => {
    // Vite's env hook leaves an undefined %VITE_*% placeholder in the HTML; the build transforms
    // (git commit meta and the analytics placeholders) clear every one of them.
    const built = stripUnsetAnalyticsPlaceholders(html.replaceAll("%VITE_GIT_COMMIT_SHA%", "abc1234"));
    expect(built).not.toMatch(/%VITE_[A-Z0-9_]+%/);
    expect(built).not.toContain("%VITE_ANALYTICS_ENDPOINT%");
    expect(built).not.toContain("%VITE_ANALYTICS_WEBSITE_ID%");
    expect(runSource(loaderOf(built), "/explore", "all")).toEqual([]);
  });

  it("keeps real build-time values and the loader working when both env values are set", () => {
    const withEnv = html
      .replaceAll("%VITE_ANALYTICS_ENDPOINT%", "https://stats.example")
      .replaceAll("%VITE_ANALYTICS_WEBSITE_ID%", "site-1");
    const built = stripUnsetAnalyticsPlaceholders(withEnv);
    expect(built).toContain("https://stats.example");
    expect(built).toContain("site-1");
    const source = loaderOf(built);
    expect(runSource(source, "/explore", "all")).toEqual([
      expect.objectContaining({ src: "https://stats.example/umami", "data-website-id": "site-1", "data-exclude-search": "true" }),
    ]);
    expect(runSource(source, "/reset-password", "all")).toEqual([]);
  });
});
