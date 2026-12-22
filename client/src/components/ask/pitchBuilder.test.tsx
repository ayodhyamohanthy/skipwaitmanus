// @vitest-environment jsdom
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as GoalComponents from "@/components/goal";
import type { WhyMeReasons } from "@shared/whyMe";

const pitchFeature = vi.hoisted(() => ({ enabled: true }));
vi.mock("@shared/pitchBuilder", async importOriginal => {
  const actual = await importOriginal<typeof import("@shared/pitchBuilder")>();
  return { ...actual, get PITCH_BUILDER_ENABLED() { return pitchFeature.enabled; } };
});
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: true, userId: "user-7", getToken: async () => "test-token" }),
  useUser: () => ({ user: { fullName: "Ada Byron", primaryEmailAddress: { emailAddress: "ada@example.com" }, emailAddresses: [] } }),
  SignInButton: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/ask", vi.fn()],
  useSearch: () => "",
  useRoute: () => [true, {}],
}));
vi.mock("@/components/goal", async importOriginal => {
  const actual = await importOriginal<typeof GoalComponents>();
  return { ...actual, GoalAppShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main> };
});
vi.mock("@/lib/clarity", () => ({ trackClarityEvent: vi.fn(), isClarityActive: () => false }));

import { PitchBuilder, type PitchBuilderProps } from "./PitchBuilder";
import Ask from "@/pages/Ask";
import { AskDrawer, type AskDrawerProps } from "@/pages/explore/AskDrawer";

const reasons = (value: WhyMeReasons = ["", "", ""]) => value;
function renderBuilder(overrides: Partial<PitchBuilderProps> = {}) {
  const onReasonChange = vi.fn();
  const view = render(<PitchBuilder reasons={reasons()} onReasonChange={onReasonChange} companyName="Acme" roleTitle="Platform Engineer" {...overrides} />);
  return { ...view, onReasonChange };
}

