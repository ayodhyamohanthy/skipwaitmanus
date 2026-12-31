// @vitest-environment jsdom
import React from "react";
import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { readExtensionJobUrl } from "@shared/extensionHandoff";
import { GLOBAL_LANDING } from "@shared/landingContent";
import { LANDING_ES } from "@shared/landingContentEs";
import { LandingContentProvider } from "@/lib/landingLocale";
import { readJobLink, type ReadyJobLink } from "@/lib/jobLink/readJobLink";
import { LandingHero } from "./GlobalLandingHero";
import { globeCompanyForHost, pickForLink } from "./linkPick";

// One field, two destinations. No choice before typing or pasting.

afterEach(() => { cleanup(); window.history.replaceState(null, "", "/"); });

const GREENHOUSE = "https://boards.greenhouse.io/stripe/jobs/5512345";

function mount(path = "/") {
  const memory = memoryLocation({ path, record: true });
  const view = render(<Router hook={memory.hook}><LandingHero /></Router>);
  const input = view.getByTestId("landing-bar-input") as HTMLInputElement;
  const bar = view.getByTestId("landing-bar");
  const type = (value: string) => act(() => { fireEvent.change(input, { target: { value } }); });
  const submit = () => act(() => { fireEvent.submit(view.getByTestId("goal-next-step")); });
  return { ...view, memory, input, bar, type, submit, last: () => memory.history?.at(-1) };
}

const ready = (input: string): ReadyJobLink => {
  const reading = readJobLink(input);
  if (reading.state !== "ready") throw new Error(`not ready: ${input}`);
  return reading;
};

describe("the unified landing field", () => {
  it("presents one labelled field with a native search action and no mode selector", () => {
    const { input, getByTestId, bar } = mount();
    expect(bar.querySelectorAll("input")).toHaveLength(1);
    expect(bar.querySelector('[role="radiogroup"], [role="tablist"]')).toBeNull();
    expect(bar.textContent).not.toMatch(/beta/i);
    expect(input.placeholder).toBe("Job title or job link");
    expect(screen.getByRole("textbox", { name: "Job title or job link" })).toBe(input);
    expect(screen.getByRole("button", { name: "Search" }).getAttribute("data-g-primary")).toBe("true");
    expect(getByTestId("goal-next-step").getAttribute("action")).toBe("/explore");
    expect(input.name).toBe("q");
  });

  it("changes the action in place as the same field goes from title to URL and back", () => {
    const { input, type, getByTestId, bar } = mount();
    const form = getByTestId("goal-next-step");
    type("product designer");
    expect(bar.textContent).not.toMatch(/beta/i);
    expect(form.getAttribute("role")).toBe("search");
    type(GREENHOUSE);
    expect(screen.getByRole("textbox", { name: "Job title or job link" })).toBe(input);
    expect(form.getAttribute("action")).toBe("/ask");
    expect(input.name).toBe("jobUrl");
    expect(screen.getByRole("button", { name: "Request a referral" })).toBeTruthy();
    type("UI/UX Designer");
    expect(form.getAttribute("action")).toBe("/explore");
    expect(input.name).toBe("q");
    expect(screen.getByRole("button", { name: "Search" })).toBeTruthy();
    expect(bar.getAttribute("data-ready")).toBeNull();
  });

  it.each(["Node.js", "C++", "R", "Stripe", "UI/UX Designer"])("searches a pasted %s without turning it into an address", words => {
    const { input, submit, last } = mount();
    fireEvent.paste(input, { clipboardData: { getData: () => words } });
    fireEvent.blur(input);
    expect(input.value).toBe(words);
    submit();
    expect(last()).toBe("/explore?q=" + encodeURIComponent(words));
  });
});

describe("the landing's Try: presets (D-758)", () => {
  it.each([
    ["Razorpay", "/explore?q=Razorpay"],
    ["Stripe", "/explore?q=Stripe"],
    ["Engineer in Bengaluru", "/explore?q=Engineer&location=Bengaluru"],
    ["Remote roles", "/jobs?workMode=remote"],
  ])("opens %s at %s instead of filling the label", (label, href) => {
    const { type, last } = mount();
    type("engineer");
    const chips = screen.getByTestId("landing-try-chips");
    expect(within(chips).getAllByRole("button").map(button => button.textContent)).toEqual(["Razorpay", "Stripe", "Engineer in Bengaluru", "Remote roles"]);
    fireEvent.click(within(chips).getByRole("button", { name: label }));
    expect(last()).toBe(href);
  });
});

