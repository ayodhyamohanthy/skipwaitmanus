import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const robots = readFileSync(new URL("../client/public/robots.txt", import.meta.url), "utf8");
const agents = [...robots.matchAll(/^User-agent:\s*(.+)$/gim)].map(m => m[1]!.trim());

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
    for (const path of ["/api/company-referrals", "/api/credits", "/api/admin/company-demand", "/api/company-demand-admin"]) {
      expect(apiAllows.some(allow => path.startsWith(allow)), path).toBe(false);
    }
  });
});
