import { describe, expect, it } from "vitest";
import { classifyDevice, classifySource, isBotUserAgent, normalizeLabel, readCampaign, NO_LABEL } from "./journeyDimensions";

describe("journey dimensions", () => {
  it("classifies a device from the user agent class, never storing the agent", () => {
    expect(classifyDevice("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148")).toBe("mobile");
    expect(classifyDevice("Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Mobile Safari/537.36")).toBe("mobile");
    expect(classifyDevice("Mozilla/5.0 (Linux; Android 13; SM-X700) AppleWebKit/537.36")).toBe("tablet");
    expect(classifyDevice("Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)")).toBe("tablet");
    expect(classifyDevice("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)")).toBe("desktop");
    expect(classifyDevice("")).toBe("unknown");
    expect(classifyDevice(null)).toBe("unknown");
  });

  it("drops an obvious crawler or link-preview fetch", () => {
    expect(isBotUserAgent("Mozilla/5.0 (compatible; Googlebot/2.1)")).toBe(true);
    expect(isBotUserAgent("facebookexternalhit/1.1")).toBe(true);
    expect(isBotUserAgent("Mozilla/5.0 (Macintosh) HeadlessChrome/120")).toBe(true);
    expect(isBotUserAgent("Mozilla/5.0 (iPhone) Mobile/15E148")).toBe(false);
  });

  it("classifies the source by host, with same-host internal and no referrer direct", () => {
    expect(classifySource("", "skipwait.me")).toBe("direct");
    expect(classifySource(null, "skipwait.me")).toBe("direct");
    expect(classifySource("https://skipwait.me/explore", "skipwait.me")).toBe("internal");
    expect(classifySource("https://www.google.com/", "skipwait.me")).toBe("search");
    expect(classifySource("https://duckduckgo.com/?q=referral", "skipwait.me")).toBe("search");
    expect(classifySource("https://www.linkedin.com/feed/", "skipwait.me")).toBe("social");
    expect(classifySource("https://news.ycombinator.com/item?id=1", "skipwait.me")).toBe("social");
    expect(classifySource("https://someblog.example/post", "skipwait.me")).toBe("referral");
    expect(classifySource("not a url", "skipwait.me")).toBe("unknown");
  });

  it("matches bare host entries exactly or as a subdomain, never as a substring (ANALYTICS-journey-source-match)", () => {
    expect(classifySource("https://www.netflix.com/", "skipwait.me")).toBe("referral");
    expect(classifySource("https://next.co/", "skipwait.me")).toBe("referral");
    expect(classifySource("https://skipwait.me/explore", "skipwait.me")).toBe("internal");
    expect(classifySource("https://x.com/foo", "skipwait.me")).toBe("social");
    expect(classifySource("https://t.me/skipwait", "skipwait.me")).toBe("social");
    expect(classifySource("https://web.telegram.org/a/", "skipwait.me")).toBe("social");
    expect(classifySource("https://mastodon.social/@a", "skipwait.me")).toBe("social");
    expect(classifySource("https://news.ycombinator.com/item?id=1", "skipwait.me")).toBe("social");
    expect(classifySource("https://search.brave.com/search?q=x", "skipwait.me")).toBe("search");
    expect(classifySource("https://brave.com.evil.example/", "skipwait.me")).toBe("referral");
    expect(classifySource("https://notlinkedin.com/", "skipwait.me")).toBe("referral");
  });

  it("keeps a campaign label clean and puts anything missing in its own bucket", () => {
    expect(normalizeLabel("  Referral Guide!! ")).toBe("referral-guide");
    expect(normalizeLabel("")).toBe(NO_LABEL);
    expect(normalizeLabel(null)).toBe(NO_LABEL);
    expect(normalizeLabel("x".repeat(80)).length).toBe(40);
  });

  it("reads experiment and channel from the landing URL, none when absent", () => {
    expect(readCampaign("?utm_campaign=referral-guide&utm_source=organic")).toEqual({ experiment: "referral-guide", channel: "organic" });
    expect(readCampaign("utm_campaign=guide&ref=hn")).toEqual({ experiment: "guide", channel: "hn" });
    expect(readCampaign("?utm_campaign=guide&utm_medium=email")).toEqual({ experiment: "guide", channel: "email" });
    expect(readCampaign("")).toEqual({ experiment: NO_LABEL, channel: NO_LABEL });
    expect(readCampaign("?utm_source=hn")).toEqual({ experiment: NO_LABEL, channel: "hn" });
    expect(readCampaign(null)).toEqual({ experiment: NO_LABEL, channel: NO_LABEL });
  });
});