// BUG-5169: the prerendered snapshot's mirror script writes window.__swLandingQuery on every input
// event. Rendering this after LandingHero simulates the visitor's keystroke arriving while React is
// still rendering the landing, before its commit replaces the snapshot DOM.
function TypedIntoSnapshotDuringRender({ words }: { words: string }) {
  (window as { __swLandingQuery?: string }).__swLandingQuery = words;
  return null;
}

describe("the landing bar's handover", () => {
  it.each([
    ["Stripe analyst", "/explore?q=Stripe%20analyst"],
    [GREENHOUSE, `/ask?jobUrl=${encodeURIComponent(GREENHOUSE)}`],
  ])("keeps %s typed into the snapshot while React was still rendering, before its commit", (words, href) => {
    const memory = memoryLocation({ path: "/", record: true });
    const boot = window as { __swLandingQuery?: string };
    const view = render(
      <Router hook={memory.hook}>
        <LandingHero />
        <TypedIntoSnapshotDuringRender words={words} />
      </Router>,
    );
    try {
      const input = view.getByTestId("landing-bar-input") as HTMLInputElement;
      expect(input.value).toBe(words);
      act(() => { fireEvent.submit(view.getByTestId("goal-next-step")); });
      expect(memory.history?.at(-1)).toBe(href);
    } finally {
      delete boot.__swLandingQuery;
    }
  });

  it("hands a pasted job link to the request form as /ask?jobUrl=, and sends nothing itself", () => {
    const { type, submit, last } = mount();
    type(`${GREENHOUSE}?utm_source=newsletter`);
    submit();
    expect(last()).toBe(`/ask?jobUrl=${encodeURIComponent(GREENHOUSE)}`);
    // The request form reads exactly this link back (shared/extensionHandoff.ts).
    expect(readExtensionJobUrl(String(last()).slice("/ask".length))).toBe(GREENHOUSE);
  });

  it("completes a link typed without https:// and lifts one out of the words around it", () => {
    const first = mount();
    first.type("careers.google.com/jobs/results/123456-software-engineer/");
    first.submit();
    expect(first.last()).toBe(`/ask?jobUrl=${encodeURIComponent("https://careers.google.com/jobs/results/123456-software-engineer/")}`);
    cleanup();
    const second = mount();
    second.type("Apply here: https://jobs.lever.co/acme/0f1e2d3c-4b5a-6978-8695-a4b3c2d1e0f9 thanks");
    second.submit();
    expect(second.last()).toBe(`/ask?jobUrl=${encodeURIComponent("https://jobs.lever.co/acme/0f1e2d3c-4b5a-6978-8695-a4b3c2d1e0f9")}`);
  });

  it("keeps a 300-character link whole: the old 120-character cut is gone", () => {
    const long = `https://careers.acme.com/jobs/${"senior-product-designer-".repeat(9)}req-99812?location=${"bengaluru-".repeat(4)}india`;
    expect(long.length).toBeGreaterThanOrEqual(300);
    const { input, type, submit, last } = mount();
    expect(input.maxLength).toBeGreaterThanOrEqual(2048);
    type(long);
    expect(input.value).toBe(long);
    submit();
    expect(last()).toBe(`/ask?jobUrl=${encodeURIComponent(long)}`);
  });

  it("opens search for typed words at /explore?q=", () => {
    const { type, submit, last } = mount();
    type("  product designer ");
    submit();
    expect(last()).toBe("/explore?q=product%20designer");
  });

  it("goes nowhere on an empty bar and says what is missing", () => {
    const { submit, memory, getByTestId, input } = mount();
    submit();
    expect(memory.history).toEqual(["/"]);
    expect(getByTestId("landing-bar-error").textContent).toBe("Enter a job title or paste a job link.");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.getAttribute("aria-describedby")).toBe(getByTestId("landing-bar-feedback").id);
  });

  it("refuses a short link and a link to skipwait.me itself, and stays put", () => {
    const { type, submit, memory, getByTestId } = mount();
    type("https://lnkd.in/gAbCdEf");
    submit();
    expect(getByTestId("landing-bar-error").textContent).toBe("Short links hide the job. Paste the full link.");
    type("https://skipwait.me/explore/stripe");
    submit();
    expect(getByTestId("landing-bar-error").textContent).toBe("Paste the job posting's link.");
    expect(memory.history).toEqual(["/"]);
  });

  it("keeps an incomplete address in the field instead of searching for it", () => {
    const { input, type, submit, memory, getByTestId, queryByTestId } = mount();
    type("https://");
    expect(queryByTestId("landing-bar-error")).toBeNull();
    fireEvent.blur(input);
    expect(getByTestId("landing-bar-error").textContent).toBe("That link looks incomplete.");
    submit();
    expect(memory.history).toEqual(["/"]);
    expect(document.activeElement).toBe(input);
  });

  it("says a careers page is not one job, and still hands it over", () => {
    const { type, submit, getByTestId, last } = mount();
    type("https://stripe.com/jobs");
    expect(getByTestId("landing-bar-hint").textContent).toBe(GLOBAL_LANDING.barCareersHint);
    submit();
    expect(last()).toBe(`/ask?jobUrl=${encodeURIComponent("https://stripe.com/jobs")}`);
  });

  it("clears the bar with one press", () => {
    const { input, type, getByTestId, queryByTestId, bar } = mount();
    expect(queryByTestId("landing-bar-clear")).toBeNull();
    type(GREENHOUSE);
    act(() => { fireEvent.click(getByTestId("landing-bar-clear")); });
    expect(input.value).toBe("");
    expect(input.name).toBe("q");
    expect(bar.getAttribute("data-ready")).toBeNull();
    expect(document.activeElement).toBe(input);
  });
});

