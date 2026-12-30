// @vitest-environment jsdom
// Released policy routes preserve every supplied legal prop on the goal frame.
// The expected body comes from the page props, not another render of the goal
// component. Legal page files and the guide catalog remain the copy authority.
import React from "react";
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Router } from "wouter";
import { GUIDES, guideInlineLinks, guideInlinePlainText, relatedGuides } from "@/content/guides";
import { HI_GUIDES } from "@/content/guidesHi";
import { ES_GUIDES } from "@/content/guidesEs";
import { PT_BR_GUIDES } from "@/content/guidesPtBr";
import { publicRoute } from "@shared/publicRoutes";
import { PolicyPageShell, SUPPORT_EMAIL } from "@/components/PolicyPageShell";
import Terms from "@/pages/Terms";
import TrustPrivacy from "@/pages/TrustPrivacy";
import RefundPolicy from "@/pages/RefundPolicy";
import CancellationPolicy from "@/pages/CancellationPolicy";
import ShippingPolicy from "@/pages/ShippingPolicy";
import About from "@/pages/About";
import Contact from "@/pages/Contact";
import Guidelines from "@/pages/Guidelines";
import Support from "@/pages/Support";
import GuidePage from "@/pages/GuidePage";
import GoalPricing from "@/pages/goal/pricing/GoalPricing";

type PolicyProps = Parameters<typeof PolicyPageShell>[0];
const supplied = vi.hoisted((): { props: PolicyProps | null } => ({ props: null }));
vi.mock("@/components/PolicyPageShell", async importOriginal => {
  const actual = await importOriginal<typeof import("@/components/PolicyPageShell")>();
  return { ...actual, PolicyPageShell: (props: PolicyProps) => {
    supplied.props = props;
    return <actual.PolicyPageShell {...props} />;
  } };
});

const POLICY_PAGES: ReadonlyArray<{ route: string; Page: () => React.ReactElement | null; goalLine: string }> = [
  { route: "/terms", Page: Terms, goalLine: "Know your rights." },
  { route: "/privacy", Page: TrustPrivacy, goalLine: "Know your rights." },
  { route: "/refunds", Page: RefundPolicy, goalLine: "Know your rights." },
  { route: "/cancellations", Page: CancellationPolicy, goalLine: "Know your rights." },
  { route: "/shipping", Page: ShippingPolicy, goalLine: "Know your rights." },
  { route: "/guidelines", Page: Guidelines, goalLine: "Know your rights." },
  { route: "/about", Page: About, goalLine: "Know who runs skipwait.me." },
  { route: "/contact", Page: Contact, goalLine: "Talk to a human." },
];

function renderAt(route: string, Page: () => React.ReactElement | null) {
  // jsdom has a window, so wouter reads the browser location, not ssrPath.
  window.history.replaceState({}, "", route);
  return render(<Router ssrPath={route}><Page /></Router>);
}

const norm = (text: string | null | undefined) => (text ?? "").replace(/\s+/g, " ").trim();
const legalBody = (container: HTMLElement) => norm(container.querySelector("article")?.textContent);
const shortVersion = (container: HTMLElement) => Array.from(container.querySelectorAll("#policy-summary ~ ul li")).map(li => norm(li.textContent).replace(/^•\s*/, ""));
const guideBody = (container: HTMLElement) => Array.from(container.querySelectorAll('main section:not([aria-labelledby="goal-next-step-heading"])')).map(section => norm(section.textContent)).join(" | ");

function renderLegalReference(props: PolicyProps) {
  return render(<article>
    {props.intro ? <p>{props.intro}</p> : null}
    {props.children}
    {props.footnote ? <p>{props.footnote}</p> : null}
    {props.sections ? <p>Questions? Write to <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.</p> : null}
  </article>);
}

