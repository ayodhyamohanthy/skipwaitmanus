import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEVICE_AUTO_PROMPT_ENABLED, DEVICE_AUTO_PROMPT_QUIET_MS,
  canAttemptDeviceAutoPrompt, classifyDevicePromptSurface,
  type DeviceAutoPromptAttemptInput, type DevicePromptIntent,
} from "./deviceAutoPrompt";

const NOW = Date.UTC(2026, 11, 11);
const ORIGIN = "https://skipwait.me";
const referrerPaths = [
  "/refer", "/refer/acme/teammate", "/referrer", "/referrer/impact",
  "/referrer-home", "/referrer-setup", "/verify", "/queue", "/queue/review",
  "/post-opportunity", "/email-review/link", "/drives/new", "/verified-history",
];
const quietPaths = [
  "/ask", "/ask/draft", "/request", "/start", "/r/token", "/fast/code",
  "/admin", "/admin/users", "/admin-review", "/reviewer", "/reviewer-sign-in",
  "/forgot", "/forgot-password", "/reset", "/reset-password", "/manage", "/manage/account",
  "/share-target", "/api/auth",
];
const unsafeReturns = [
  "https://other.example/queue", "https://skipwait.me@other.example/queue", "//other.example/queue",
  "javascript:alert(1)", "queue", "", "/\\queue", "/%5cqueue", "/queue\u0000", "/queue with space",
  "/%E0%A4%A", "/..//queue", "/api/auth", `/${"x".repeat(2048)}`,
];
const returnSearch = (returnTo: string) => `?${new URLSearchParams({ returnTo })}`;
function surface(pathname: string, search = "", activeIntent?: DevicePromptIntent) {
  return classifyDevicePromptSurface({ pathname, search, activeIntent, requestInProgress: false });
}
function attempt(overrides: Partial<DeviceAutoPromptAttemptInput> = {}) {
  return canAttemptDeviceAutoPrompt({
    enabled: true, authLoaded: true, signedIn: false, surface: "seeker", now: NOW,
    state: { status: "ready", visitUsed: false, dismissedAt: null }, ...overrides,
  });
}

afterEach(() => vi.restoreAllMocks());

