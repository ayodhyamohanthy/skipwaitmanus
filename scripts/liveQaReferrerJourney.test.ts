// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  JOURNEY_NOTE, JOURNEY_WIDTHS, PASS_REASON_LABEL, captureName, exitCodeOf, isAllowedReferrerWrite, journeyCleanup,
  markdownOf, ownLinkPrivacyProblems, requestLinkSelector, stepOf,
} from "./liveQaReferrerJourney.mjs";
import { planIssueActions } from "./qa-file-bugs.mjs";
import { createJourneyRequest, runReferrerJourney } from "./live-qa-referrer-journey.mjs";

describe("referrer journey widths and names", () => {
  it("drives the three widths the proof asks for, phones first", () => {
    expect(JOURNEY_WIDTHS.map(viewport => viewport.width)).toEqual([320, 390, 1280]);
  });

  it("names captures and ARIA snapshots by step and width, never by request id", () => {
    expect(captureName("accept-confirm", 390)).toBe("accept-confirm-390.png");
    expect(captureName("accept-confirm", 390, "yml")).toBe("accept-confirm-390.yml");
    expect(() => captureName("../escape", 390)).toThrow();
    expect(() => captureName("accept", 391)).toThrow();
  });

  it("opens only this run's request from the inbox, by exact href", () => {
    expect(requestLinkSelector(42)).toBe('a[href="/conversation/42?from=inbox"] >> nth=0');
    for (const bad of [0, -1, 1.5, Number.NaN]) expect(() => requestLinkSelector(bad)).toThrow();
  });

  it("passes with the most neutral reason, which closes the request instead of asking the seeker for more", () => {
    expect(PASS_REASON_LABEL).toBe("Prefer not to say");
  });
});

describe("what the referrer page may write", () => {
  it("allows exactly the journey's decisions and settings", () => {
    expect(isAllowedReferrerWrite("POST", "/api/company-referrals/42/one-click-review")).toBe(true);
    expect(isAllowedReferrerWrite("POST", "/api/company-referrals/42/step-back")).toBe(true);
    expect(isAllowedReferrerWrite("PUT", "/api/referrer-preferences")).toBe(true);
    expect(isAllowedReferrerWrite("POST", "/api/referrer-fast-track/me/deactivate")).toBe(true);
    expect(isAllowedReferrerWrite("POST", "/api/referrer-fast-track/me/resume")).toBe(true);
  });

  it("never lets Mark as referred, messages, screen names, payments or the administrator through", () => {
    for (const [method, target] of [
      ["POST", "/api/company-referrals/42/progress"],
      ["POST", "/api/company-referrals/42/conversation"],
      ["PUT", "/api/referrer-fast-track/me/screen-name"],
      ["POST", "/api/company-referrals"],
      ["POST", "/api/chargebee/banded/plan-checkout"],
      ["POST", "/api/admin/payments/review"],
      ["PUT", "/api/company-referrals/42/one-click-review"],
      ["POST", "/api/company-referrals/0/step-back"],
      ["POST", "/api/company-referrals/42/one-click-review/extra"],
    ]) expect(isAllowedReferrerWrite(method, target), `${method} ${target}`).toBe(false);
  });
});

describe("cleanup of this mode's own requests", () => {
  const row = (id: number, status: string, extra: Record<string, unknown> = {}) => ({ id, status, pitch: JOURNEY_NOTE, companyDomain: "wipro.com", ...extra });

  it("steps back accepted leftovers, withdraws pending ones and leaves closed ones alone", () => {
    const plan = journeyCleanup([row(1, "approved"), row(2, "pending"), row(3, "declined"), row(4, "withdrawn"), row(5, "intro_made")]);
    expect(plan).toEqual({ stepBack: [1], withdraw: [2], referred: [5] });
  });

  it("never touches another request of the demo seeker's", () => {
    const plan = journeyCleanup([row(7, "pending", { pitch: "A real-looking note" }), row(8, "pending", { companyDomain: "acme.com" }), row(9, "approved", { pitch: null })]);
    expect(plan).toEqual({ stepBack: [], withdraw: [], referred: [] });
  });
});

