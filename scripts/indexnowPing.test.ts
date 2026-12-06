import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs script
import { buildPayload, HOST, KEY, sitemapUrls } from "./indexnowPing.mjs";

describe("IndexNow ping", () => {
  it("serves the key file it announces", () => {
    expect(readFileSync(new URL(`../client/public/${KEY}.txt`, import.meta.url), "utf8").trim()).toBe(KEY);
  });

  it("keeps only skipwait.me urls from the sitemap and builds the payload", () => {
    const xml = "<urlset><url><loc>https://skipwait.me/</loc></url><url><loc>https://skipwait.me/about</loc></url><url><loc>https://other.example/x</loc></url><url><loc>https://skipwait.me/about</loc></url></urlset>";
    const payload = buildPayload(sitemapUrls(xml));
    expect(payload).toEqual({ host: HOST, key: KEY, keyLocation: `https://${HOST}/${KEY}.txt`, urlList: ["https://skipwait.me/", "https://skipwait.me/about"] });
  });
});
