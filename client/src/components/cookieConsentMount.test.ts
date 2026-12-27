// CONSENT-shell-mount (owner, 25 Dec 2026): the cookie notice was mounted per page in five of 264 pages, so the routes
// a visitor lands on showed it and a secondary route did not - /referrer-home, where a visitor lands from a referral
// link, had none at all. The fix is one mount above every route, and the failure mode of the fix is a shell mount
// beside a leftover page mount: two notices on one screen, which is worse than none. That is a source property, so it
// is checked as one rather than clicked through.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = new URL("..", import.meta.url).pathname; // client/src

function sources(dir: string, found: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) { sources(path, found); continue; }
    if (!/\.(tsx|ts)$/.test(entry)) continue;
    if (/\.test\.(tsx|ts)$/.test(entry)) continue;
    found.push(path);
  }
  return found;
}

const mountsIn = (text: string) => (text.match(/<CookieConsent\b/g) ?? []).length;

describe("the cookie notice is mounted once, above every route", () => {
  const files = sources(ROOT).map(path => ({ path: relative(ROOT, path), text: readFileSync(path, "utf8") }));

  it("has exactly one mount site in the whole client, and it is App", () => {
    const mounters = files.filter(file => mountsIn(file.text) > 0).map(file => file.path);
    expect(mounters).toEqual(["App.tsx"]);
  });

  it("mounts it once there, after the router so every route gets it", () => {
    const app = files.find(file => file.path === "App.tsx")!;
    expect(mountsIn(app.text)).toBe(1);
    expect(app.text.indexOf("<CookieConsent/>")).toBeGreaterThan(app.text.indexOf("<Router/>"));
  });

  it("leaves no page mounting it, including the ones that used to", () => {
    for (const page of [
      "pages/Explore.tsx",
      "pages/GoalLanding.tsx",
      "pages/GoalLandingV9.tsx",
      "pages/goal/home/GoalMobileLanding.tsx",
      "pages/goal/how-it-works/GoalHowItWorks.tsx",
    ]) {
      const file = files.find(entry => entry.path === page);
      if (!file) continue;
      expect(mountsIn(file.text), page).toBe(0);
      expect(file.text.includes('from "@/components/CookieConsent"'), page).toBe(false);
    }
  });

  it("still lets the surfaces that read the stored choice do so", () => {
    const readers = files.filter(file => file.text.includes("readCookieConsent")).map(file => file.path);
    expect(readers).toContain("pages/explore/reachTelemetry.ts");
    expect(readers).toContain("pages/goal/settings/privacyPanels.tsx");
  });
});
