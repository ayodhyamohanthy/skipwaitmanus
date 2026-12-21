// @vitest-environment jsdom
import React from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import TrustPrivacy from "./TrustPrivacy";

afterEach(cleanup);

describe("TrustPrivacy", () => {
  it("names every processor that handles personal data (LAUNCH-legal-copy)", () => {
    const { container } = render(<TrustPrivacy />);
    const text = container.textContent ?? "";
    for (const name of ["WorkOS", "ZeptoMail", "Sentry", "Cloudflare", "Wikipedia", "Wikidata", "Chargebee", "Razorpay", "PayPal", "Microsoft Clarity"]) {
      expect(text, `processor ${name} must be named`).toContain(name);
    }
    expect(text).toContain("we do not add your name, email or account details");
    expect(text).toContain("Wikimedia Foundation");
    expect(text).toContain("Microsoft (Azure OpenAI) writes the suggestions our AI helpers offer, such as a draft note or a fit summary (the text you give that helper, for example a role, your note or parts of your résumé; Microsoft does not use it to train its models and may keep it for up to 30 days only to detect abuse)");
    expect(text).toContain("page interactions and session replay");
    expect(text).toContain("analytics cookie choice");
    // MOBILE-near-me-release (D-514): the owner-approved "Use my location" sentence, word for word.
    // PRIVACY-chat-check-line (D-530): the owner-approved chat-check sentence, word for word, in section 03.
    expect(text).toContain("To help keep money out of SkipWait, chat messages (in an accepted referral conversation and direct messages) are checked automatically for a request for payment, for example asking for an amount of money, sharing a UPI or PayPal payment handle or link, or asking for bank details. The check is rule-based, uses no AI, sends nothing to another company, and never blocks a message or applies a penalty. When a message you receive matches, you see “SkipWait referrers never ask for money” with a one-tap Report option; when a message you are writing matches, your browser shows a reminder before you send it. When a sent message matches, we record in our internal activity log that it happened, with the sender's account, the conversation and the message length but not the message text; admin flow health shows only a count.");
    // PRIVACY-azure-processor (D-527): the owner-approved database processor clause, word for word.
    expect(text).toContain("Microsoft Azure stores account and referral data in our database;");
    expect(text).toContain("Cloudflare hosts and delivers the site (connection and request information); Microsoft Azure stores account and referral data in our database; Wikipedia");
    expect(text).toContain("If you tap Use my location, your device's approximate position (rounded to about 10 km) is sent once to pick the nearest city; it is not stored.");
    // RSEARCH-release (D-526): the owner-approved find-me sentence, word for word at §05 placement.
    const findMe = "If you turn on “Let verified employees find me”, eligible verified employees can find the job-profile details you approve (role, level, experience, skills, location or remote preference, roles of interest and optional pitch, with job function and notice period used only for matching), excluding companies you select and employers linked to your verified work emails; you can turn discovery off at any time, search cards do not include your name, photo, email, current employer or resume, information you write may still identify you, and accepting an interest does not unlock your name or resume before that employee accepts your referral request.";
    expect(text).toContain(findMe);
    expect(screen.getByText(findMe)).toBeTruthy();
    expect(text).toContain("Last updated 18 Dec 2026");
    const nearMe = screen.getByText("If you tap Use my location, your device's approximate position (rounded to about 10 km) is sent once to pick the nearest city; it is not stored.");
    const providers = screen.getByText(/^Service providers process information to run skipwait\.me:/);
    expect(nearMe.compareDocumentPosition(providers) & Node.DOCUMENT_POSITION_FOLLOWING, "the find-me sentence follows the language/location paragraphs").toBeTruthy();
    expect(screen.getByText(findMe).compareDocumentPosition(providers) & Node.DOCUMENT_POSITION_FOLLOWING, "the find-me sentence precedes the provider paragraph").toBeTruthy();
  });

  it("explains private referral safeguards and links users to their account controls", () => {
    render(<TrustPrivacy />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Know your rights.");
    expect(screen.getByText("Privacy", { selector: "p" })).toBeTruthy();
    expect(screen.getByText(/A private handoff, not a public marketplace\./)).toBeTruthy();
    expect(screen.getByRole("heading", { name: "The short version" })).toBeTruthy();
    expect(screen.getByText(/Resumes and identities stay private/i)).toBeTruthy();
    expect(screen.getByRole("heading", { name: /Conversation opens after acceptance/i })).toBeTruthy();
    const controls = screen.getByRole("link", { name: "Open privacy controls" });
    expect(controls.getAttribute("href")).toBe("/settings");
    expect(controls.getAttribute("data-testid")).toBe("goal-button");
    expect(controls.classList.contains("border-g-ink")).toBe(true);
    expect(controls.hasAttribute("data-g-primary")).toBe(false);
    expect(controls.hasAttribute("type")).toBe(false);
    expect(controls.getAttribute("aria-disabled")).not.toBe("true");
    controls.focus();
    expect(document.activeElement).toBe(controls);
  });

  it("keeps every live disclosure as a numbered section and never ships the kit draft banner", () => {
    const { container } = render(<TrustPrivacy />);
    for (const text of [
      /visible only to verified employees at the company behind the role link/,
      /available only to you and the verified employee who accepts your request/,
      /message only after the Referrer accepts that specific request/,
      /Referral decisions never cost Referrers anything/,
      /referral content you submit \(job links, notes, resumes\)/,
      /does not store full card numbers/,
      /advertising storage is denied/,
      /Essential-only mode denies analytics storage/,
      /kept while your account is active/,
      /Requests are reviewed rather than silently deleting records/,
      /not a substitute for jurisdiction-specific legal notices/,
    ]) expect(screen.getByText(text)).toBeTruthy();
    expect(screen.getByText("Your language choice and, when you sign up, your browser's main language (for example Telugu), used only to decide which languages to offer and to count sign-ups by language.")).toBeTruthy();
    expect(screen.getByText("Your language and display choices are saved on this device.")).toBeTruthy();
    const anchors = Array.from(screen.getByRole("navigation", { name: "On this page" }).querySelectorAll("a"));
    expect(anchors).toHaveLength(9);
    for (const anchor of anchors) expect(container.querySelector(anchor.getAttribute("href") ?? "#missing")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Refunds & cancellation policy" }).getAttribute("href")).toBe("/refunds");
    expect(document.body.textContent).not.toMatch(/DRAFT FOR DESIGN|placeholder address/i);
  });
});
