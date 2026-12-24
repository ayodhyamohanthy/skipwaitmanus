// S-10 (seeker passwords packet): the optional Umami loader in client/index.html must never run on
// /reset-password, where the address bar briefly holds a single-use WorkOS reset token, and never sends query
// strings anywhere. Runs the real inline loader with build-time values filled in, as Vite would.
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { stripUnsetAnalyticsPlaceholders } from "../../../vite.config";

const html = readFileSync("client/index.html", "utf8");
const loader = Array.from(html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi), match => match[1]).find(source => source.includes("%VITE_ANALYTICS_ENDPOINT%"));

function runSource(source: string, pathname: string): Array<Record<string, string>> {
  const appended: Array<Record<string, string>> = [];
  const document = {
    createElement: () => {
      const attributes: Record<string, string> = {};
      return { set src(value: string) { attributes.src = value; }, set defer(value: boolean) { attributes.defer = String(value); }, setAttribute: (name: string, value: string) => { attributes[name] = value; }, attributes };
    },
    head: { appendChild: (node: { attributes: Record<string, string> }) => { appended.push(node.attributes); } },
  };
  runInNewContext(source, { document, location: { pathname } });
  return appended;
}

function run(pathname: string, built = true): Array<Record<string, string>> {
  if (!loader) throw new Error("analytics loader not found in client/index.html");
  const source = built ? loader.replace("%VITE_ANALYTICS_ENDPOINT%", "https://stats.example").replace("%VITE_ANALYTICS_WEBSITE_ID%", "site-1") : loader;
  return runSource(source, pathname);
}

/** The inline Umami loader in a built HTML document (its values may already be empty strings). */
function loaderOf(sourceHtml: string): string {
  const found = Array.from(sourceHtml.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi), match => match[1]).find(source => source.includes("data-exclude-search"));
  if (!found) throw new Error("analytics loader not found in the built HTML");
  return found;
}

describe("the optional analytics loader", () => {
  it("never loads on /reset-password", () => {
    expect(run("/reset-password")).toEqual([]);
    expect(run("/reset-password/")).toEqual([]);
  });

  it("elsewhere loads only with build-time values, and never reports query strings", () => {
    expect(run("/explore", false)).toEqual([]);
    const [script] = run("/explore");
    expect(script).toEqual(expect.objectContaining({ src: "https://stats.example/umami", "data-website-id": "site-1", "data-exclude-search": "true" }));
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
    expect(runSource(loaderOf(built), "/explore")).toEqual([]);
  });

  it("keeps real build-time values and the loader working when both env values are set", () => {
    const withEnv = html
      .replaceAll("%VITE_ANALYTICS_ENDPOINT%", "https://stats.example")
      .replaceAll("%VITE_ANALYTICS_WEBSITE_ID%", "site-1");
    const built = stripUnsetAnalyticsPlaceholders(withEnv);
    expect(built).toContain("https://stats.example");
    expect(built).toContain("site-1");
    const source = loaderOf(built);
    expect(runSource(source, "/explore")).toEqual([
      expect.objectContaining({ src: "https://stats.example/umami", "data-website-id": "site-1", "data-exclude-search": "true" }),
    ]);
    expect(runSource(source, "/reset-password")).toEqual([]);
  });
});