describe("a pasted link, wherever it lands", () => {
  const paste = (target: Node, text: string) => {
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: { getData: (kind: string) => (kind === "text/plain" ? text : "") } });
    let allowed = true;
    act(() => { allowed = target.dispatchEvent(event); });
    return allowed;
  };

  it("takes a job link pasted anywhere on the page, and leaves other text alone", () => {
    const { input, bar } = mount();
    expect(paste(document.body, "just some words")).toBe(true);
    expect(input.value).toBe("");
    expect(paste(document.body, `Look: ${GREENHOUSE}`)).toBe(false);
    expect(input.value).toBe(GREENHOUSE);
    expect(bar.getAttribute("data-ready")).toBe("true");
    expect(document.activeElement).toBe(input);
  });

  it("reads a paste that fills the field as finished text and tidies it", () => {
    const { input } = mount();
    input.setSelectionRange(0, 0);
    act(() => { fireEvent.paste(input, { clipboardData: { getData: () => `<${GREENHOUSE}?utm_campaign=x>` } }); });
    expect(input.value).toBe(GREENHOUSE);
  });

  it("takes a link dropped on the bar", () => {
    const { input, container } = mount();
    const zone = container.querySelector(".sw-search-bar") as HTMLElement;
    const dataTransfer = { types: ["text/uri-list", "text/plain"], getData: (kind: string) => (kind === "text/uri-list" ? `# a comment\n${GREENHOUSE}` : GREENHOUSE) };
    act(() => { fireEvent.dragOver(zone, { dataTransfer }); });
    expect(zone.getAttribute("data-drop")).toBe("true");
    act(() => { fireEvent.drop(zone, { dataTransfer }); });
    expect(input.value).toBe(GREENHOUSE);
    expect(zone.getAttribute("data-drop")).toBeNull();
    // A dragged file is not ours to take.
    const file = { types: ["Files"], getData: () => "" };
    expect(fireEvent.dragOver(zone, { dataTransfer: file })).toBe(true);
  });
});

