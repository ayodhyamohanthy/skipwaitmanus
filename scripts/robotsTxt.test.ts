import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const robots = readFileSync(new URL("../client/public/robots.txt", import.meta.url), "utf8");
const agents = [...robots.matchAll(/^User-agent:\s*(.+)$/gim)].map(m => m[1]!.trim());

// This single-group source uses prefix rules and $ for an exact request target.
function crawlerMayRead(target: string): boolean {
  const matches = Array.from(robots.matchAll(/^(Allow|Disallow):\s*(\S+)/gm)).flatMap(match => {
    const pattern = match[2] ?? "";
    const exact = pattern.endsWith("$");
    const prefix = exact ? pattern.slice(0, -1) : pattern;
    if (exact ? target !== prefix : !target.startsWith(prefix)) return [];
    return [{ allow: match[1] === "Allow", specificity: prefix.length }];
  });
  const longest = Math.max(0, ...matches.map(rule => rule.specificity));
  return matches.length === 0 || matches.some(rule => rule.allow && rule.specificity === longest);
}

describe("robots.txt welcomes search and AI crawlers", () => {
  it("names the major search and AI crawlers", () => {
    for (const bot of ["Googlebot", "Google-Extended", "Bingbot", "Baiduspider", "YandexBot", "GPTBot", "ClaudeBot", "PerplexityBot"]) {
      expect(agents, bot).toContain(bot);
    }
  });

  it("keeps a single group, so every named bot gets the same private-path rules", () => {
    const groupStarts = robots.split("\n").filter((l, i, a) => /^User-agent:/i.test(l) && !/^User-agent:/i.test(a[i - 1] ?? "") && !/^#/.test(a[i - 1] ?? "x")).length;
    expect(groupStarts).toBeLessThanOrEqual(2);
    expect(agents).toContain("*");
  });

  it("does not block the public site and keeps private paths closed", () => {
    expect(robots).toMatch(/^Allow: \/$/m);
    expect(robots).not.toMatch(/^Disallow: \/\s*$/m);
    for (const path of ["/admin/", "/api/", "/conversation/", "/inbox", "/settings"]) {
      expect(robots).toContain(`Disallow: ${path}`);
    }
  });

  it("lists the sitemap", () => {
    expect(robots).toContain("Sitemap: https://skipwait.me/sitemap.xml");
  });

  // AGENT-READ-company-bonus (D-443, D-374): the two public company-bonus reads are open to agents.
  it("opens the public company-bonus reads while keeping the rest of /api closed", () => {
    const allows = Array.from(robots.matchAll(/^Allow:\s*(\S+)/gm), match => match[1]);
    expect(allows).toContain("/api/company-bonuses");
    expect(robots).toMatch(/^Disallow: \/api\/$/m);
    const apiAllows = allows.filter(allow => allow.startsWith("/api/"));
    for (const path of ["/api/company-referrals", "/api/credits", "/api/admin/company-bonuses"]) {
      expect(apiAllows.some(allow => path.startsWith(allow)), path).toBe(false);
    }
  });

  // AGENT-READ-demand-list (D-443, D-086): the two public demand reads are open to agents.
  it("opens the public company-demand reads while keeping the rest of /api closed", () => {
    const allows = Array.from(robots.matchAll(/^Allow:\s*(\S+)/gm), match => match[1]);
    expect(allows).toContain("/api/company-demand");
    expect(robots).toMatch(/^Disallow: \/api\/$/m);
    const apiAllows = allows.filter(allow => allow.startsWith("/api/"));
    for (const path of ["/api/company-referrals", "/api/credits", "/api/admin/company-demand"]) {
      expect(apiAllows.some(allow => path.startsWith(allow)), path).toBe(false);
    }
  });

  // AGENT-READ-robots-public-reads (D-443): the public reads llms.txt documents are open to agents.
  it("opens the documented public reads while keeping nested and private /api paths closed", () => {
    const allows = Array.from(robots.matchAll(/^Allow:\s*(\S+)/gm), match => match[1]);
    for (const path of [
      "/api/opportunities",
      "/api/drives",
      "/api/public-proof",
      "/api/landing/wordmarks",
      "/api/safety-report-reasons",
      "/api/locations/default",
      "/api/locations/near",
      "/api/mcp/public",
    ]) {
      expect(allows, path).toContain(`${path}$`);
      expect(crawlerMayRead(path), path).toBe(true);
    }
    for (const path of [
      "/api/opportunities/mine",
      "/api/drives/co-host",
      "/api/drives/acme/close",
      "/api/safety-reports",
      "/api/mcp",
      "/api/mcp/tools",
      "/api/agent/v1",
      "/api/admin/company-bonuses",
    ]) {
      expect(crawlerMayRead(path), path).toBe(false);
    }
  });

  // AGENT-READ-public-reads-remaining (D-443, D-432, D-465): the three public reads are open to agents while
  // nested and private /api paths stay closed.
  it("opens the careers-site, referral-impact and job-description reads while keeping other /api paths closed", () => {
    const allows = Array.from(robots.matchAll(/^Allow:\s*(\S+)/gm), match => match[1]);
    for (const path of ["/api/careers-site$", "/api/careers-site?", "/api/referral-impact$"]) expect(allows, path).toContain(path);
    for (const path of ["/api/careers-site", "/api/careers-site?name=Figma&domain=figma.com", "/api/referral-impact", "/api/jobs/950215/description"]) {
      expect(crawlerMayRead(path), path).toBe(true);
    }
    for (const path of ["/api/careers-site-private", "/api/careers-site/extra", "/api/referral-impact/private"]) {
      expect(crawlerMayRead(path), path).toBe(false);
    }
  });

  // AGENT-READ-company-seo-public-reads (D-443, D-430, D-537): the three public company SEO reads are open to agents
  // at their exact paths while every other path under /api/company-seo/ stays closed.
  it("opens the company SEO directory, worldwide and publications reads while keeping other company-seo paths closed", () => {
    const allows = Array.from(robots.matchAll(/^Allow:\s*(\S+)/gm), match => match[1]);
    for (const path of ["/api/company-seo/directory/", "/api/company-seo/worldwide/", "/api/company-seo/publications$", "/api/company-seo/publications?"]) {
      expect(allows, path).toContain(path);
    }
    for (const path of ["/api/company-seo/directory/stripe", "/api/company-seo/worldwide/stripe.com", "/api/company-seo/publications", "/api/company-seo/publications?cursor=addepar.com"]) {
      expect(crawlerMayRead(path), path).toBe(true);
    }
    for (const path of ["/api/company-seo/other", "/api/company-seo/directory", "/api/company-seo/worldwide"]) {
      expect(crawlerMayRead(path), path).toBe(false);
    }
  });

  // AGENT-READ-card (D-443, D-153, D-557): the opt-in public giving card's three public reads are open to agents
  // while the private /me and /request reads and every other /api path stay closed.
  it("opens the public giving-card reads while keeping /me, /request and other /api paths closed", () => {
    for (const path of ["/api/giving-card/link/abc", "/api/giving-card/vanity/acme/alias", "/api/giving-card/profile/asha-r"]) {
      expect(crawlerMayRead(path), path).toBe(true);
    }
    for (const path of ["/api/giving-card/me", "/api/giving-card/request/1", "/api/giving-card/link", "/api/giving-card/vanity", "/api/giving-card/profile", "/api/agent/v1/giving-card"]) {
      expect(crawlerMayRead(path), path).toBe(false);
    }
  });

  // AGENT-ACT-banded-offer (D-443, D-4012): the public banded-offer read the /plans page and the claim-offer
  // pill use is open to readers at its exact path while every other /api/chargebee/ path stays closed.
  it("opens the public banded-offer read at its exact path while keeping checkout and other api paths closed", () => {
    const allows = Array.from(robots.matchAll(/^Allow:\s*(\S+)/gm), match => match[1]);
    expect(allows).toContain("/api/chargebee/banded/offer$");
    expect(robots).toMatch(/^Allow: \/api\/chargebee\/banded\/offer\$$/m);
    for (const path of ["/api/chargebee/banded/offer"]) {
      expect(crawlerMayRead(path), path).toBe(true);
    }
    for (const path of ["/api/chargebee/banded/offer/extra", "/api/chargebee/banded/plan-checkout", "/api/chargebee/banded/referral-checkout", "/api/agent/v1/offer", "/api/chargebee/other"]) {
      expect(crawlerMayRead(path), path).toBe(false);
    }
  });
});