describe("the own link opened signed out", () => {
  const page = "Ask skyline-dev for a referral at Wipro. Referral requests through this link go only to them.";

  it("passes when the page names the referrer by screen name only", () => {
    expect(ownLinkPrivacyProblems({ text: page, screenName: "skyline-dev", email: "demo.referrer@wipro.com", name: "Riya Demo" })).toEqual([]);
  });

  it("fails when the screen name is missing, or the email, its local part or the real name shows", () => {
    expect(ownLinkPrivacyProblems({ text: "Ask for a referral at Wipro.", screenName: "skyline-dev", email: "demo.referrer@wipro.com", name: null })).toEqual(["the signed-out link page does not name the referrer by their screen name"]);
    expect(ownLinkPrivacyProblems({ text: `${page} demo.referrer@wipro.com`, screenName: "skyline-dev", email: "demo.referrer@wipro.com", name: null })).toEqual(["the signed-out link page shows the referrer's work email"]);
    expect(ownLinkPrivacyProblems({ text: `${page} by demo.referrer`, screenName: "skyline-dev", email: "demo.referrer@wipro.com", name: null })).toEqual(["the signed-out link page shows the referrer's work email name"]);
    expect(ownLinkPrivacyProblems({ text: `${page} Riya Demo`, screenName: "skyline-dev", email: "demo.referrer@wipro.com", name: "Riya Demo" })).toEqual(["the signed-out link page shows the referrer's account name"]);
  });

  it("does not treat an ordinary-word email name, like the demo account's, as a leak", () => {
    expect(ownLinkPrivacyProblems({ text: `${page} Ask this referrer.`, screenName: "skyline-dev", email: "referrer@reviewer.skipwait.me", name: null })).toEqual([]);
  });

  it("does not count the screen name itself as a leak when it equals the account name", () => {
    expect(ownLinkPrivacyProblems({ text: page, screenName: "skyline-dev", email: "x@wipro.com", name: "Skyline-Dev" })).toEqual([]);
  });

  it("fails closed when nothing was read", () => {
    expect(ownLinkPrivacyProblems({ text: "", screenName: undefined, email: "x@wipro.com", name: null })).toEqual(["the referrer's screen name was not read, so the signed-out link page could not be checked"]);
    expect(ownLinkPrivacyProblems({ text: "", screenName: "  ", email: "x@wipro.com", name: null })).toEqual(["the referrer's screen name was not read, so the signed-out link page could not be checked"]);
  });

  it("with no chosen screen name, checks only that nothing identifying shows", () => {
    expect(ownLinkPrivacyProblems({ text: "Ask a Wipro employee for a referral.", screenName: null, email: "riya.k@wipro.com", name: "Riya K" })).toEqual([]);
    expect(ownLinkPrivacyProblems({ text: "Ask Riya K for a referral.", screenName: null, email: "riya.k@wipro.com", name: "Riya K" })).toEqual(["the signed-out link page shows the referrer's account name"]);
  });
});

describe("summary, exit code and bug filing", () => {
  const summary = (fails: string[]) => ({
    origin: "https://skipwait.me", mode: "referrer-journey", release: { api: "a".repeat(40), web: "b".repeat(40) },
    roles: [{ role: "referrer-journey", signIn: { ok: true, status: 200 }, routes: [{ ...stepOf("/conversation/:journey-request", "accept", 390), fails }] }],
    requests: { made: [11, 12], steppedBack: [11], withdrawn: [11], passed: [12], swept: [], remaining: [] },
  });

  it("fails the run on any failed step and passes a clean one", () => {
    expect(exitCodeOf(summary([]))).toBe(0);
    expect(exitCodeOf(summary(["Accept did not move the request to Accepted"]))).toBe(1);
    expect(exitCodeOf({ ...summary([]), roles: [{ role: "referrer-journey", signIn: { ok: false, status: 401, message: "no" }, routes: [] }] })).toBe(1);
  });

  it("files one issue per failing step and width under a stable role, closable when it passes", () => {
    const actions = planIssueActions({ summary: summary(["Accept did not move the request to Accepted"]), openIssues: [], runUrl: "https://example.test/run" });
    expect(actions).toHaveLength(1);
    expect(actions[0].body).toContain("<!-- live-qa-key: referrer-journey:/conversation/:journey-request#accept -->");
    const open = [{ number: 7, body: actions[0].body }];
    expect(planIssueActions({ summary: summary([]), openIssues: open, runUrl: "https://example.test/run" })).toEqual([
      { kind: "close", number: 7, body: "Passed in https://example.test/run; closing (D-409)." },
    ]);
  });

  it("builds a step entry whose route carries the step, so each step keeps its own issue", () => {
    expect(stepOf("/conversation/:journey-request", "pass", 320)).toMatchObject({ route: "/conversation/:journey-request#pass", step: "pass", width: 320, fails: [] });
    expect(() => stepOf("/inbox", "has space", 320)).toThrow();
  });

  it("writes markdown with the release, each step and what was cleaned up", () => {
    const text = markdownOf(summary(["Accept did not move the request to Accepted"]));
    expect(text).toContain("## Live referrer journey QA");
    expect(text).toContain("accept · 390px");
    expect(text).toContain("**FAIL:** Accept did not move the request to Accepted");
    expect(text).toContain("Requests made: 11, 12");
  });
});