beforeEach(() => {
  pitchFeature.enabled = true;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const path = String(input);
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    if (path === "/api/companies") return json({ companies: [], openCount: 0 });
    if (path.startsWith("/api/credits/summary")) return json({ summary: { totalAvailable: 4 } });
    if (path === "/api/profile/setup") return json({ goal: "Actively looking", roles: [], level: "", links: [], city: "", countries: "", remote: true, visa: "No sponsorship needed", resume: { id: 77, fileName: "ada-resume.pdf" } });
    if (path === "/api/ask-drafts") return json({ draft: null });
    return json({}, 404);
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("PitchBuilder (D-476, D-477)", () => {
  it("is hidden behind the shared switch until enabled", () => {
    pitchFeature.enabled = false;
    const { container, rerender, onReasonChange } = renderBuilder({ enabled: undefined });
    expect(container.querySelector("[data-testid='pitch-builder']")).toBeNull();
    pitchFeature.enabled = true;
    rerender(<PitchBuilder reasons={reasons()} onReasonChange={onReasonChange} enabled={undefined} />);
    expect(screen.getByTestId("pitch-builder")).toBeTruthy();
  });

  it("shows the deterministic readiness meter and Zero-begging check badge with a toggleable three-slot builder", () => {
    const { container } = renderBuilder({ reasons: reasons([
      "Built payment reconciliation services processing 4M events at 99.98% SLA.",
      "Cut p99 latency 40% across two regions.",
      "Why this team: the reliability problem.",
    ]) });
    const section = screen.getByTestId("pitch-builder");
    expect(section.textContent).toContain("Peer-level readiness: 3/3 strong signals");
    expect(section.textContent).toContain("Zero-begging check");
    // The meter announces politely without taking the page's one status role from the sent confirmation.
    expect(section.querySelector('[role="status"]')).toBeNull();
    expect(section.querySelector('[aria-live="polite"]')?.textContent).toContain("Peer-level readiness");
    expect(section.querySelector("[data-g-primary]")).toBeNull();
    expect(container.querySelectorAll("[data-g-primary]")).toHaveLength(0);
    const toggle = within(section).getByRole("button", { name: "Open pitch builder" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(within(section).queryByLabelText("Relevant shipped work")).toBeNull();
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(within(section).getByLabelText("Relevant shipped work")).toBeTruthy();
    expect(within(section).getByLabelText("Measurable scope or scale")).toBeTruthy();
    expect(within(section).getByLabelText("Why this exact team or role")).toBeTruthy();
  });

  it("updates readiness live and shows calm-phrasing hints without rewriting the seeker's reasons", () => {
    const { rerender, onReasonChange } = renderBuilder({ reasons: reasons([
      "Dear sir, I am desperately looking for any role available.",
      "",
      "",
    ]) });
    const section = screen.getByTestId("pitch-builder");
    expect(section.textContent).toContain("Peer-level readiness: 2/3 strong signals");
    expect(section.textContent).toContain("Replace formal pleading with calm peer-level language");
    expect(section.textContent).toContain("Name the exact role and problem space");
    expect(onReasonChange).not.toHaveBeenCalled();
    rerender(<PitchBuilder reasons={reasons([
      "Built payment reconciliation services processing 4M events at 99.98% SLA.",
      "Cut p99 latency 40%.",
      "Why this team: the reliability problem.",
    ])} onReasonChange={onReasonChange} enabled />);
    expect(screen.getByTestId("pitch-builder").textContent).toContain("Peer-level readiness: 3/3 strong signals");
    expect(screen.getByTestId("pitch-builder").textContent).not.toContain("Replace formal pleading");
  });

  it("applies the three slots only on the explicit Apply tap and never overwrites an empty slot's existing reason", () => {
    const { onReasonChange } = renderBuilder({ reasons: reasons(["Keep this reason.", "", ""]) });
    const section = screen.getByTestId("pitch-builder");
    fireEvent.click(within(section).getByRole("button", { name: "Open pitch builder" }));
    const work = within(section).getByLabelText("Relevant shipped work");
    const impact = within(section).getByLabelText("Measurable scope or scale");
    const team = within(section).getByLabelText("Why this exact team or role");
    expect(work.getAttribute("maxlength")).toBe("140");
    expect(impact.getAttribute("maxlength")).toBe("140");
    expect(team.getAttribute("maxlength")).toBe("140");
    fireEvent.change(work, { target: { value: "TypeScript billing pipelines" } });
    fireEvent.change(impact, { target: { value: "sub-50ms p99 across 2M requests" } });
    expect(onReasonChange).not.toHaveBeenCalled();
    expect(section.textContent).toContain("I have built and shipped TypeScript billing pipelines");
    expect(section.textContent).toContain("Acme's stack");
    fireEvent.click(within(section).getByRole("button", { name: "Apply to my reasons" }));
    expect(onReasonChange.mock.calls).toEqual([
      [0, "TypeScript billing pipelines"],
      [1, "sub-50ms p99 across 2M requests"],
    ]);
  });

  it("rejects HTML/control text in a slot non-destructively and keeps the apply action inert", () => {
    const { onReasonChange } = renderBuilder();
    const section = screen.getByTestId("pitch-builder");
    fireEvent.click(within(section).getByRole("button", { name: "Open pitch builder" }));
    const work = within(section).getByLabelText("Relevant shipped work");
    fireEvent.change(work, { target: { value: "<script>alert(1)</script>" } });
    expect(within(section).getByRole("alert").textContent).toContain("Use plain text without HTML tags or control characters");
    expect(section.textContent).not.toContain("Peer brief preview");
    const apply = within(section).getByRole("button", { name: "Apply to my reasons" });
    expect(apply.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(apply);
    expect(onReasonChange).not.toHaveBeenCalled();
  });
});

describe("PitchBuilder mounts in both ask surfaces", () => {
  it("renders inside the /ask composer form beside the Why me reasons", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    render(<QueryClientProvider client={client}><Ask /></QueryClientProvider>);
    const builder = await screen.findByTestId("pitch-builder");
    expect(within(builder).getByRole("button", { name: "Open pitch builder" })).toBeTruthy();
    expect(builder.textContent).toContain("Peer-level readiness:");
    expect(document.querySelectorAll("[data-g-primary]")).toHaveLength(1);
  });

  it("renders inside the /explore AskDrawer form beside the Why me reasons", () => {
    const props: AskDrawerProps = {
      open: true, onOpenChange: vi.fn(), company: null, context: null, signedIn: true,
      url: "", onUrlChange: vi.fn(), onUrlBlur: vi.fn(), hint: null, resume: null, onPickResume: vi.fn(),
      resumeError: "", reasons: ["Built payment reconciliation services processing 4M events at 99.98% SLA.", "", ""],
      onReasonChange: vi.fn(), reasonsError: "",
      work: { pieces: [], state: "ready", selected: [], limit: 3, notice: "", reload: vi.fn(), toggle: vi.fn() },
      watch: null,
      cost: { line: "Uses 1 referral from your plan.", detail: "Nothing is used until a verified employee can see it.", blockedReason: null },
      topUp: null, sendLabel: "Send referral request", sendBusyLabel: "Sending your referral request…", sending: false,
      onSend: vi.fn(), onSaveDraft: null, draftState: "idle", error: null, sent: null, onAnother: vi.fn(),
    };
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><AskDrawer {...props} /></QueryClientProvider>);
    const builder = screen.getByTestId("pitch-builder");
    expect(within(builder).getByRole("button", { name: "Open pitch builder" })).toBeTruthy();
    expect(builder.textContent).toContain("Peer-level readiness:");
  });
});