let fetchSpy: ReturnType<typeof vi.fn>;
beforeEach(() => {
  supplied.props = null;
  fetchSpy = vi.fn();
  vi.stubGlobal("fetch", fetchSpy);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("policy pages on the goal frame (D-048-p3-policy)", () => {
  for (const { route, Page, goalLine } of POLICY_PAGES) {
    it(`${route}: every legal prop is preserved in the default fetch-free goal frame`, () => {
      const page = renderAt(route, Page);
      const frame = page.container.querySelector("[data-testid=goal-policy]");
      expect(frame).not.toBeNull();
      const body = legalBody(page.container);
      const summary = shortVersion(page.container);
      expect(body.length).toBeGreaterThan(100);
      expect(page.container.querySelectorAll("h1")).toHaveLength(1);
      expect(norm(page.container.querySelector("h1")?.textContent)).toBe(goalLine);
      // Every policy route is in the public registry, so each carries its Home > Page breadcrumb;
      // QUALITY-public-agent-read added /guidelines to PUBLIC_ROUTES.
      expect(page.container.querySelector('nav[aria-label="Breadcrumb"]') !== null, `${route} breadcrumb`).toBe(true);
      const props = supplied.props;
      expect(props).not.toBeNull();
      if (!props) throw new Error("The page must supply its legal content to the shell");
      expect(summary).toEqual((props.summary ?? []).map(item => norm(item)));
      cleanup();
      const reference = renderLegalReference(props);
      expect(body).toBe(legalBody(reference.container));
      expect(fetchSpy).not.toHaveBeenCalled();
    });
  }

  it("keeps non-policy /pricing and /support callers on their existing frame", () => {
    const pricing = render(<Router ssrPath="/pricing"><PolicyPageShell screen="pricing" eyebrow="Pricing" title="Pricing." updated="Oct 1, 2026"><p>Plans.</p></PolicyPageShell></Router>);
    expect(pricing.container.querySelector("[data-testid=goal-policy]")).toBeNull();
    cleanup();
    const support = renderAt("/support", Support);
    expect(support.container.querySelector("[data-testid=goal-policy]")).toBeNull();
  });

  it("sends each policy page's header Sign in back to that page", () => {
    for (const { route, Page } of POLICY_PAGES) {
      const page = renderAt(route, Page);
      const header = page.getByRole("navigation", { name: "Site" });
      const signIn = header.querySelector('a[href^="/sign-in"]');
      expect(signIn?.getAttribute("href"), `${route}: header Sign in`).toBe(`/sign-in?${new URLSearchParams({ returnTo: route })}`);
      cleanup();
    }
  });

  it("leaves /pricing's header Sign in bare, as the documented exclusion", () => {
    const page = renderAt("/pricing", GoalPricing);
    const header = page.getByRole("navigation", { name: "Site" });
    const signIn = header.querySelector('a[href^="/sign-in"]');
    expect(signIn?.getAttribute("href")).toBe("/sign-in");
    cleanup();
  });
});

describe("guide prose links (GUIDES-inline-page-links)", () => {
  const ALL = [...GUIDES, ...HI_GUIDES, ...ES_GUIDES, ...PT_BR_GUIDES];
  const proseOf = (guide: (typeof ALL)[number]) => [
    guide.summary, guide.intro, guide.callout?.body ?? "",
    ...guide.sections.flatMap(section => [section.heading, ...section.paragraphs, ...(section.points ?? [])]),
    ...guide.faq.flatMap(entry => [entry.question, entry.answer]),
  ];
  it("leaves no bare /path in any guide prose and links only to registered public pages", () => {
    for (const guide of ALL) {
      for (const text of proseOf(guide)) {
        const withoutLinks = text.replace(/\[[^\]\n]+\]\(\/[a-z0-9-]+(?:\/[a-z0-9-]+)*\)/g, "");
        expect(withoutLinks, `${guide.route}: bare path in "${text}"`).not.toMatch(/(^|[\s(])\/[a-z0-9-]+/);
        for (const link of guideInlineLinks(text)) {
          expect(link.text.trim(), guide.route).not.toBe("");
          expect(link.text, guide.route).not.toMatch(/^\//);
          expect(publicRoute(link.href), `${guide.route} links to unregistered ${link.href}`).toBeDefined();
        }
      }
    }
  });

  it("renders a named link in the guide page instead of a bare path", () => {
    const page = renderAt("/how-to-ask-for-a-referral", GuidePage);
    const link = Array.from(page.container.querySelectorAll("a")).find(anchor => anchor.getAttribute("href") === "/referral-request-message-template");
    expect(link?.textContent).toBe("Referral request message template");
    expect(page.container.textContent).not.toContain("/referral-request-message-template");
  });
});

describe("guides on the goal frame (D-048-p3-policy)", () => {
  for (const guide of GUIDES) {
    it(`${guide.route}: every catalog section and answer stays in the default fetch-free goal frame`, () => {
      const page = renderAt(guide.route, GuidePage);
      expect(page.container.querySelector("[data-testid=goal-policy]")).not.toBeNull();
      const body = guideBody(page.container);
      const sections = guide.sections.map(section => norm(section.heading + section.paragraphs.map(guideInlinePlainText).join("") + (section.points ?? []).map(guideInlinePlainText).join("")));
      const questions = norm("Questions people ask" + guide.faq.map(entry => entry.question + guideInlinePlainText(entry.answer)).join(""));
      expect(body.length).toBeGreaterThan(200);
      expect(body).toBe([...sections, questions].join(" | "));
      expect(page.container.querySelectorAll("h1")).toHaveLength(1);
      for (const entry of guide.faq) expect(page.container.textContent).toContain(entry.question);
      expect(page.container.querySelector('nav[aria-label="Breadcrumb"]')).not.toBeNull();
      expect(Array.from(page.container.querySelectorAll('nav[aria-label="Other guides"] a')).map(link => link.getAttribute("href"))).toEqual(relatedGuides(guide).map(sibling => sibling.route));
      expect(fetchSpy).not.toHaveBeenCalled();
    });
  }
});

describe("COPY-ask-words-live-pages: the public guide lines use referral-request wording (D-180, D-5830)", () => {
  it("names the first referral request and keeps the LinkedIn example short", () => {
    const platforms = GUIDES.find(guide => guide.route === "/job-referral-platforms");
    const messageTemplate = GUIDES.find(guide => guide.route === "/referral-request-message-template");
    const platformPoints = platforms?.sections.flatMap(section => section.points ?? []).join(" ") ?? "";
    const templateParagraphs = messageTemplate?.sections.flatMap(section => section.paragraphs).join(" ") ?? "";
    expect(platformPoints).toContain("Is the first referral request private?");
    expect(platformPoints).not.toContain("Is the first ask private?");
    expect(templateParagraphs).toContain("so keep it short: Hi [first name]");
    expect(templateParagraphs).not.toContain("cut to the ask");
  });
});
