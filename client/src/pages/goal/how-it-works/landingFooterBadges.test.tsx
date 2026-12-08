// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { LandingFooter } from "./LandingProofSections";
import { landingSnapshot } from "../../../../../scripts/prerender-public-pages";

afterEach(cleanup);

const STARTUPBASE = "https://startupbase.io/products/skipwait-me?utm_source=startupbase&utm_medium=badge&utm_campaign=launch-badge-light";
const STARTUPFAME = "https://startupfa.me/s/skipwaitme?utm_source=skipwait.me";

describe("landing footer badges", () => {
  it("renders both partner badges with the verbatim links, images, alt text and rel", () => {
    const { container } = render(<LandingFooter />);
    const sb = container.querySelector(`a[href="${STARTUPBASE}"]`);
    expect(sb?.getAttribute("target")).toBe("_blank");
    expect(sb?.getAttribute("rel")).toBe("noopener noreferrer");
    const sbImg = sb?.querySelector("img");
    expect(sbImg?.getAttribute("src")).toBe("https://statics.startupbase.io/site/badges/launched-on-sb.svg");
    expect(sbImg?.getAttribute("alt")).toBe("Launched on StartupBase");
    expect(sbImg?.getAttribute("height")).toBe("55");

    const sf = container.querySelector(`a[href="${STARTUPFAME}"]`);
    expect(sf?.getAttribute("target")).toBe("_blank");
    expect(sf?.getAttribute("rel")).toBe("noreferrer noopener");
    const sfImg = sf?.querySelector("img");
    expect(sfImg?.getAttribute("src")).toBe("https://startupfa.me/badge?t=classic&theme=default");
    expect(sfImg?.getAttribute("alt")).toBe("SkipWait.me - Featured on Startup Fame");
    expect([sfImg?.getAttribute("width"), sfImg?.getAttribute("height")]).toEqual(["171", "54"]);
  });

  it("puts the badge links in the server-rendered HTML so crawlers see them", () => {
    const html = renderToStaticMarkup(<LandingFooter />);
    expect(html).toContain("startupbase.io/products/skipwait-me");
    expect(html).toContain("startupfa.me/s/skipwaitme");
  });

  it("fixes the Startup Fame image dimensions identically in React and initial snapshot HTML", () => {
    const { container } = render(<LandingFooter />);
    const snapshot = new DOMParser().parseFromString(landingSnapshot([]), "text/html");
    const renderedImage = container.querySelector(`a[href="${STARTUPFAME}"] img`);
    const snapshotImage = snapshot.querySelector(`a[href="${STARTUPFAME}"] img`);
    for (const [source, image] of [["React", renderedImage], ["snapshot", snapshotImage]] as const) {
      expect(image, source).not.toBeNull();
      expect(image?.classList.contains("h-[54px]"), source).toBe(true);
      expect(image?.classList.contains("w-[171px]"), source).toBe(true);
      expect(image?.getAttribute("class"), source).toBe("h-[54px] w-[171px]");
      expect([image?.getAttribute("width"), image?.getAttribute("height")], source).toEqual(["171", "54"]);
      expect(image?.getAttribute("src"), source).toBe("https://startupfa.me/badge?t=classic&theme=default");
      expect(image?.getAttribute("alt"), source).toBe("SkipWait.me - Featured on Startup Fame");
    }
    expect(renderedImage?.getAttribute("class")).toBe(snapshotImage?.getAttribute("class"));
    expect(renderedImage?.getAttribute("loading")).toBe("lazy");
    expect(renderedImage?.getAttribute("decoding")).toBe("async");
  });
});
