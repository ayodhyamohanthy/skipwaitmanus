// @vitest-environment jsdom
/*
 * The employer application's decision note is not private to the queue: the
 * employer reads it on their own /employer page
 * (client/src/pages/goal/employer/GoalEmployer.tsx, ApprovalNotice shows
 * account.decisionNote for pending, rejected, suspended and revoked). The record
 * page must say so where the administrator types it, instead of offering the
 * field as an internal audit note.
 */
import React from "react";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import GoalAdminApprovalRecord from "./GoalAdminApprovalRecord";

const { authState, route } = vi.hoisted(() => ({ authState: { isSignedIn: true, getToken: vi.fn().mockResolvedValue("admin-token") }, route: { kind: "employer_application", id: "901" } }));
vi.mock("@/_core/auth", () => ({ useAuth: () => ({ isLoaded: true, ...authState }), SignInButton: ({ children }: { children?: React.ReactNode }) => <>{children}</> }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useRoute: () => [true, { ...route }],
  useLocation: () => [`/admin/approvals/${route.kind}/${route.id}`, vi.fn()],
  useSearch: () => "",
}));

const employerItem = { kind: "employer_application", id: 901, status: "pending", companyDomain: "globex.example", createdAt: "2026-09-01T06:00:00.000Z", updatedAt: "2026-09-01T06:00:00.000Z", summary: "Globex employer access application", meta: { companyName: "Globex", billingEmail: "hiring@globex.example", duplicatePersonCount: 0, duplicateDomainCount: 2, evidenceVersion: "v3", reviewDueAt: "2026-09-02T06:00:00.000Z" } };
const requestItem = { kind: "referral_request", id: 501, status: "under_review", companyDomain: "acme.example", createdAt: "2026-09-01T09:00:00.000Z", updatedAt: "2026-09-01T09:05:00.000Z", summary: "Pitch", meta: { claimTime: "2026-09-01T09:05:00.000Z", waitingForCoverage: false, tokenCount: 1, creditReserved: true, seekerName: "Avery", referrerName: "Blake" } };

const reply = (body: unknown, status = 200) => ({ ok: status < 400, status, url: "http://localhost/api", json: async () => body });
const stub = (items: unknown[]) => {
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") return reply({ ok: true, status: "approved" });
    if (String(url).startsWith("/api/admin/activity")) return reply({ events: [] });
    if (String(url).startsWith("/api/admin/approval-queue")) return reply({ items });
    return reply({ error: "unexpected" }, 404);
  }));
};

const nextStep = () => screen.getByRole("region", { name: "Your next step" });
const noteField = () => screen.getByLabelText(/note/i) as HTMLTextAreaElement;

beforeEach(() => { authState.isSignedIn = true; route.kind = "employer_application"; route.id = "901"; });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("the employer application's decision note is labeled as read by the employer", () => {
  it("says the employer reads the note, and does not offer it as an internal audit note", async () => {
    stub([employerItem]);
    render(<GoalAdminApprovalRecord />);
    await screen.findByRole("heading", { level: 2, name: "Globex" });

    expect(noteField().labels?.[0]?.textContent ?? "").toMatch(/employer/i);
    expect(noteField().labels?.[0]?.textContent ?? "").toMatch(/reads|shown/i);
    expect(noteField().getAttribute("placeholder") ?? "").not.toMatch(/audit trail/i);
    expect(nextStep().textContent ?? "").toMatch(/employer/i);
  });

  it("leaves the other record kinds' internal audit note as it was", async () => {
    route.kind = "referral_request"; route.id = "501";
    stub([requestItem]);
    render(<GoalAdminApprovalRecord />);
    await screen.findByRole("heading", { level: 2, name: "Ref-1501" });

    expect(noteField().labels?.[0]?.textContent ?? "").toMatch(/recorded on the item/i);
    expect(noteField().getAttribute("placeholder") ?? "").toMatch(/audit trail/i);
    expect(within(nextStep()).queryByText(/employer/i)).toBeNull();
  });
});