describe("D-510 device prompt audience", () => {
  it("ships the source-controlled release switch on (D-538) and the quiet period at 14 days", () => {
    expect(DEVICE_AUTO_PROMPT_ENABLED).toBe(true);
    expect(DEVICE_AUTO_PROMPT_QUIET_MS).toBe(14 * 86_400_000);
    expect(attempt({ enabled: undefined })).toBe(true);
  });

  it("keeps the rollback path: the switch off never attempts a prompt", () => {
    expect(attempt({ enabled: false })).toBe(false);
    expect(attempt({ enabled: false, surface: "referrer" })).toBe(false);
  });

  it.each(["/", "/explore", "/explore/acme", "/jobs", "/about", "/sign-in"])("allows seeker browsing on %s", path => {
    expect(surface(path)).toBe("seeker");
    expect(surface(path, "", "seeker")).toBe("seeker");
  });

  it.each(referrerPaths)("preserves the referrer audience on %s despite a stale seeker intent", path => {
    expect(surface(path, "?intent=seeker", "seeker")).toBe("referrer");
    expect(surface(`${path}/`, "", "seeker")).toBe("referrer");
    expect(surface(path.toUpperCase(), "", "seeker")).toBe("referrer");
  });

  it.each(unsafeReturns)("never turns a referrer route into a Google audience for returnTo=%j", returnTo => {
    for (const path of referrerPaths) expect(surface(path, returnSearch(returnTo), "seeker")).toBe("referrer");
  });

  it("classifies the live referrer routes /drives/new and /verified-history as referrer", () => {
    for (const path of ["/drives/new", "/verified-history"]) {
      expect(surface(path)).toBe("referrer");
      expect(surface(path, "?intent=seeker", "seeker")).toBe("referrer");
      expect(surface(path, "", "seeker")).toBe("referrer");
    }
  });

  it("uses the live role selection even when the sign-in URL does not change", () => {
    expect(surface("/sign-in", "", "seeker")).toBe("seeker");
    expect(surface("/sign-in", "", "referrer")).toBe("referrer");
    expect(surface("/sign-in", "", "seeker")).toBe("seeker");
  });

  it("accepts captured referrer email-link intent after the fragment has been removed", () => {
    expect(surface("/sign-in", "", "referrer")).toBe("referrer");
    expect(surface("/sign-in", "?intent=referrer", "seeker")).toBe("referrer");
  });

  it.each(referrerPaths)("honours safe relative, absolute and nested returnTo for %s", path => {
    expect(surface("/sign-in", returnSearch(`${path}?tab=active#next`), "seeker")).toBe("referrer");
    expect(surface("/sign-in", returnSearch(`${ORIGIN}${path}`), "seeker")).toBe("referrer");
    expect(surface("/sign-in", returnSearch(`/sign-in${returnSearch(path)}`))).toBe("referrer");
  });

  it("validates an absolute return destination against the supplied origin", () => {
    expect(classifyDevicePromptSurface({
      pathname: "/sign-in", search: returnSearch("https://www.skipwait.me/queue"), origin: "https://www.skipwait.me",
    })).toBe("referrer");
    expect(surface("/sign-in", returnSearch("https://www.skipwait.me/queue"))).toBe("quiet");
  });

  it.each(quietPaths)("stays quiet on the private/auth/request handoff %s", path => {
    expect(surface(path)).toBe("quiet");
    expect(surface(path, "?intent=referrer", "referrer")).toBe("quiet");
    expect(surface("/sign-in", returnSearch(path))).toBe("quiet");
  });

  it("protects an open request drawer without reading or clearing a saved draft", () => {
    for (const pathname of ["/explore", "/explore/acme", "/jobs", "/referrer"]) {
      expect(classifyDevicePromptSurface({ pathname, requestInProgress: true, activeIntent: "seeker" })).toBe("quiet");
    }
    expect(classifyDevicePromptSurface({ pathname: "/explore", requestInProgress: false })).toBe("seeker");
  });

  it.each(unsafeReturns)("keeps an ambiguous sign-in destination quiet: %j", returnTo => {
    expect(surface("/sign-in", returnSearch(returnTo))).toBe("quiet");
  });

  it("bounds nested and duplicate return destinations", () => {
    expect(surface("/sign-in", "?returnTo=%2Fjobs&returnTo=%2Fqueue")).toBe("quiet");
    let target = "/queue";
    for (let index = 0; index < 6; index += 1) target = `/sign-in${returnSearch(target)}`;
    expect(surface("/sign-in", returnSearch(target))).toBe("quiet");
    expect(surface("/sign-in", "?intent=admin")).toBe("quiet");
    expect(surface("/sign-in", `?x=${"a".repeat(8192)}`)).toBe("quiet");
  });

  it.each([
    "/queueing", "/referrers", "/referrer-homeward", "/referrer-setup-guide", "/verification",
    "/refer-a-friend", "/post-opportunities", "/email-reviews", "/requests", "/starter",
    "/rsvp", "/fastest", "/administrator", "/reviewers", "/management", "/forgotten",
    "/drives", "/drives/newer", "/verified-history-x",
  ])("matches exact path boundaries, not %s", path => {
    expect(surface(path)).toBe("seeker");
    expect(surface("/sign-in", returnSearch(path))).toBe("seeker");
  });

  it("classifies normalized/encoded paths conservatively and rejects malformed paths", () => {
    expect(surface("/%71ueue")).toBe("referrer");
    expect(surface("/jobs/../queue")).toBe("referrer");
    for (const path of ["//queue", "/\\queue", "/%", "/%255cqueue", "queue", "/queue?x=1", "/queue#next"]) {
      expect(surface(path)).toBe("quiet");
    }
  });

  it("does not perform requests or depend on browser credential capability", () => {
    const fetch = vi.spyOn(globalThis, "fetch");
    expect(surface("/jobs")).toBe("seeker");
    expect(surface("/queue")).toBe("referrer");
    expect(attempt()).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("D-510 device prompt eligibility", () => {
  it.each([
    { enabled: false }, { authLoaded: false }, { signedIn: true }, { surface: "quiet" as const },
    { state: { status: "quiet" as const } },
    { state: { status: "ready" as const, visitUsed: true, dismissedAt: null } },
  ])("refuses an ineligible attempt %j", overrides => {
    expect(attempt(overrides)).toBe(false);
  });

  it("admits a fresh visit for either audience without selecting a provider", () => {
    expect(attempt()).toBe(true);
    expect(attempt({ surface: "referrer" })).toBe(true);
  });

  it("waits 14 days from dismissal and admits the exact boundary", () => {
    const state = { status: "ready" as const, visitUsed: false, dismissedAt: NOW };
    expect(attempt({ state, now: NOW + DEVICE_AUTO_PROMPT_QUIET_MS - 1 })).toBe(false);
    expect(attempt({ state, now: NOW + DEVICE_AUTO_PROMPT_QUIET_MS })).toBe(true);
    expect(attempt({ state, now: NOW + DEVICE_AUTO_PROMPT_QUIET_MS + 1 })).toBe(true);
  });

  it.each([NaN, Infinity, -1, 0.5, Number.MAX_SAFE_INTEGER + 1])("rejects invalid time %s", now => {
    expect(attempt({ now })).toBe(false);
    expect(attempt({ state: { status: "ready", visitUsed: false, dismissedAt: now } })).toBe(false);
  });

  it("stays quiet for a future dismissal timestamp instead of treating it as expired", () => {
    expect(attempt({ state: { status: "ready", visitUsed: false, dismissedAt: NOW + 1 } })).toBe(false);
  });
});
