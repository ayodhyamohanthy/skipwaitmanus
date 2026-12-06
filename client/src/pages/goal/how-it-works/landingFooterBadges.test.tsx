// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { LandingFooter } from "./LandingProofSections";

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
});
