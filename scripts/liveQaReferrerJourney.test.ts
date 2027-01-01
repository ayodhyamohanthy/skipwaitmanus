// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  JOURNEY_NOTE, JOURNEY_WIDTHS, OFFLINE_SCREENS, OFFLINE_WIDTHS, PASS_REASON_LABEL, captureName, exitCodeOf,
  isAllowedReferrerWrite, journeyCleanup, markdownOf, ownLinkPrivacyProblems, ownQueueIds, referrerOfflineProblems,
  requestLinkSelector, stepOf,
} from "./liveQaReferrerJourney.mjs";
import { planIssueActions } from "./qa-file-bugs.mjs";
import { createJourneyRequest, runReferrerJourney } from "./live-qa-referrer-journey.mjs";
import { RESUME } from "./live-qa-journeys.mjs";
import { SANDBOX_COMPANY } from "./liveQaJourneyContracts.mjs";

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

  it("lets the referrer journey claim the pending request it opens, and nothing shaped like it", () => {
    expect(isAllowedReferrerWrite("POST", "/api/company-referrals/42/claim")).toBe(true);
    for (const [method, target] of [
      ["GET", "/api/company-referrals/42/claim"],
      ["POST", "/api/company-referrals/0/claim"],
      ["POST", "/api/company-referrals/42/claim/extra"],
    ]) expect(isAllowedReferrerWrite(method, target), `${method} ${target}`).toBe(false);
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

describe("offline and error states on the signed-in referrer screens (QA-referrer-journey-offline, D-462 (c))", () => {
  const proof = (extra: Record<string, unknown> = {}) => ({
    screen: "/inbox", width: 390, beforeIds: [11, 12], afterIds: [11, 12],
    offlineNotice: true, errorState: false, retryVisible: false, blank: false, falseSuccess: false,
    writesWhileOffline: 0, recovered: true, restored: true, ...extra,
  });

  it("checks both canonical referrer screens at phone and desktop widths", () => {
    expect(OFFLINE_SCREENS).toEqual([
      { route: "/inbox", step: "offline-inbox" },
      { route: "/referrer-home", step: "offline-referrer-home" },
    ]);
    expect(OFFLINE_WIDTHS.map(viewport => viewport.width)).toEqual([390, 1280]);
  });

  it("passes an honest offline notice while offline and recovery after reconnect", () => {
    expect(referrerOfflineProblems(proof())).toEqual([]);
    expect(referrerOfflineProblems(proof({ screen: "/referrer-home", width: 1280 }))).toEqual([]);
  });

  it("also passes the screen's GoalErrorState with its Try again control", () => {
    expect(referrerOfflineProblems(proof({ offlineNotice: false, errorState: true, retryVisible: true }))).toEqual([]);
  });

  it("fails a blank page, an invented success and an error state with no retry", () => {
    expect(referrerOfflineProblems(proof({ blank: true })).join("\n")).toContain("blank");
    expect(referrerOfflineProblems(proof({ falseSuccess: true })).join("\n")).toContain("invented success");
    expect(referrerOfflineProblems(proof({ offlineNotice: false, errorState: true, retryVisible: false })).join("\n")).toContain("Try again");
    expect(referrerOfflineProblems(proof({ offlineNotice: false, errorState: false })).join("\n")).toContain("No honest offline notice");
  });

  it("requires recovery after reconnect, unchanged own requests and no write while offline", () => {
    expect(referrerOfflineProblems(proof({ recovered: false })).join("\n")).toContain("did not recover");
    expect(referrerOfflineProblems(proof({ beforeIds: [11, 12], afterIds: [11, 12, 13] })).join("\n")).toContain("requests changed");
    expect(referrerOfflineProblems(proof({ beforeIds: [11, 12], afterIds: [12, 11] }))).toEqual([]);
    expect(referrerOfflineProblems(proof({ writesWhileOffline: 1 })).join("\n")).toContain("write");
    expect(referrerOfflineProblems(proof({ restored: false })).join("\n")).toContain("Connectivity was not restored");
  });

  // Live run 52065730127: the device lanes share the demo accounts and changed unrelated requests while the offline
  // step ran, so the /referrer-home steps failed on a whole-queue comparison. The proof is scoped to this run's requests.
  it("scopes the queue comparison to this run's own requests", () => {
    expect(ownQueueIds([468, 469, 470], [468, 469])).toEqual([468, 469]);
    expect(ownQueueIds([469, 468], [468, 469])).toEqual([469, 468]);
    expect(ownQueueIds([470], [468, 469])).toEqual([]);
    for (const bad of [[null, [11]], [[11], null], [[0], [11]], [[11], [11, 11]], [["11"], [11]]]) {
      expect(() => ownQueueIds(...(bad as [unknown, unknown]))).toThrow();
    }
    expect(referrerOfflineProblems(proof({ beforeIds: ownQueueIds([468, 469], [468, 469]), afterIds: ownQueueIds([468, 469, 470], [468, 469]) }))).toEqual([]);
  });

  it("fails closed on missing or malformed evidence", () => {
    for (const bad of [null, undefined, {}, proof({ width: 320 }), proof({ screen: "/explore" }), proof({ screen: undefined }),
      proof({ beforeIds: null }), proof({ beforeIds: [0] }), proof({ afterIds: [1, 1] }), proof({ writesWhileOffline: -1 }),
      proof({ offlineNotice: "yes" }), proof({ recovered: undefined })]) {
      expect(referrerOfflineProblems(bad), JSON.stringify(bad)).toEqual(["Offline evidence is missing or malformed"]);
    }
  });

  it("keeps the offline step in the summary, its captures id-free and its failure counted", () => {
    const entry = { ...stepOf("/inbox", "offline-inbox", 390), captures: [captureName("offline-inbox", 390)], snapshots: [captureName("offline-inbox", 390, "yml")], notes: ["Offline at 390px: honest offline notice shown; recovered after reconnect"] };
    const offlineSummary = { origin: "https://skipwait.me", mode: "referrer-journey", release: { api: "a".repeat(40), web: "b".repeat(40) }, roles: [{ role: "referrer-journey", signIn: { ok: true, status: 200 }, routes: [entry] }], requests: { made: [11, 12], steppedBack: [], withdrawn: [], passed: [], swept: [], remaining: [] } };
    const text = markdownOf(offlineSummary);
    expect(text).toContain("offline-inbox · 390px");
    expect(text).toContain("Captures: offline-inbox-390.png");
    expect(text).toContain("recovered after reconnect");
    expect(entry.captures.concat(entry.snapshots).join(" ")).not.toContain("11");
    expect(exitCodeOf(offlineSummary)).toBe(0);
    expect(exitCodeOf({ ...offlineSummary, roles: [{ ...offlineSummary.roles[0], routes: [{ ...entry, fails: referrerOfflineProblems(proof({ recovered: false })) }] }] })).toBe(1);
  });
});

describe("sandbox request preflight with the demo seeker's free-only wallet (BUG-5233/BUG-5230, D-393/D-458)", () => {
  const wallet = (free: number, extra: Record<string, unknown> = {}) => ({
    status: 200,
    body: { summary: { plan: "free", monthlyAllowance: 3, monthlyCreditsRemaining: free, purchasedCreditsRemaining: 0, promoCreditsRemaining: 0, totalAvailable: free, ledger: { balance: free }, ...extra } },
  });
  function api(free: number, extra: Record<string, unknown> = {}) {
    const posts: Array<[string, unknown]> = [];
    return {
      posts,
      get: async (path: string) => {
        if (path === "/api/credits/summary") return wallet(free, extra);
        if (path === `/api/companies/${SANDBOX_COMPANY.slug}`) return { status: 200, body: { company: { slug: SANDBOX_COMPANY.slug, name: "Wipro", domains: [SANDBOX_COMPANY.domain] } } };
        throw new Error(`unexpected read ${path}`);
      },
      post: async (path: string, body: unknown) => {
        posts.push([path, body]);
        if (path === "/api/documents") return { status: 201, body: { id: 77, fileName: RESUME.fileName, mimeType: RESUME.mimeType, fileSize: 70, url: "/api/documents/77" } };
        if (path === "/api/company-referrals") return { status: 201, body: { requestId: 91, companyDomain: SANDBOX_COMPANY.domain, coverageStatus: "covered" } };
        throw new Error(`unexpected write ${path}`);
      },
    };
  }

  it("creates the sandbox request when the free-only wallet's bucket reads zero, because the server tops it up at creation", async () => {
    const fake = api(0);
    await expect(createJourneyRequest(fake as never, "fixture-key-0000001")).resolves.toBe(91);
    expect(fake.posts.map(([path]) => path)).toEqual(["/api/documents", "/api/company-referrals"]);
  });

  it("creates the sandbox request for the demo seeker's D-393 TEST-site banded plan wallet (BUG-6791)", async () => {
    const fake = api(2, { plan: "early_to_mid" });
    await expect(createJourneyRequest(fake as never, "fixture-key-0000001")).resolves.toBe(91);
    expect(fake.posts.map(([path]) => path)).toEqual(["/api/documents", "/api/company-referrals"]);
  });

  it("still refuses a wallet that is not free-only before sending anything", async () => {
    const fake = api(1, { purchasedCreditsRemaining: 1, totalAvailable: 2, ledger: { balance: 2 } });
    await expect(createJourneyRequest(fake as never, "fixture-key-0000001")).rejects.toThrow(/free-only/);
    expect(fake.posts).toEqual([]);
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
