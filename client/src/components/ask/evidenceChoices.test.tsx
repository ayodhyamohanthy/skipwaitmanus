// @vitest-environment jsdom
// VOUCH-ui (D-572 §3.4, §3.7): send-step evidence choices. Consent is off by
// default, only ticked employer ids and the boolean travel, the payload carries
// no raw email or resume text, and the switch hides the UI.
import React from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type * as VouchModule from "@shared/vouchEvidence";

const feature = vi.hoisted(() => ({ enabled: true }));
vi.mock("@shared/vouchEvidence", async importOriginal => {
  const actual = await importOriginal<typeof VouchModule>();
  return { ...actual, get VOUCH_EVIDENCE_ENABLED() { return feature.enabled; } };
});
vi.mock("wouter", () => ({ Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));

import { EvidenceChoices, type EvidenceChoicesState } from "./EvidenceChoices";
import { buildAskBody } from "@/pages/explore/askSend";
import { VOUCH_AI_CONSENT_LABEL, VOUCH_AI_CONSENT_NOTE, VOUCH_MAX_PAST_EMPLOYERS_PER_REQUEST } from "@shared/vouchEvidence";

const EMPLOYERS = [
  { id: 3, companyName: "Acme Corp", emailDomain: "acme.example", verifiedAt: "2026-12-01T10:00:00.000Z" },
  { id: 7, companyName: "Globex", emailDomain: "globex.example", verifiedAt: "2026-12-02T10:00:00.000Z" },
  { id: 9, companyName: "Initech", emailDomain: "initech.example", verifiedAt: "2026-12-03T10:00:00.000Z" },
  { id: 11, companyName: "Umbrella", emailDomain: "umbrella.example", verifiedAt: "2026-12-04T10:00:00.000Z" },
];

function state(over: Partial<EvidenceChoicesState> = {}): EvidenceChoicesState {
  return {
    state: "ready", employers: EMPLOYERS, selected: [], aiConsent: false, notice: "",
    toggleEmployer: vi.fn(), setAiConsent: vi.fn(), reload: vi.fn(), signIn: vi.fn(), ...over,
  };
}

afterEach(() => { cleanup(); feature.enabled = true; });

describe("EvidenceChoices (D-572)", () => {
  it("renders nothing while the switch is off", () => {
    feature.enabled = false;
    const { container } = render(<EvidenceChoices choices={state()} />);
    expect(container.firstChild).toBeNull();
  });

  it("lists verified employer options and leaves AI consent unchecked by default with its honest note", () => {
    render(<EvidenceChoices choices={state()} />);
    const group = screen.getByRole("group", { name: "Evidence for referrers" });
    expect(within(group).getByText("Acme Corp")).toBeTruthy();
    expect(within(group).getByText(/acme\.example · 2026-12-01/)).toBeTruthy();
    expect(group.textContent).toContain("0 of 3 selected");
    const consent = screen.getByRole("checkbox", { name: VOUCH_AI_CONSENT_LABEL });
    expect((consent as HTMLInputElement).checked).toBe(false);
    expect(screen.getByText(VOUCH_AI_CONSENT_NOTE)).toBeTruthy();
    expect(group.textContent ?? "").not.toMatch(/score|rank|verdict|recommendation|guarantee|promise|worked at|verified employment/i);
  });

  it("reports toggles and consent changes through the composer state", () => {
    const choices = state();
    render(<EvidenceChoices choices={choices} />);
    fireEvent.click(screen.getByRole("checkbox", { name: /Acme Corp/ }));
    expect(choices.toggleEmployer).toHaveBeenCalledWith(3);
    fireEvent.click(screen.getByRole("checkbox", { name: VOUCH_AI_CONSENT_LABEL }));
    expect(choices.setAiConsent).toHaveBeenCalledWith(true);
  });

  it("shows the selection cap notice, loading, failed retry, offline and empty states", () => {
    render(<EvidenceChoices choices={state({ selected: [3, 7, 9], notice: "You can share at most 3 verified past employers with one request." })} />);
    expect(screen.getByText("3 of 3 selected")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain(`at most ${VOUCH_MAX_PAST_EMPLOYERS_PER_REQUEST}`);
    cleanup();
    const reload = vi.fn();
    render(<EvidenceChoices choices={state({ state: "loading" })} />);
    expect(screen.getByText("Loading your verified employers…")).toBeTruthy();
    cleanup();
    render(<EvidenceChoices choices={state({ state: "failed", reload })} />);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(reload).toHaveBeenCalledTimes(1);
    cleanup();
    render(<EvidenceChoices choices={state({ state: "offline" })} />);
    expect(screen.getByRole("status").textContent).toMatch(/offline/i);
    cleanup();
    render(<EvidenceChoices choices={state({ employers: [] })} />);
    expect(screen.getByText(/No verified past employers yet/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Add one in Settings" }).getAttribute("href")).toBe("/settings?section=account");
  });

  it("shows an honest sign-in line for a signed-out visitor instead of the endless loading spinner", () => {
    const signIn = vi.fn();
    render(<EvidenceChoices choices={state({ state: "signed-out", signIn })} />);
    const group = screen.getByRole("group", { name: "Evidence for referrers" });
    expect(group.textContent).toContain("Sign in to add verified past employers and share them with a request.");
    expect(group.textContent).not.toContain("Loading your verified employers…");
    expect(group.textContent).not.toContain("No verified past employers yet");
    expect(within(group).queryByText(/acme\.example · 2026-12-01/)).toBeNull();
    fireEvent.click(within(group).getByRole("button", { name: "Sign in" }));
    expect(signIn).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("checkbox", { name: VOUCH_AI_CONSENT_LABEL })).toBeTruthy();
  });

  it("gives the Sign in, Try again and Add one in Settings actions a 44px phone hit area (ASK-touch-targets)", () => {
    render(<EvidenceChoices choices={state({ state: "signed-out" })} />);
    expect(screen.getByRole("button", { name: "Sign in" }).className).toContain("g-hit");
    cleanup();
    render(<EvidenceChoices choices={state({ state: "failed" })} />);
    expect(screen.getByRole("button", { name: "Try again" }).className).toContain("g-hit");
    cleanup();
    render(<EvidenceChoices choices={state({ employers: [] })} />);
    expect(screen.getByRole("link", { name: "Add one in Settings" }).className).toContain("g-hit");
  });

  it("sends only ticked ids and the consent boolean in the ask body, and omits evidence when none was chosen", () => {
    const base = { targetRoleUrl: "https://acme.example/jobs/1", reasons: ["One result"], resumeId: 44, companySlug: "acme", fastTrack: {}, confirmedCompanyDomain: undefined } as const;
    expect(buildAskBody({ ...base, evidence: { pastEmployerIds: [3, 7], aiBriefConsent: true } })).toEqual({
      targetRoleUrl: "https://acme.example/jobs/1",
      attachmentIds: [44],
      candidateMessage: "One result",
      companySlug: "acme",
      evidence: { pastEmployerIds: [3, 7], aiBriefConsent: true },
    });
    const none = buildAskBody(base);
    expect(none).not.toHaveProperty("evidence");
    const body = buildAskBody({ ...base, evidence: { pastEmployerIds: [3, 3, 7], aiBriefConsent: false } });
    expect(body.evidence).toEqual({ pastEmployerIds: [3, 7], aiBriefConsent: false });
    expect(JSON.stringify(body)).not.toMatch(/@acme\.example|resume text|password/i);
  });
});
