// D-443: /llms.txt tells AI agents what skipwait.me is. It must stay true and public-only:
// no prices (the owner states live prices, D-434), no private surfaces, no employer named.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const text = readFileSync(path.join(__dirname, "..", "client/public/llms.txt"), "utf8");
const robots = readFileSync(path.join(__dirname, "..", "client/public/robots.txt"), "utf8");
const links = Array.from(text.matchAll(/\]\((https:\/\/skipwait\.me[^)]*)\)/g), match => new URL(match[1]).pathname);

describe("llms.txt (D-443)", () => {
  it("follows the llms.txt shape: one H1 title and a blockquote summary", () => {
    expect(text.startsWith("# skipwait.me\n")).toBe(true);
    expect(text).toMatch(/\n> .+/);
  });

  it("states no price or currency amount and points to the pricing page instead", () => {
    expect(text).not.toMatch(/(₹|Rs\.?\s?\d|\$\s?\d|USD|INR|\d+\s*(free )?referrals? (a|per|every) month)/i);
    expect(links).toContain("/pricing");
  });

  it("links only public pages, never a surface robots.txt keeps private", () => {
    const privatePrefixes = Array.from(robots.matchAll(/^Disallow:\s*(\S+)/gm), match => match[1]);
    expect(links.length).toBeGreaterThan(5);
    for (const link of links) for (const prefix of privatePrefixes) expect(link.startsWith(prefix)).toBe(false);
  });

  it("never claims a guaranteed or bought referral, and says agents act only inside the person's own account", () => {
    expect(text).toContain("No referral or interview is guaranteed.");
    expect(text).toContain("only inside that person's own signed-in account");
    expect(text).not.toMatch(/guaranteed referral|buy a referral|paid referral/i);
  });

  it("robots.txt opens only the public read endpoints to agents and keeps the rest of /api private (D-443)", () => {
    const allows = Array.from(robots.matchAll(/^Allow:\s*(\S+)/gm), match => match[1]);
    expect(allows.filter(path => path.startsWith("/api/")).sort()).toEqual(["/api/companies", "/api/jobs", "/api/search"]);
    expect(robots).toMatch(/^Disallow: \/api\/$/m);
    for (const path of ["/api/admin", "/api/auth", "/api/company-referrals", "/api/credits", "/api/agent", "/api/documents"]) {
      expect(allows.filter(allow => allow.startsWith("/api/")).some(allow => path.startsWith(allow))).toBe(false);
    }
  });
});
