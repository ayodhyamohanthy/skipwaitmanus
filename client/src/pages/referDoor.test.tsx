// @vitest-environment jsdom
// REFER-door (D-508 (2), D-511): the door before the work email. These pins are
// the packet's proof list: each answer's path, the sign-in link going through
// referrerSignInHref(), the five employer-rules points word for word, the drawn
// Accept/Pass decision, the goal-page contract, and a page that fetches nothing.
import React from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { assertGoalPage } from "@/test/goalPageContract";
import { referrerSignInHref } from "@/lib/referrerSignIn";
import { EMPLOYER_RULES_POINTS } from "@shared/employerRulesCopy";
import { REFER_DOOR, REFER_DOOR_ANSWER_ORDER } from "@shared/referDoorContent";
import { REFERRAL_DESK_PITCH } from "@shared/referralDesk";

const telemetry = vi.hoisted(() => ({
  answer: vi.fn(),
  signInStart: vi.fn(),
}));
vi.mock("@/lib/referDoorTelemetry", () => ({
  recordReferDoorAnswer: telemetry.answer,
  recordReferDoorSignInStart: telemetry.signInStart,
}));

import ReferDoor, { GOAL_PAGE } from "./ReferDoor";

let fetchSpy: ReturnType<typeof vi.fn>;
beforeEach(() => {
  telemetry.answer.mockReset();
  telemetry.signInStart.mockReset();
  fetchSpy = vi.fn();
  vi.stubGlobal("fetch", fetchSpy);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const commit = () => screen.queryByTestId("refer-commit");

describe("/refer, the referrer's door", () => {
  it("meets the goal-page contract: one h1 goal line and one next-step block with the page's only black commit", () => {
    const { container } = render(<ReferDoor />);
    assertGoalPage(container, GOAL_PAGE);
    expect(container.querySelectorAll("[data-g-primary='true']")).toHaveLength(1);
  });

  it("leads with the referral desk pitch (D-553, REFERRER-desk-pitch)", () => {
    render(<ReferDoor />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(REFERRAL_DESK_PITCH);
  });

  it("asks the policy question out loud, with every answer's guidance already in the HTML", () => {
    render(<ReferDoor />);
    expect(screen.getByText(REFER_DOOR.policy.question)).toBeTruthy();
    for (const choice of REFER_DOOR_ANSWER_ORDER) {
      expect(screen.getByRole("button", { name: REFER_DOOR.policy.choices[choice] })).toBeTruthy();
      // All three sentences exist in the markup for people and agents that never run the bundle...
      const guidance = screen.getByTestId(`refer-policy-answer-${choice}`);
      expect(guidance.textContent).toBe(REFER_DOOR.policy.answers[choice]);
      // ...and none is shown before the person answers.
      expect(guidance.hidden).toBe(true);
    }
  });

  it("sends the header Sign in to the work-email referrer sign-in, not the seeker sign-in", () => {
    render(<ReferDoor />);
    const header = screen.getByRole("navigation", { name: "Site" });
    const signIn = within(header).getByRole("link", { name: "Sign in" });
    expect(signIn.getAttribute("href")).toBe(referrerSignInHref());
  });

  it("Yes carries on to the existing work-email sign-in, through referrerSignInHref()", () => {
    render(<ReferDoor />);
    fireEvent.click(screen.getByRole("button", { name: "Yes" }));
    expect(screen.getByTestId("refer-policy").getAttribute("data-answer")).toBe("yes");
    expect(screen.getByTestId("refer-policy-answer-yes").hidden).toBe(false);
    expect(commit()?.getAttribute("href")).toBe(referrerSignInHref());
    expect(telemetry.answer).toHaveBeenCalledWith("yes");
  });

  it("Not sure is told to check the policy first, and keeps the way in", () => {
    render(<ReferDoor />);
    fireEvent.click(screen.getByRole("button", { name: "Not sure" }));
    expect(screen.getByTestId("refer-policy-answer-unsure").hidden).toBe(false);
    expect(screen.getByTestId("refer-policy-answer-unsure").textContent).toMatch(/check your referral policy first/i);
    expect(commit()?.getAttribute("href")).toBe(referrerSignInHref());
    expect(telemetry.answer).toHaveBeenCalledWith("unsure");
  });

  it("No is told to pass and is not offered the way in", () => {
    render(<ReferDoor />);
    fireEvent.click(screen.getByRole("button", { name: "No" }));
    expect(screen.getByTestId("refer-policy-answer-no").textContent).toMatch(/pass/i);
    expect(commit()).toBeNull();
    expect(screen.queryByText(REFER_DOOR.emailNote)).toBeNull();
    expect(screen.getByTestId("refer-pass-instead").textContent).toBe(REFER_DOOR.passInstead);
    expect(telemetry.answer).toHaveBeenCalledWith("no");
    // The door never offers a personal, social or password sign-in (D-030).
    expect(screen.queryByRole("button", { name: /Continue with (Google|Microsoft|GitHub|LinkedIn|Slack)/ })).toBeNull();
    expect(screen.queryByLabelText(/password/i)).toBeNull();
  });

  it("No removes every sign-in href, action and keyboard target across the document, including Site, and a keyboard change to Yes and Not sure restores both destinations", async () => {
    const user = userEvent.setup();
    const { container } = render(<ReferDoor />);
    const siteNav = () => screen.getByRole("navigation", { name: "Site" });
    // Initial: the header Sign in and the main action both open the work-email sign-in (D-909, D-973).
    expect(within(siteNav()).getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe(referrerSignInHref());
    expect(commit()?.getAttribute("href")).toBe(referrerSignInHref());

    const noChip = screen.getByRole("button", { name: "No" });
    noChip.focus();
    await user.keyboard("{Enter}");
    expect(screen.getByTestId("refer-policy").getAttribute("data-answer")).toBe("no");
    expect(document.activeElement).toBe(noChip);
    expect(screen.getByTestId("refer-policy-answer-no").hidden).toBe(false);
    expect(screen.getByTestId("refer-policy-answer-yes").hidden).toBe(true);
    expect(screen.getByTestId("refer-policy-answer-unsure").hidden).toBe(true);
    expect(screen.getByTestId("refer-pass-instead").textContent).toBe(REFER_DOOR.passInstead);
    expect(commit()).toBeNull();
    expect(screen.queryByText(REFER_DOOR.emailNote)).toBeNull();
    // No sign-in href, accessible action or keyboard target survives anywhere in the document, Site included.
    expect(container.querySelectorAll('a[href*="/sign-in"]')).toHaveLength(0);
    expect(container.querySelectorAll('[href*="intent=referrer"]')).toHaveLength(0);
    expect(screen.queryByRole("link", { name: /sign in/i })).toBeNull();
    expect(within(siteNav()).queryByRole("link", { name: /sign in/i })).toBeNull();
    const targets = Array.from(container.querySelectorAll<HTMLElement>("a[href], button, summary, input, select, textarea, [tabindex]"))
      .filter(target => target.getAttribute("tabindex") !== "-1");
    for (const target of targets) {
      const label = `${target.getAttribute("href") ?? ""} ${target.getAttribute("aria-label") ?? ""} ${target.textContent ?? ""}`;
      expect(label).not.toMatch(/sign in|intent=referrer|continue with work email/i);
    }
    expect(telemetry.answer.mock.calls).toEqual([["no"]]);

    // Keyboard change to Yes: the guidance, the header link and the main action come back.
    const yesChip = screen.getByRole("button", { name: "Yes" });
    yesChip.focus();
    await user.keyboard("{Enter}");
    expect(screen.getByTestId("refer-policy").getAttribute("data-answer")).toBe("yes");
    expect(document.activeElement).toBe(yesChip);
    expect(screen.getByTestId("refer-policy-answer-yes").hidden).toBe(false);
    expect(screen.getByTestId("refer-policy-answer-no").hidden).toBe(true);
    expect(within(siteNav()).getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe(referrerSignInHref());
    expect(commit()?.getAttribute("href")).toBe(referrerSignInHref());
    expect(screen.getByText(REFER_DOOR.emailNote)).toBeTruthy();

    // Keyboard change to Not sure: its own guidance, both destinations kept.
    const unsureChip = screen.getByRole("button", { name: "Not sure" });
    unsureChip.focus();
    await user.keyboard("{Enter}");
    expect(screen.getByTestId("refer-policy").getAttribute("data-answer")).toBe("unsure");
    expect(document.activeElement).toBe(unsureChip);
    expect(screen.getByTestId("refer-policy-answer-unsure").hidden).toBe(false);
    expect(screen.getByTestId("refer-policy-answer-unsure").textContent).toMatch(/check your referral policy first/i);
    expect(within(siteNav()).getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe(referrerSignInHref());
    expect(commit()?.getAttribute("href")).toBe(referrerSignInHref());
    expect(telemetry.answer.mock.calls).toEqual([["no"], ["yes"], ["unsure"]]);
    expect(telemetry.signInStart).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("keeps safe and unsafe returnTo on both destinations after a No → Yes keyboard change (D-909, D-973)", async () => {
    const user = userEvent.setup();
    const header = () => within(screen.getByRole("navigation", { name: "Site" })).getByRole("link", { name: "Sign in" });
    window.history.replaceState({}, "", "/refer?returnTo=%2Fverify%3Fx%3D1");
    try {
      render(<ReferDoor />);
      expect(header().getAttribute("href")).toBe(referrerSignInHref("/verify?x=1"));
      fireEvent.click(screen.getByRole("button", { name: "No" }));
      expect(screen.queryByRole("link", { name: "Sign in" })).toBeNull();
      const yesChip = screen.getByRole("button", { name: "Yes" });
      yesChip.focus();
      await user.keyboard("{Enter}");
      expect(document.activeElement).toBe(yesChip);
      expect(header().getAttribute("href")).toBe(referrerSignInHref("/verify?x=1"));
      expect(commit()?.getAttribute("href")).toBe(referrerSignInHref("/verify?x=1"));
    } finally {
      window.history.replaceState({}, "", "/");
    }
    for (const unsafe of ["%2F%2Fevil.com", "https%3A%2F%2Fevil.com", "javascript%3Aalert(1)"]) {
      window.history.replaceState({}, "", `/refer?returnTo=${unsafe}`);
      try {
        cleanup();
        render(<ReferDoor />);
        fireEvent.click(screen.getByRole("button", { name: "No" }));
        const unsureChip = screen.getByRole("button", { name: "Not sure" });
        unsureChip.focus();
        await user.keyboard("{Enter}");
        expect(document.activeElement).toBe(unsureChip);
        expect(header().getAttribute("href"), unsafe).toBe(referrerSignInHref());
        expect(commit()?.getAttribute("href"), unsafe).toBe(referrerSignInHref());
      } finally {
        window.history.replaceState({}, "", "/");
      }
    }
  });

  it("counts a work-email sign-in start only when the commit is pressed", () => {
    render(<ReferDoor />);
    expect(telemetry.signInStart).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("refer-commit"));
    expect(telemetry.signInStart).toHaveBeenCalledTimes(1);
  });

  it("shows what reaches a referrer as a request to press: closed until Accept, and passing says it is fine", () => {
    render(<ReferDoor />);
    const art = screen.getByTestId("refer-request-art");
    expect(screen.getByTestId("refer-request-outcome").textContent).toBe(REFER_DOOR.art.closed);
    fireEvent.click(within(art).getByRole("button", { name: "Accept" }));
    expect(art.getAttribute("data-decision")).toBe("accept");
    expect(screen.getByTestId("refer-request-outcome").textContent).toBe(REFER_DOOR.art.accepted);
    fireEvent.click(within(art).getByRole("button", { name: "Pass" }));
    expect(art.getAttribute("data-decision")).toBe("pass");
    expect(screen.getByTestId("refer-request-outcome").textContent).toBe(REFER_DOOR.art.passed);
  });

  it("prints the five employer-rules points word for word, all of them open (owner, 22 Dec 2026)", () => {
    render(<ReferDoor />);
    const facts = screen.getByTestId("refer-facts");
    // Open, not collapsed: a person arriving anxious must not have to click five times for the reassurance.
    expect(facts.querySelectorAll("details")).toHaveLength(0);
    const items = Array.from(facts.querySelectorAll("li"));
    expect(items).toHaveLength(EMPLOYER_RULES_POINTS.length);
    EMPLOYER_RULES_POINTS.forEach((point, index) => {
      const item = items[index]!;
      expect(item.textContent).toContain(point.title);
      expect(item.textContent).toContain(point.body);
    });
  });

  it("reaches no API and starts no session read, before or after a decision", () => {
    render(<ReferDoor />);
    fireEvent.click(screen.getByRole("button", { name: "Yes" }));
    fireEvent.click(screen.getByRole("button", { name: "Accept" }));
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("keeps a safe returnTo from the door URL on the commit (D-973)", () => {
    window.history.replaceState({}, "", "/refer?returnTo=%2Fverify%3Fx%3D1");
    try {
      render(<ReferDoor />);
      fireEvent.click(screen.getByRole("button", { name: "Yes" }));
      expect(commit()?.getAttribute("href")).toBe(referrerSignInHref("/verify?x=1"));
    } finally {
      window.history.replaceState({}, "", "/");
    }
  });

  it("falls back to /referrer-setup when the door's returnTo is unsafe (D-973)", () => {
    for (const unsafe of ["%2F%2Fevil.com", "https%3A%2F%2Fevil.com", "javascript%3Aalert(1)"]) {
      window.history.replaceState({}, "", `/refer?returnTo=${unsafe}`);
      try {
        cleanup();
        render(<ReferDoor />);
        fireEvent.click(screen.getByRole("button", { name: "Yes" }));
        expect(commit()?.getAttribute("href"), unsafe).toBe(referrerSignInHref());
      } finally {
        window.history.replaceState({}, "", "/");
      }
    }
  });
});

describe("/refer when a referral-request email sends someone here (REFER-door-arrival)", () => {
  afterEach(() => { window.history.pushState({}, "", "/refer"); });

  it("names the company in the h1 and draws the request card from the link, with no fetch", async () => {
    window.history.pushState({}, "", "/refer?company=OpenAI&request=123&role=Forward+Deployment+Strategy&location=San+Francisco&employment=Full-time&posted=2+days+ago");
    render(<ReferDoor />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("A candidate asked for a referral at OpenAI.");
    const card = screen.getByTestId("refer-request-card");
    expect(within(card).getByRole("heading", { level: 2 }).textContent).toBe("Forward Deployment Strategy");
    expect(card.textContent).toContain("San Francisco \u00b7 Full-time \u00b7 Posted 2 days ago");
    expect(card.textContent).toContain(REFER_DOOR.arrival.closedSlot);
    expect(card.textContent).toContain(REFER_DOOR.arrival.actionsNote);
    expect(within(card).getByRole("link", { name: REFER_DOOR.arrival.accept })).toBeTruthy();
    expect(within(card).getByRole("link", { name: REFER_DOOR.arrival.pass })).toBeTruthy();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("never puts the candidate's note on the page, whatever the link carries", async () => {
    window.history.pushState({}, "", "/refer?company=OpenAI&request=123&role=Designer&note=Six+years+running+forward-deployed+pilots");
    render(<ReferDoor />);
    expect(screen.queryByText(/forward-deployed pilots/i)).toBeNull();
  });

  it("renders today's door with no card when the link carries no company", async () => {
    window.history.pushState({}, "", "/refer?request=123&role=Designer");
    render(<ReferDoor />);
    expect(screen.queryByTestId("refer-request-card")).toBeNull();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(REFERRAL_DESK_PITCH);
  });

  it("carries the arrival request into sign-in on every door link (REFER-door-arrival-return)", async () => {
    window.history.pushState({}, "", "/refer?company=OpenAI&request=123&role=Forward+Deployment+Strategy&location=San+Francisco&employment=Full-time&posted=2+days+ago");
    render(<ReferDoor />);
    const expected = referrerSignInHref("/referrer?request=123");
    const header = screen.getByRole("navigation", { name: "Site" });
    expect(within(header).getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe(expected);
    const card = screen.getByTestId("refer-request-card");
    expect(within(card).getByRole("link", { name: REFER_DOOR.arrival.accept }).getAttribute("href")).toBe(expected);
    expect(within(card).getByRole("link", { name: REFER_DOOR.arrival.pass }).getAttribute("href")).toBe(expected);
    fireEvent.click(screen.getByRole("button", { name: "Yes" }));
    expect(commit()?.getAttribute("href")).toBe(expected);
    fireEvent.click(screen.getByRole("button", { name: "Not sure" }));
    expect(commit()?.getAttribute("href")).toBe(expected);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("keeps today's default sign-in links when the arrival carries no request", async () => {
    window.history.pushState({}, "", "/refer?company=OpenAI&role=Designer");
    render(<ReferDoor />);
    const expected = referrerSignInHref();
    const header = screen.getByRole("navigation", { name: "Site" });
    expect(within(header).getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe(expected);
    const card = screen.getByTestId("refer-request-card");
    expect(within(card).getByRole("link", { name: REFER_DOOR.arrival.accept }).getAttribute("href")).toBe(expected);
    expect(within(card).getByRole("link", { name: REFER_DOOR.arrival.pass }).getAttribute("href")).toBe(expected);
    fireEvent.click(screen.getByRole("button", { name: "Yes" }));
    expect(commit()?.getAttribute("href")).toBe(expected);
  });

  it("lets the arrival request beat an explicit returnTo on every link", async () => {
    window.history.pushState({}, "", "/refer?company=OpenAI&request=123&returnTo=%2Fverify%3Fx%3D1");
    render(<ReferDoor />);
    const expected = referrerSignInHref("/referrer?request=123");
    const header = screen.getByRole("navigation", { name: "Site" });
    expect(within(header).getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe(expected);
    const card = screen.getByTestId("refer-request-card");
    expect(within(card).getByRole("link", { name: REFER_DOOR.arrival.accept }).getAttribute("href")).toBe(expected);
    expect(within(card).getByRole("link", { name: REFER_DOOR.arrival.pass }).getAttribute("href")).toBe(expected);
    fireEvent.click(screen.getByRole("button", { name: "Yes" }));
    expect(commit()?.getAttribute("href")).toBe(expected);
  });

  it("makes no decision and starts no session change before sign-in (Accept and Pass are sign-in links only)", async () => {
    window.history.pushState({}, "", "/refer?company=OpenAI&request=123&role=Designer");
    render(<ReferDoor />);
    const card = screen.getByTestId("refer-request-card");
    expect(within(card).getByRole("link", { name: REFER_DOOR.arrival.accept }).getAttribute("href")).toBe(referrerSignInHref("/referrer?request=123"));
    expect(within(card).getByRole("link", { name: REFER_DOOR.arrival.pass }).getAttribute("href")).toBe(referrerSignInHref("/referrer?request=123"));
    expect(screen.queryByTestId("refer-request-outcome")).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("removes every sign-in control on an arrival link while No is chosen, keeps the arrival content, and a keyboard change to Yes restores both card links with the same returnTo (D-1131, D-3500000)", async () => {
    const user = userEvent.setup();
    window.history.pushState({}, "", "/refer?company=Acme.com&request=123&role=Designer&location=Pune&employment=Full-time&posted=2026-12-29");
    const { container } = render(<ReferDoor />);
    const expected = referrerSignInHref("/referrer?request=123");
    const siteNav = () => screen.getByRole("navigation", { name: "Site" });
    const card = () => screen.getByTestId("refer-request-card");
    // Initial: header Sign in, commit and both card links all open the work-email sign-in with the arrival returnTo.
    expect(within(siteNav()).getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe(expected);
    expect(commit()?.getAttribute("href")).toBe(expected);
    expect(within(card()).getByRole("link", { name: REFER_DOOR.arrival.accept }).getAttribute("href")).toBe(expected);
    expect(within(card()).getByRole("link", { name: REFER_DOOR.arrival.pass }).getAttribute("href")).toBe(expected);

    fireEvent.click(screen.getByRole("button", { name: "No" }));
    expect(screen.getByTestId("refer-policy").getAttribute("data-answer")).toBe("no");
    expect(commit()).toBeNull();
    // No sign-in href, accessible action or keyboard target survives anywhere in the document; Accept and Pass included.
    expect(container.querySelectorAll('a[href*="/sign-in"]')).toHaveLength(0);
    expect(container.querySelectorAll('[href*="intent=referrer"]')).toHaveLength(0);
    expect(within(siteNav()).queryByRole("link", { name: /sign in/i })).toBeNull();
    expect(within(card()).queryByRole("link", { name: REFER_DOOR.arrival.accept })).toBeNull();
    expect(within(card()).queryByRole("link", { name: REFER_DOOR.arrival.pass })).toBeNull();
    const targets = Array.from(container.querySelectorAll<HTMLElement>("a[href], button, summary, input, select, textarea, [tabindex]"))
      .filter(target => target.getAttribute("tabindex") !== "-1");
    for (const target of targets) {
      const label = `${target.getAttribute("href") ?? ""} ${target.getAttribute("aria-label") ?? ""} ${target.textContent ?? ""}`;
      expect(label).not.toMatch(/sign in|intent=referrer|continue with work email/i);
    }
    // The arrival content stays: company heading, role, meta, closed slot and actions note.
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("A candidate asked for a referral at Acme.com.");
    expect(within(card()).getByRole("heading", { level: 2 }).textContent).toBe("Designer");
    expect(card().textContent).toContain("Pune \u00b7 Full-time \u00b7 Posted 2026-12-29");
    expect(card().textContent).toContain(REFER_DOOR.arrival.closedSlot);
    expect(card().textContent).toContain(REFER_DOOR.arrival.actionsNote);
    expect(telemetry.answer.mock.calls).toEqual([["no"]]);
    expect(fetchSpy).not.toHaveBeenCalled();

    // Keyboard change to Yes restores both card links with the same returnTo, plus the header link and the commit.
    const yesChip = screen.getByRole("button", { name: "Yes" });
    yesChip.focus();
    await user.keyboard("{Enter}");
    expect(document.activeElement).toBe(yesChip);
    expect(screen.getByTestId("refer-policy").getAttribute("data-answer")).toBe("yes");
    expect(within(siteNav()).getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe(expected);
    expect(commit()?.getAttribute("href")).toBe(expected);
    expect(within(card()).getByRole("link", { name: REFER_DOOR.arrival.accept }).getAttribute("href")).toBe(expected);
    expect(within(card()).getByRole("link", { name: REFER_DOOR.arrival.pass }).getAttribute("href")).toBe(expected);

    // Keyboard change to Not sure keeps both card links with the same returnTo too.
    const unsureChip = screen.getByRole("button", { name: "Not sure" });
    unsureChip.focus();
    await user.keyboard("{Enter}");
    expect(document.activeElement).toBe(unsureChip);
    expect(screen.getByTestId("refer-policy").getAttribute("data-answer")).toBe("unsure");
    expect(commit()?.getAttribute("href")).toBe(expected);
    expect(within(card()).getByRole("link", { name: REFER_DOOR.arrival.accept }).getAttribute("href")).toBe(expected);
    expect(within(card()).getByRole("link", { name: REFER_DOOR.arrival.pass }).getAttribute("href")).toBe(expected);

    // Keyboard change back to No removes both links again.
    const noChip = screen.getByRole("button", { name: "No" });
    noChip.focus();
    await user.keyboard("{Enter}");
    expect(document.activeElement).toBe(noChip);
    expect(container.querySelectorAll('a[href*="/sign-in"]')).toHaveLength(0);
    expect(within(card()).queryByRole("link", { name: REFER_DOOR.arrival.accept })).toBeNull();
    expect(within(card()).queryByRole("link", { name: REFER_DOOR.arrival.pass })).toBeNull();
    expect(telemetry.answer.mock.calls).toEqual([["no"], ["yes"], ["unsure"], ["no"]]);
    expect(telemetry.signInStart).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
