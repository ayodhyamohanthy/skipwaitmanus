// @vitest-environment jsdom
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { cleanup, render } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { LandingFooter } from "./LandingProofSections";
import { landingSnapshot } from "../../../../../scripts/prerender-public-pages";

afterEach(cleanup);

const STARTUPBASE = "https://startupbase.io/products/skipwait-me?utm_source=startupbase&utm_medium=badge&utm_campaign=launch-badge-light";
const STARTUPFAME = "https://startupfa.me/s/skipwaitme?utm_source=skipwait.me";
// B8 (D-490, D-088): the badges are self-hosted under client/public with their source and date, so no third-party image can break.
const SB_SRC = "/brand/featured/startupbase-launched.svg";
const SF_SRC = "/brand/featured/startupfame-featured.svg";

describe("landing footer badges", () => {
  it("renders both partner badges with their links, alt text and rel", () => {
    const { container } = render(<LandingFooter />);
    const sb = container.querySelector(`a[href="${STARTUPBASE}"]`);
    expect(sb?.getAttribute("target")).toBe("_blank");
    expect(sb?.getAttribute("rel")).toBe("noopener noreferrer");
    const sbImg = sb?.querySelector("img");
    expect(sbImg?.getAttribute("src")).toBe(SB_SRC);
    expect(sbImg?.getAttribute("alt")).toBe("Launched on StartupBase");
    expect(sbImg?.getAttribute("height")).toBe("55");

    const sf = container.querySelector(`a[href="${STARTUPFAME}"]`);
    expect(sf?.getAttribute("target")).toBe("_blank");
    expect(sf?.getAttribute("rel")).toBe("noreferrer noopener");
    const sfImg = sf?.querySelector("img");
    expect(sfImg?.getAttribute("src")).toBe(SF_SRC);
    expect(sfImg?.getAttribute("alt")).toBe("SkipWait.me - Featured on Startup Fame");
    expect([sfImg?.getAttribute("width"), sfImg?.getAttribute("height")]).toEqual(["171", "54"]);
  });

  it.each([SB_SRC, SF_SRC])("loads %s from our own public folder, never a partner host", src => {
    const file = path.join("client/public", src);
    expect(existsSync(file)).toBe(true);
    const svg = readFileSync(file, "utf8");
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg).not.toMatch(/<script|onload=|javascript:/i);
    // No external fetch from the asset itself: only the XML namespace URL may appear.
    expect(svg.replace(/xmlns="http:\/\/www\.w3\.org\/2000\/svg"/g, "")).not.toMatch(/https?:\/\//);
  });

  it("keeps the provenance of every self-hosted badge in client/public/brand/featured/README.md", () => {
    const readme = readFileSync("client/public/brand/featured/README.md", "utf8");
    for (const text of ["startupbase-launched.svg", "startupfame-featured.svg", "https://statics.startupbase.io/site/badges/launched-on-sb.svg", "https://startupfa.me/badge?t=classic&theme=default", "2026-12-16"]) {
      expect(readme).toContain(text);
    }
  });

  it("puts the badge links and local images in the server-rendered HTML so crawlers see them", () => {
    const html = renderToStaticMarkup(<LandingFooter />);
    expect(html).toContain("startupbase.io/products/skipwait-me");
    expect(html).toContain("startupfa.me/s/skipwaitme");
    expect(html).toContain(SB_SRC);
    expect(html).toContain(SF_SRC);
    expect(html).not.toContain("statics.startupbase.io");
    expect(html).not.toContain("startupfa.me/badge");
  });

  it("the prerendered landing footer also uses the self-hosted images", () => {
    const snapshot = landingSnapshot([]);
    expect(snapshot).toContain(SB_SRC);
    expect(snapshot).toContain(SF_SRC);
    expect(snapshot).not.toContain("statics.startupbase.io");
    expect(snapshot).not.toContain("startupfa.me/badge");
  });
});
