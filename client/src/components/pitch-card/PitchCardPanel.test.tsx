// @vitest-environment jsdom
// PITCH-card (D-556): the pitch card editor's prefill, validation, device save, request
// prefill, copy, remove and loading/error/offline states.
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PITCH_CARD_STORAGE_KEY, buildPitchCard, parsePitchCardStore } from "@shared/pitchCard";
import { PitchCardPanel } from "./PitchCardPanel";
import { pitchCardFormError, pitchCardFormFromCard, pitchCardFormToDraft, splitPitchCardList } from "./pitchCardForm";

const auth = vi.hoisted(() => ({ getToken: vi.fn() }));
vi.mock("@/_core/auth", () => ({ useAuth: () => ({ getToken: auth.getToken }) }));

const PREFILL = { prefill: { skills: ["TypeScript", "Go"], currentCompany: "Acme", targetRoles: ["Product Manager"], location: "Pune" } };
const EMPTY_PREFILL = { prefill: { skills: [], currentCompany: null, targetRoles: [], location: null } };

function stubFetch(payload: unknown = EMPTY_PREFILL, ok = true, status = 200) {
  const fetchMock = vi.fn(async () => ({ ok, status, json: async () => payload }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const card = (over: Record<string, unknown> = {}) => buildPitchCard({
  targetRole: "Senior Backend Engineer",
  skills: ["TypeScript", "Go"],
  currentCompany: "Acme",
  targetRoles: ["Senior Backend Engineer", "Staff Engineer"],
  location: "Bengaluru",
  noticePeriodDays: 30,
  brief: {
    shippedWork: "billing pipelines and reconciliation services",
    measurableImpact: "4M daily events at 99.98% SLA",
    whyThisTeam: "I want to work on the cloud platform's reliability push.",
  },
  ...over,
}, "2026-12-18T10:00:00.000Z");

const openPanel = () => fireEvent.click(screen.getByRole("button", { name: "Open pitch card" }));

function fill(mutate: (set: (label: string, value: string) => void) => void) {
  const set = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
  mutate(set);
}

function fillCompleteCard() {
  fill(set => {
    set("Current company", "Acme");
    set("Skills", "TypeScript, Go");
    set("Location", "Bengaluru");
    set("Notice period (days)", "30");
    set("Relevant shipped work", "billing pipelines and reconciliation services");
    set("Measurable scope or scale", "4M daily events at 99.98% SLA");
    set("Why this exact team or role", "I want to work on the cloud platform's reliability push.");
  });
}

function stubPendingFetch() {
  let resolveFetch: ((value: unknown) => void) | undefined;
  const fetchMock = vi.fn(() => new Promise(r => { resolveFetch = r; }));
  vi.stubGlobal("fetch", fetchMock);
  return { fetchMock, resolve: (value: unknown) => { if (!resolveFetch) throw new Error("fetch was not called yet"); resolveFetch(value); } };
}

beforeEach(() => {
  localStorage.clear();
  Object.defineProperty(window.navigator, "onLine", { configurable: true, value: true });
  Object.defineProperty(window.navigator, "clipboard", { configurable: true, value: { writeText: vi.fn(async () => undefined) } });
  auth.getToken.mockResolvedValue("test-token");
  stubFetch();
});

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("pitchCardForm helpers", () => {
  it("splits lists, maps blanks to null and refuses a non-numeric notice period", () => {
    expect(splitPitchCardList("TypeScript, Go; SQL\nRust")).toEqual(["TypeScript", "Go", "SQL", "Rust"]);
    const draft = pitchCardFormToDraft({
      targetRole: " Engineer ", skills: "Go, SQL", currentCompany: " ", targetRoles: "", location: "", noticePeriod: "abc",
      shippedWork: "a", measurableImpact: "b", whyThisTeam: "c",
    });
    expect(draft).toMatchObject({ targetRole: "Engineer", skills: ["Go", "SQL"], currentCompany: null, targetRoles: [], location: null });
    expect(Number.isNaN(draft.noticePeriodDays)).toBe(true);
    expect(pitchCardFormError({ ...pitchCardFormFromCard(card()) })).toBe("");
  });

  it("names the field that is missing", () => {
    expect(pitchCardFormError({ ...pitchCardFormFromCard(card()), shippedWork: " " })).toBe("Relevant shipped work: Fill this in");
    expect(pitchCardFormError({ ...pitchCardFormFromCard(card()), noticePeriod: "thirty" })).toContain("Notice period:");
  });
});

describe("PitchCardPanel", () => {
  it("sends the page's session token when given one and opens the editor on an explicit tap", async () => {
    const fetchMock = stubFetch();
    render(<PitchCardPanel getToken={auth.getToken} roleTitle="Senior Backend Engineer" onReasonChange={vi.fn()} />);
    expect(screen.getByText("Referral pitch card")).toBeTruthy();
    expect(screen.queryByLabelText("Target role")).toBeNull();
    openPanel();
    expect((screen.getByLabelText("Target role") as HTMLInputElement).value).toBe("Senior Backend Engineer");
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.credentials).toBe("include");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer test-token");
  });

  it("starts collapsed and opens the editor on an explicit tap", () => {
    render(<PitchCardPanel getToken={auth.getToken} roleTitle="Senior Backend Engineer" onReasonChange={vi.fn()} />);
    expect(screen.getByText("Referral pitch card")).toBeTruthy();
    expect(screen.queryByLabelText("Target role")).toBeNull();
    openPanel();
    expect((screen.getByLabelText("Target role") as HTMLInputElement).value).toBe("Senior Backend Engineer");
  });

  it("prefills empty facts from the signed-in account's real profile and never overwrites an edit", async () => {
    stubFetch(PREFILL);
    render(<PitchCardPanel getToken={auth.getToken} roleTitle="Senior Backend Engineer" onReasonChange={vi.fn()} />);
    openPanel();
    expect((await screen.findByDisplayValue("TypeScript, Go")).getAttribute("id")).toBeTruthy();
    expect((screen.getByLabelText("Current company") as HTMLInputElement).value).toBe("Acme");
    expect((screen.getByLabelText("Target roles") as HTMLInputElement).value).toBe("Product Manager");
    expect((screen.getByLabelText("Location") as HTMLInputElement).value).toBe("Pune");
    expect((screen.getByLabelText("Target role") as HTMLInputElement).value).toBe("Senior Backend Engineer");
    // An edit made before the prefill arrives stays exactly as typed.
    cleanup();
    localStorage.clear();
    const pending = stubPendingFetch();
    render(<PitchCardPanel getToken={auth.getToken} roleTitle="Senior Backend Engineer" onReasonChange={vi.fn()} />);
    openPanel();
    await waitFor(() => expect(pending.fetchMock).toHaveBeenCalled());
    fill(set => set("Location", "Mysuru"));
    pending.resolve({ ok: true, status: 200, json: async () => PREFILL });
    await waitFor(() => expect((screen.getByLabelText("Skills") as HTMLInputElement).value).toBe("TypeScript, Go"));
    expect((screen.getByLabelText("Location") as HTMLInputElement).value).toBe("Mysuru");
  });

  it("refuses to save an incomplete card and names what is missing", async () => {
    render(<PitchCardPanel getToken={auth.getToken} roleTitle="Senior Backend Engineer" onReasonChange={vi.fn()} />);
    openPanel();
    await waitFor(() => expect((screen.getByLabelText("Target role") as HTMLInputElement).value).toBe("Senior Backend Engineer"));
    fireEvent.click(screen.getByRole("button", { name: "Save card" }));
    expect(screen.getByRole("alert").textContent).toContain("Relevant shipped work: Fill this in");
    expect(localStorage.getItem(PITCH_CARD_STORAGE_KEY)).toBeNull();
  });

  it("saves a complete card on this device, lists it and shows the forwardable text", async () => {
    render(<PitchCardPanel getToken={auth.getToken} roleTitle="Senior Backend Engineer" onReasonChange={vi.fn()} />);
    openPanel();
    fillCompleteCard();
    fireEvent.click(screen.getByRole("button", { name: "Save card" }));
    expect((await screen.findByText("Pitch card saved on this device.")).getAttribute("role")).toBe("status");
    const stored = parsePitchCardStore(localStorage.getItem(PITCH_CARD_STORAGE_KEY));
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ targetRole: "Senior Backend Engineer", skills: ["TypeScript", "Go"], noticePeriodDays: 30 });
    const picker = screen.getByLabelText("Saved cards on this device") as HTMLSelectElement;
    expect(picker.value).toBe("Senior Backend Engineer");
    const preview = (screen.getByLabelText("Card text to forward") as HTMLTextAreaElement).value;
    expect(preview).toContain("Referral card: Senior Backend Engineer");
    expect(preview).toContain("Brief: I have built and shipped billing pipelines and reconciliation services, delivering 4M daily events at 99.98% SLA. I want to work on the cloud platform's reliability push.");
    expect(screen.getByRole("button", { name: "Remove saved card" })).toBeTruthy();
  });

  it("reopens a card saved for the same role without asking again", () => {
    localStorage.setItem(PITCH_CARD_STORAGE_KEY, JSON.stringify({ version: 1, cards: [card()] }));
    render(<PitchCardPanel getToken={auth.getToken} roleTitle="senior backend engineer" onReasonChange={vi.fn()} />);
    openPanel();
    expect((screen.getByLabelText("Current company") as HTMLInputElement).value).toBe("Acme");
    expect((screen.getByLabelText("Saved cards on this device") as HTMLSelectElement).value).toBe("Senior Backend Engineer");
  });

  it("fills the request form's three reasons from the card, clipped to 140 characters", async () => {
    const onReasonChange = vi.fn();
    const longShipped = `Shipped ${"x".repeat(160)}`;
    localStorage.setItem(PITCH_CARD_STORAGE_KEY, JSON.stringify({ version: 1, cards: [card({ brief: { shippedWork: longShipped, measurableImpact: "Cut latency 40% across three services", whyThisTeam: "The platform team's reliability work is the problem I want." } })] }));
    render(<PitchCardPanel getToken={auth.getToken} roleTitle="Senior Backend Engineer" onReasonChange={onReasonChange} />);
    openPanel();
    fireEvent.click(screen.getByRole("button", { name: "Use in this request" }));
    expect(onReasonChange).toHaveBeenCalledTimes(3);
    const calls = onReasonChange.mock.calls as Array<[number, string]>;
    expect(calls.map(([index]) => index)).toEqual([0, 1, 2]);
    for (const [, value] of calls) expect(value.length).toBeLessThanOrEqual(140);
    expect(calls[1]![1]).toBe("Cut latency 40% across three services");
    expect(calls[2]![1]).toBe("The platform team's reliability work is the problem I want.");
    expect(longShipped.startsWith(calls[0]![1])).toBe(true);
    expect((await screen.findByText("Pitch card filled into your three reasons above. Edit them as you like.")).getAttribute("role")).toBe("status");
  });

  it("copies the card text and says plainly when copy is unavailable", async () => {
    localStorage.setItem(PITCH_CARD_STORAGE_KEY, JSON.stringify({ version: 1, cards: [card()] }));
    render(<PitchCardPanel getToken={auth.getToken} roleTitle="Senior Backend Engineer" onReasonChange={vi.fn()} />);
    openPanel();
    fireEvent.click(screen.getByRole("button", { name: "Copy card" }));
    expect(await screen.findByText("Pitch card copied.")).toBeTruthy();
    expect(window.navigator.clipboard.writeText).toHaveBeenCalledWith(expect.stringContaining("Referral card: Senior Backend Engineer"));

    Object.defineProperty(window.navigator, "clipboard", { configurable: true, value: { writeText: vi.fn(async () => { throw new Error("denied"); }) } });
    fireEvent.click(screen.getByRole("button", { name: "Copy card" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Copy is not available in this browser. Select the card text and copy it.");
  });

  it("removes a saved card from this device", async () => {
    localStorage.setItem(PITCH_CARD_STORAGE_KEY, JSON.stringify({ version: 1, cards: [card()] }));
    render(<PitchCardPanel getToken={auth.getToken} roleTitle="Senior Backend Engineer" onReasonChange={vi.fn()} />);
    openPanel();
    fireEvent.click(screen.getByRole("button", { name: "Remove saved card" }));
    expect(await screen.findByText("Saved pitch card removed from this device.")).toBeTruthy();
    expect(parsePitchCardStore(localStorage.getItem(PITCH_CARD_STORAGE_KEY))).toEqual([]);
    expect(screen.queryByRole("button", { name: "Remove saved card" })).toBeNull();
  });

  it("switches between saved cards and a new card", async () => {
    const second = card({ targetRole: "Staff Engineer", location: "Remote", currentCompany: null });
    localStorage.setItem(PITCH_CARD_STORAGE_KEY, JSON.stringify({ version: 1, cards: [card(), second] }));
    render(<PitchCardPanel getToken={auth.getToken} roleTitle="Senior Backend Engineer" onReasonChange={vi.fn()} />);
    openPanel();
    const picker = screen.getByLabelText("Saved cards on this device") as HTMLSelectElement;
    fireEvent.change(picker, { target: { value: "Staff Engineer" } });
    expect((screen.getByLabelText("Target role") as HTMLInputElement).value).toBe("Staff Engineer");
    expect((screen.getByLabelText("Location") as HTMLInputElement).value).toBe("Remote");
    expect((screen.getByLabelText("Current company") as HTMLInputElement).value).toBe("");
    fireEvent.change(picker, { target: { value: "" } });
    expect((screen.getByLabelText("Target role") as HTMLInputElement).value).toBe("Senior Backend Engineer");
    expect((screen.getByLabelText("Location") as HTMLInputElement).value).toBe("");
  });

  it("shows a loading line, an honest prefill error and an offline line; the card still works", async () => {
    const pending = stubPendingFetch();
    render(<PitchCardPanel getToken={auth.getToken} roleTitle="Senior Backend Engineer" onReasonChange={vi.fn()} />);
    openPanel();
    expect(screen.getByText("Loading your profile details…")).toBeTruthy();
    await waitFor(() => expect(pending.fetchMock).toHaveBeenCalled());
    pending.resolve({ ok: false, status: 500, json: async () => ({ error: "boom" }) });
    expect(await screen.findByText("We couldn't load your profile details. Fill the card in yourself.")).toBeTruthy();
    expect(screen.getByLabelText("Target role")).toBeTruthy();
    cleanup();

    Object.defineProperty(window.navigator, "onLine", { configurable: true, value: false });
    stubFetch();
    render(<PitchCardPanel getToken={auth.getToken} roleTitle="Senior Backend Engineer" onReasonChange={vi.fn()} />);
    expect(screen.getByText("You're offline. You can still edit and save your card on this device.")).toBeTruthy();
    openPanel();
    fillCompleteCard();
    fireEvent.click(screen.getByRole("button", { name: "Save card" }));
    expect(await screen.findByText("Pitch card saved on this device.")).toBeTruthy();
  });

  it("skips the profile read while signed out and says so when storage refuses the write", async () => {
    const fetchMock = stubFetch();
    render(<PitchCardPanel getToken={auth.getToken} signedIn={false} roleTitle="Senior Backend Engineer" onReasonChange={vi.fn()} />);
    openPanel();
    expect(fetchMock).not.toHaveBeenCalled();
    fillCompleteCard();
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("quota"); });
    fireEvent.click(screen.getByRole("button", { name: "Save card" }));
    expect((await screen.findByRole("alert")).textContent).toBe("This browser could not save your card. Check private browsing or storage settings and try again.");
    setItem.mockRestore();
  });
});
