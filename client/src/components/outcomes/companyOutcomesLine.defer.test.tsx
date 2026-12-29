// PERF-below-fold-reads (29 Dec 2026): the outcomes line is below the hero, so its read waits for the reader to
// approach. The property that must never break is the fallback: with no IntersectionObserver the line loads exactly
// as before, because the opposite failure is a section that is empty for good with no error anywhere.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const readCompanyOutcomes = vi.fn();
vi.mock("./outcomesApi", () => ({ readCompanyOutcomes: (slug: string) => readCompanyOutcomes(slug) }));
vi.mock("@shared/referralOutcomes", () => ({ REFERRAL_OUTCOMES_ENABLED: true }));

import { CompanyOutcomesLine } from "./CompanyOutcomesLine";

const ANSWER = { counts: [{ value: "interviewed", count: 3 }], asOf: "Dec 2026" };

function renderLine() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><CompanyOutcomesLine slug="stripe" companyName="Stripe" /></QueryClientProvider>);
}

class NeverObserver {
  static instances: NeverObserver[] = [];
  constructor(private callback: IntersectionObserverCallback) { NeverObserver.instances.push(this); }
  observe() { /* never reports */ }
  disconnect() {}
  unobserve() {}
  takeRecords(): IntersectionObserverEntry[] { return []; }
  get root() { return null; } get rootMargin() { return "200px"; } get thresholds() { return [0]; }
}

class ImmediateObserver extends NeverObserver {
  observe() {
    this.report();
  }
  report() { (this as unknown as { callback?: IntersectionObserverCallback }).callback; }
}

describe("CompanyOutcomesLine waits for the reader", () => {
  afterEach(() => { vi.unstubAllGlobals(); readCompanyOutcomes.mockReset(); NeverObserver.instances = []; });

  it("does not read until the observer reports", async () => {
    vi.stubGlobal("IntersectionObserver", NeverObserver as unknown as typeof IntersectionObserver);
    readCompanyOutcomes.mockResolvedValue(ANSWER);
    renderLine();
    await Promise.resolve();
    expect(readCompanyOutcomes).not.toHaveBeenCalled();
    expect(screen.queryByTestId("company-outcomes-line")).toBeNull();
  });

  it("reads once the section is in view", async () => {
    const observers: Array<(entries: Array<{ isIntersecting: boolean }>) => void> = [];
    vi.stubGlobal("IntersectionObserver", class {
      constructor(callback: (entries: Array<{ isIntersecting: boolean }>) => void) { observers.push(callback); }
      observe() { observers.forEach(cb => cb([{ isIntersecting: true }])); }
      disconnect() {}
      unobserve() {}
    } as unknown as typeof IntersectionObserver);
    readCompanyOutcomes.mockResolvedValue(ANSWER);
    renderLine();
    await waitFor(() => expect(readCompanyOutcomes).toHaveBeenCalledWith("stripe"));
    expect(await screen.findByTestId("company-outcomes-line")).toBeTruthy();
  });

  it("loads as before when IntersectionObserver is missing, so the line is never empty for good", async () => {
    vi.stubGlobal("IntersectionObserver", undefined);
    readCompanyOutcomes.mockResolvedValue(ANSWER);
    renderLine();
    await waitFor(() => expect(readCompanyOutcomes).toHaveBeenCalledWith("stripe"));
  });
});