describe("the journey request preflight", () => {
  const wallet = (remaining: number, purchased = 0) => ({
    summary: {
      plan: "free", monthlyAllowance: 3, monthlyCreditsRemaining: remaining, purchasedCreditsRemaining: purchased,
      promoCreditsRemaining: 0, totalAvailable: remaining + purchased, ledger: { balance: remaining + purchased },
    },
  });
  const apiFor = ({ remaining = 0, purchased = 0 } = {}) => {
    const writes: Array<{ target: string; body: unknown }> = [];
    const api = {
      get: async (target: string) => {
        if (target === "/api/credits/summary") return { status: 200, body: wallet(remaining, purchased) };
        if (target === "/api/companies/wipro") return { status: 200, body: { company: { slug: "wipro", name: "Wipro", domains: ["wipro.com"] } } };
        throw new Error(`Unexpected fixture read ${target}`);
      },
      post: async (target: string, body: unknown) => {
        writes.push({ target, body });
        if (target === "/api/documents") return { status: 201, body: { id: 1, fileName: "qa-demo-resume.png", mimeType: "image/png", fileSize: 1, url: "/api/documents/1" } };
        if (target === "/api/company-referrals") return { status: 201, body: { requestId: 42, companyDomain: "wipro.com", coverageStatus: "covered" } };
        throw new Error(`Unexpected fixture write ${target}`);
      },
    };
    return { api, writes };
  };

  it("sends when the free-only wallet reads zero remaining (pending sandbox requests hold the allowance, D-393/D-458)", async () => {
    const { api, writes } = apiFor({ remaining: 0 });
    await expect(createJourneyRequest(api, "qa-ref-journey-fixture-key")).resolves.toBe(42);
    expect(writes.map(write => write.target)).toEqual(["/api/documents", "/api/company-referrals"]);
    expect(writes[1].body).toMatchObject({ companySlug: "wipro", targetRoleUrl: "https://careers.wipro.com/job/Software-Engineer/213488-en_US", attachmentIds: [1] });
  });

  it("still refuses a wallet that is not the free-only sandbox wallet before uploading or creating", async () => {
    const { api, writes } = apiFor({ remaining: 0, purchased: 1 });
    await expect(createJourneyRequest(api, "qa-ref-journey-fixture-key")).rejects.toThrow("the demo seeker's free-only wallet is required; nothing was sent or bought");
    expect(writes).toEqual([]);
  });
});

describe("the runner fails closed", () => {
  it("writes its evidence, fails and sends nothing when the demo passwords are missing", async () => {
    const files = new Map<string, string>();
    const sent: string[] = [];
    const context = { route: async () => {}, close: async () => {}, request: { post: async (url: string) => { sent.push(url); throw new Error("no"); }, get: async (url: string) => { sent.push(url); throw new Error("no"); }, fetch: async (url: string) => { sent.push(url); throw new Error("no"); } } };
    const browser = { newContext: async () => context, close: async () => {} };
    const { code, summary } = await runReferrerJourney({
      passwords: {}, launch: async () => browser, fetchText: async () => { throw new Error("offline"); },
      mkdir: async () => undefined, writeFile: async (file: string, text: string) => { files.set(file, text); }, outDir: "out",
    });
    expect(code).toBe(1);
    expect(sent).toEqual([]);
    expect(summary.roles[0].signIn).toMatchObject({ ok: false, message: "REVIEWER_SEEKER_PASSWORD secret is missing" });
    expect(summary.requests.made).toEqual([]);
    expect(JSON.parse(files.get("out/referrer-journey/summary.json") ?? "{}").mode).toBe("referrer-journey");
  });
});
