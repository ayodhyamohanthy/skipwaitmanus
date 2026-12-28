// @vitest-environment jsdom
// GUIDES-next-step (D-150, D-442, D-528): every public guide ends with one
// localized "Your next step" block and one black commit. Seekers open the
// company search; the two employee guides open the existing /refer door.
import React from "react";
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Router } from "wouter";
import { GUIDES } from "@/content/guides";
import { HI_GUIDES } from "@/content/guidesHi";
import { ES_GUIDES } from "@/content/guidesEs";
import { PT_BR_GUIDES } from "@/content/guidesPtBr";
import { publicRoute } from "@shared/publicRoutes";
import GuidePage from "@/pages/GuidePage";

const CASES = [
  ...GUIDES.map(guide => ({ guide, locale: "en" as const })),
  ...HI_GUIDES.map(guide => ({ guide, locale: "hi" as const })),
  ...ES_GUIDES.map(guide => ({ guide, locale: "es" as const })),
  ...PT_BR_GUIDES.map(guide => ({ guide, locale: "pt-BR" as const })),
];

const SEEKER = {
  en: { heading: "Your next step", reason: "Find a company you want to join, then send one referral request a verified employee can see.", cta: "Find your company", href: "/explore" },
  hi: { heading: "आपका अगला कदम", reason: "अपनी पसंद की कंपनी खोजें और एक रेफरल अनुरोध भेजें जिसे सत्यापित कर्मचारी देख सके।", cta: "अपनी कंपनी खोजें", href: "/explore" },
  es: { heading: "Tu siguiente paso", reason: "Encuentra una empresa que te interese y envía una solicitud de referido que un empleado verificado pueda ver.", cta: "Busca tu empresa", href: "/explore" },
  "pt-BR": { heading: "Seu próximo passo", reason: "Encontre uma empresa que você quer conhecer e envie um pedido de indicação que um funcionário verificado possa ver.", cta: "Encontre sua empresa", href: "/explore" },
} as const;

const REFERRER = {
  heading: "Your next step",
  reason: "Check your employer's policy, then see what reaches you and the rules the product runs by before you sign in.",
  cta: "Open the referrer door",
  href: "/refer",
} as const;

const expectedStep = (guide: (typeof CASES)[number]["guide"]) => guide.callout ? REFERRER : SEEKER.en;

function renderAt(route: string) {
  window.history.replaceState({}, "", route);
  return render(<Router ssrPath={route}><GuidePage /></Router>);
}

const norm = (text: string | null | undefined) => (text ?? "").replace(/\s+/g, " ").trim();

let fetchSpy: ReturnType<typeof vi.fn>;
beforeEach(() => { fetchSpy = vi.fn(); vi.stubGlobal("fetch", fetchSpy); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("GUIDES-next-step", () => {
  it("renders exactly one localized next-step block with one black commit on every guide", () => {
    for (const { guide, locale } of CASES) {
      const page = renderAt(guide.route);
      const blocks = page.container.querySelectorAll('section[aria-labelledby="goal-next-step-heading"]');
      expect(blocks, `${guide.route}: one next-step block`).toHaveLength(1);
      const block = blocks[0] as HTMLElement;
      const heading = block.querySelector("h2");
      const expected = expectedStep(guide);
      expect(norm(heading?.textContent), `${guide.route}: localized heading`).toBe(locale === "en" || guide.callout ? expected.heading : SEEKER[locale].heading);
      if (!guide.callout && locale !== "en") {
        expect(norm(block.querySelector("p")?.textContent), `${guide.route}: localized reason`).toBe(SEEKER[locale].reason);
      } else {
        expect(norm(block.querySelector("p")?.textContent), `${guide.route}: reason`).toBe(expected.reason);
      }
      const primaries = page.container.querySelectorAll("[data-g-primary]");
      expect(primaries, `${guide.route}: one black commit`).toHaveLength(1);
      expect(block.contains(primaries[0]), `${guide.route}: black commit inside next step`).toBe(true);
      const link = block.querySelector("a");
      expect(link?.getAttribute("href"), `${guide.route}: next-step href`).toBe(locale === "en" ? expected.href : SEEKER[locale].href);
      expect(norm(link?.textContent), `${guide.route}: CTA`).toBe(locale === "en" || guide.callout ? expected.cta : SEEKER[locale].cta);
      expect(publicRoute(link?.getAttribute("href") ?? ""), `${guide.route}: real public route`).toBeDefined();
      expect(block.textContent, `${guide.route}: no invented count`).not.toMatch(/\d/);
      expect(fetchSpy, `${guide.route}: stays fetch-free`).not.toHaveBeenCalled();
      cleanup();
    }
  });

  it("sends the header Sign in through the employer-policy door on the employee guides and carries the guide page elsewhere", () => {
    for (const { guide } of CASES) {
      const page = renderAt(guide.route);
      const header = page.getByRole("navigation", { name: "Site" });
      const signIn = header.querySelector('a[href^="/refer?"], a[href^="/sign-in"]');
      expect(signIn?.getAttribute("href"), `${guide.route}: header Sign in`).toBe(guide.callout
        ? "/refer?returnTo=%2Freferrer-setup"
        : `/sign-in?${new URLSearchParams({ returnTo: guide.route })}`);
      cleanup();
    }
  });

  it("opens /refer only on the two employee guides and /explore on every other guide", () => {
    const referrerRoutes = CASES.filter(({ guide }) => guide.callout).map(({ guide }) => guide.route).sort();
    expect(referrerRoutes).toEqual(["/for-employees", "/how-employees-refer-candidates"]);
    for (const { guide, locale } of CASES) {
      const page = renderAt(guide.route);
      const link = page.container.querySelector('section[aria-labelledby="goal-next-step-heading"] a');
      const expectedHref = locale === "en" && guide.callout ? "/refer" : "/explore";
      expect(link?.getAttribute("href"), `${guide.route}: target`).toBe(expectedHref);
      cleanup();
    }
  });

  it("keeps the next-step block on the goal page frame with one h1 and the guide FAQ", () => {
    for (const { guide } of CASES) {
      const page = renderAt(guide.route);
      expect(page.container.querySelectorAll("main")).toHaveLength(1);
      expect(page.container.querySelectorAll("h1")).toHaveLength(1);
      expect(page.container.querySelector(`#${CSS.escape(`${guide.route}-faq`)}`), `${guide.route}: FAQ heading`).not.toBeNull();
      const block = page.container.querySelector('section[aria-labelledby="goal-next-step-heading"]') as HTMLElement;
      const faq = page.container.querySelector(`section[aria-labelledby="${guide.route}-faq"]`) as HTMLElement;
      expect(block.compareDocumentPosition(faq) & Node.DOCUMENT_POSITION_PRECEDING, `${guide.route}: next step follows the FAQ`).toBeTruthy();
      cleanup();
    }
  });
});
