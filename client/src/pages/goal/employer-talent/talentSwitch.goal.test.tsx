// @vitest-environment jsdom
// D-048-K-employer-talent (D-332): /employer/talent always renders the released
// goal page. The kit body and its goalSurfaceOn("employer-talent") switch are
// gone, so no surface mock or flag value can bring the old page back.
import React from "react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import TalentDiscovery from "../../TalentDiscovery";

// A surface module that would answer "off" for every id: the retired wrapper
// must not ask it, so the goal page still renders.
const { asked } = vi.hoisted(() => ({ asked: [] as string[] }));
vi.mock("@/lib/goalSurfaces", () => ({ goalSurfaceOn: (id: string) => { asked.push(id); return false; } }));
vi.mock("@/components/AccountMenu", () => ({ AccountMenu: () => null }));
vi.mock("wouter", () => ({ Link: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>, useLocation: () => ["/employer/talent", vi.fn()] }));
vi.mock("sonner", () => ({ toast: vi.fn() }));

const stub = () => vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, headers: new Headers({ "content-type": "application/json" }), json: async () => ({ talent: [], account: null }) })));

beforeAll(async () => { await import("./GoalEmployerTalent"); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); asked.length = 0; });

describe("employer-talent retired public wrapper (D-048-K-employer-talent)", () => {
  it("renders the goal page unconditionally, even when every surface switch reads off", async () => {
    stub();
    const { container } = render(<TalentDiscovery />);
    expect(await screen.findByRole("heading", { level: 1, name: "Meet opt-in talent." }, { timeout: 15000 })).toBeTruthy();
    expect(container.querySelector("[data-goal-page='employer-talent']")).toBeTruthy();
    expect(container.querySelector("[data-skipwait-screen='talent-discovery']")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Talent discovery." })).toBeNull();
    expect(asked).toEqual([]);
  }, 20000);

  it("retains only its lazy goal wrapper", () => {
    const source = readFileSync(join(__dirname, "../..", "TalentDiscovery.tsx"), "utf8");
    expect(source).not.toMatch(/goalSurfaceOn|@\/lib\/goalSurfaces|@\/components\/|useEffect|useMemo|useState|readApiJson|\bfetch\(/);
    expect(source).not.toMatch(/UNLOCK_CREDIT_COST|type (?:TalentRow|UnlockedProfile)/);
    expect(source).not.toContain("Talent discovery.");
    expect(source).toContain("export default function TalentDiscovery()");
    expect(source).toContain(`const GoalEmployerTalent = lazy(() => import("./goal/employer-talent/GoalEmployerTalent"));`);
    expect(source).toContain("return <Suspense fallback={null}><GoalEmployerTalent /></Suspense>;");
  });
});
