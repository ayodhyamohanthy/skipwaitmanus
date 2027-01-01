// @vitest-environment jsdom
// REFER-email-review-consent-band (D-100000000000000000000000000000000000000000): the private review email
// page /email-review/:linkToken pays the consent band on its decision block, like the claimed review, the
// queue and the conversation accept surfaces (D-1331, D-1304, D-700000000000), so a first-visit phone's
// pinned CookieConsent card never covers the vouch choice, the ethics tick, Accept & connect or a decline.
import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NoShowBanContext } from "@/lib/noShowBan";
import { VOUCH_QUESTION } from "@shared/referralVouch";
import EmailReviewAction from "../../EmailReviewAction";

const { authState, go } = vi.hoisted(() => ({ authState: { isSignedIn: true, isLoaded: true }, go: vi.fn() }));
const getToken = vi.fn().mockResolvedValue("test-token");
vi.mock("@/_core/auth", () => ({ useAuth: () => ({ isSignedIn: authState.isSignedIn, isLoaded: authState.isLoaded, getToken }) }));
vi.mock("@/lib/sentry", async () => {
  const actual = await vi.importActual<typeof import("@/lib/sentry")>("@/lib/sentry");
  return { ...actual, captureClientError: vi.fn() };
});
vi.mock("wouter", () => ({
  Link: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
  useLocation: () => ["/email-review/tok-1", go],
  useRoute: () => [true, { linkToken: "tok-1" }],
}));

const ok = (json: unknown) => ({ ok: true, status: 200, json: async () => json });
const ASK = { roleTitle: "Product Designer", companyDomain: "acme.com", note: "I led two launches.", lockedFileCount: 2, targetRoleUrl: "https://careers.acme.com/jobs/design" };
const RULES = { rules: [{ kind: "check", text: "Meet every must-have in the job post" }], ruleAnswers: [{ kind: "check", met: true }], rulesStillMatch: true };
const EVIDENCE = { requestId: 601, pinnedWork: [], pastEmployers: [], aiBrief: { state: "not_requested" } };

const BAND_BOTTOM = "pb-[var(--sw-consent-height,0px)]";
const BAND_SCROLL = "scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]";

beforeEach(() => {
  authState.isSignedIn = true;
  authState.isLoaded = true;
  go.mockClear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  getToken.mockClear();
  go.mockClear();
});

describe("consent band on the private review email page", () => {
  it("pays the consent band under the decision block and on its controls", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request) => {
      if (String(url).includes("/evidence")) return ok(EVIDENCE);
      return ok({ review: { ready: true, requestId: 601, ask: ASK, rules: RULES } });
    }));
    render(<NoShowBanContext.Provider value={true}><EmailReviewAction /></NoShowBanContext.Provider>);
    const accept = await screen.findByRole("button", { name: "Accept & connect" });

    const block = screen.getByTestId("email-review-decision");
    expect(block.className).toContain(BAND_BOTTOM);
    expect(block.contains(accept)).toBe(true);

    const vouch = screen.getByRole("group", { name: VOUCH_QUESTION });
    expect(vouch.className).toContain(BAND_SCROLL);
    // The focusable radio inputs carry the scroll margin themselves: scroll-margin does not inherit from the
    // fieldset or the label, so a focused radio or tick would stay under the card without it.
    expect(vouch.className).toContain(`[&_input]:${BAND_SCROLL}`);

    const ethicsInput = screen.getByRole("checkbox");
    expect(ethicsInput.className).toContain(BAND_SCROLL);
    const ethics = ethicsInput.closest("label");
    expect(ethics?.className).toContain(BAND_SCROLL);

    expect(accept.className).toContain(BAND_SCROLL);

    for (const name of ["Decline - role not a fit", "Decline - can’t support", "Decline - not now"]) {
      expect(screen.getByRole("button", { name }).className).toContain(BAND_SCROLL);
    }

    // Rule-named declines come from the shared PostRulesDeclineChoices; the wrapper gives their buttons the band.
    const rules = screen.getByTestId("post-rules-decline");
    expect(rules.parentElement?.className).toContain(`[&_button]:${BAND_SCROLL}`);
  });
});