describe("a pasted link's company in the heading (D-508 (2))", () => {
  const heading = (root: HTMLElement) => root.querySelector('[data-testid="landing-heading-company"]')?.textContent;
  const slot = (root: HTMLElement) => root.querySelector('[data-testid="hero-logo-slot"]');

  it("finishes the heading with the company's own name and wordmark only when the link sits on its own domain", () => {
    const { container, type } = mount();
    expect(heading(container)).toBe(GLOBAL_LANDING.h1Sr);
    type("https://stripe.com/jobs/listing/product-designer/5512345");
    expect(heading(container)).toBe(`Stripe. ${GLOBAL_LANDING.h1Sr}`);
    expect(slot(container)?.getAttribute("data-shown")).toBe("stripe");
    expect(slot(container)?.querySelector(".sw-company-wordmark.sw-active")?.getAttribute("data-company")).toBe("stripe");
    expect(slot(container)?.querySelector('[data-testid="hero-company-name"]')).toBeNull();
    expect(container.querySelector('[data-testid="landing-globe-pick"]')?.getAttribute("data-logo")).toBe("stripe");
    expect(container.querySelector('[data-testid="landing-bar-link-ready"]')?.textContent).toBe("Link ready: Stripe");
  });

  it("never lends a logo to a look-alike handle on a shared host: the name is plain text", () => {
    const { container, type } = mount();
    type(GREENHOUSE);
    expect(heading(container)).toBe(`stripe. ${GLOBAL_LANDING.h1Sr}`);
    expect(slot(container)?.getAttribute("data-shown")).toBe("stripe");
    expect(slot(container)?.querySelector(".sw-company-wordmark.sw-active")).toBeNull();
    expect(slot(container)?.querySelector('[data-testid="hero-company-name"]')?.textContent).toBe("stripe");
    const pick = container.querySelector('[data-testid="landing-globe-pick"]');
    expect(pick?.getAttribute("data-logo")).toBeNull();
    expect(pick?.querySelector("svg")).toBeNull();
    expect(pick?.getAttribute("aria-hidden")).toBe("true");
  });

  it("names a company it has no logo for by its own site, and a job board's link by no company at all", () => {
    const { container, type } = mount();
    type("https://careers.google.com/jobs/results/123456-software-engineer/");
    expect(heading(container)).toBe(`google.com. ${GLOBAL_LANDING.h1Sr}`);
    expect(slot(container)?.querySelector('[data-testid="hero-company-name"]')?.textContent).toBe("google.com");
    type("https://www.linkedin.com/jobs/view/4012345678");
    expect(heading(container)).toBe(`that company. ${GLOBAL_LANDING.h1Sr}`);
    expect(slot(container)?.querySelector('[data-testid="hero-company-name"]')?.className).toContain("sw-company-name-quiet");
    expect(container.querySelector('[data-testid="landing-globe-pick"]')?.textContent).toBe("LinkedIn job");
    expect(container.querySelector('[data-testid="landing-bar-link-ready"]')?.textContent).toBe("Link ready");
  });

  it("keeps the Ashby attribution in the heading whenever a link completes it (HOME-hero-link-attribution)", () => {
    const { container, type } = mount();
    for (const link of ["https://stripe.com/jobs/listing/product-designer/5512345", GREENHOUSE, "https://careers.google.com/jobs/results/123456-software-engineer/", "https://www.linkedin.com/jobs/view/4012345678"]) {
      type(link);
      expect(heading(container)).toContain(GLOBAL_LANDING.h1Sr);
      expect(container.querySelector("h1")?.textContent).toContain(GLOBAL_LANDING.h1Lines[0]);
    }
  });

  it("gives the slot back to its neutral default when the bar is emptied", () => {
    const { container, type } = mount();
    type(GREENHOUSE);
    type("");
    expect(heading(container)).toBe(GLOBAL_LANDING.h1Sr);
    expect(slot(container)?.querySelector(".sw-company-wordmark.sw-active")).toBeNull();
    expect(slot(container)?.querySelector('[data-testid="hero-company-name"]')?.textContent).toBe(GLOBAL_LANDING.slotNeutralCompany);
    expect(container.querySelector('[data-testid="landing-globe-pick"]')).toBeNull();
  });

  it("proves a logo by the company's own domain only", () => {
    expect(globeCompanyForHost("stripe.com")?.slug).toBe("stripe");
    expect(globeCompanyForHost("careers.openai.com")?.slug).toBe("openai");
    expect(globeCompanyForHost("stripe.com.jobs.example")).toBeNull();
    expect(globeCompanyForHost("notstripe.com")).toBeNull();
    expect(pickForLink(ready("https://jobs.ashbyhq.com/openai/1b2c3d4e"), GLOBAL_LANDING.globeJobOn)).toMatchObject({ company: "openai", logo: null, initial: "O" });
    expect(pickForLink(ready("https://www.mongodb.com/careers/jobs/7001"), GLOBAL_LANDING.globeJobOn)).toMatchObject({ company: "MongoDB", logo: "mongodb" });
    expect(pickForLink(ready("https://uk.indeed.com/viewjob?jk=4f0a1b2c3d"), GLOBAL_LANDING.globeJobOn)).toMatchObject({ company: null, logo: null, fallback: "Indeed job", initial: null });
  });
});

describe("the bar in another language", () => {
  it("says the same things in Spanish, from the locale's own copy", () => {
    const memory = memoryLocation({ path: "/es", record: true });
    const view = render(<Router hook={memory.hook}><LandingContentProvider value={LANDING_ES}><LandingHero /></LandingContentProvider></Router>);
    const copy = LANDING_ES.global;
    const input = view.getByRole("textbox", { name: copy.barPlaceholder });
    expect(screen.getByRole("button", { name: copy.seekerSubmit })).toBeTruthy();
    fireEvent.change(input, { target: { value: GREENHOUSE } });
    expect(screen.getByRole("button", { name: copy.barCommitLink })).toBeTruthy();
    expect(view.getByTestId("landing-bar").textContent).not.toMatch(/beta/i);
  });
});
