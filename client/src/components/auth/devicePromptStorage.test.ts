import { afterEach, describe, expect, it, vi } from "vitest";
import { DEVICE_AUTO_PROMPT_ENABLED, DEVICE_AUTO_PROMPT_QUIET_MS } from "@shared/deviceAutoPrompt";
import {
  DEVICE_PROMPT_DISMISSAL_KEY, DEVICE_PROMPT_VISIT_KEY, createDevicePromptStorage,
  type DevicePromptStorageLike,
} from "./devicePromptStorage";

const NOW = Date.UTC(2026, 11, 11);
function memoryStorage(): DevicePromptStorageLike & { entries: Map<string, string> } {
  const entries = new Map<string, string>();
  return {
    entries, getItem: key => entries.get(key) ?? null,
    setItem: (key, value) => { entries.set(key, value); },
  };
}
function fixture() {
  const sessionStorage = memoryStorage();
  const localStorage = memoryStorage();
  const storage = createDevicePromptStorage({ sessionStorage, localStorage });
  return { sessionStorage, localStorage, storage };
}
const eligible = { enabled: true, authLoaded: true, signedIn: false, surface: "seeker" as const, now: NOW };
const denied: DevicePromptStorageLike = {
  getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("denied"); },
};

afterEach(() => vi.unstubAllGlobals());

describe("device prompt storage: one synchronous reservation per visit", () => {
  it("stores only a versioned visit marker before the provider runs", () => {
    const { storage, sessionStorage, localStorage } = fixture();
    expect(storage.read(NOW)).toEqual({ status: "ready", visitUsed: false, dismissedAt: null });
    expect(storage.reserveAttempt(eligible)).toBe(true);
    expect([...sessionStorage.entries]).toEqual([[DEVICE_PROMPT_VISIT_KEY, "1"]]);
    expect([...localStorage.entries]).toEqual([]);
    expect(storage.read(NOW)).toEqual({ status: "ready", visitUsed: true, dismissedAt: null });
    expect(storage.reserveAttempt(eligible)).toBe(false);
    expect(DEVICE_PROMPT_VISIT_KEY).toMatch(/v1$/);
    expect(DEVICE_PROMPT_DISMISSAL_KEY).toMatch(/v1$/);
  });

  it("survives navigation, remount and reload with the same session storage", () => {
    const { storage, sessionStorage, localStorage } = fixture();
    expect(storage.reserveAttempt(eligible)).toBe(true);
    for (let remount = 0; remount < 3; remount += 1) {
      const next = createDevicePromptStorage({ sessionStorage, localStorage });
      expect(next.reserveAttempt({ ...eligible, surface: "referrer" })).toBe(false);
    }
  });

  it("allows a new visit using fresh session storage without a dismissal", () => {
    const { storage, localStorage } = fixture();
    expect(storage.reserveAttempt(eligible)).toBe(true);
    const nextVisit = createDevicePromptStorage({ sessionStorage: memoryStorage(), localStorage });
    expect(nextVisit.reserveAttempt(eligible)).toBe(true);
  });

  it("follows the shipped release switch when the caller passes no override (D-538: on)", () => {
    const { storage, sessionStorage } = fixture();
    expect(DEVICE_AUTO_PROMPT_ENABLED).toBe(true);
    expect(storage.reserveAttempt({ ...eligible, enabled: undefined })).toBe(true);
    expect([...sessionStorage.entries]).toEqual([[DEVICE_PROMPT_VISIT_KEY, "1"]]);
  });

  it.each([
    { enabled: false }, { authLoaded: false }, { signedIn: true }, { surface: "quiet" as const },
  ])("does not reserve or write when policy refuses %j", overrides => {
    const { storage, sessionStorage, localStorage } = fixture();
    expect(storage.reserveAttempt({ ...eligible, ...overrides })).toBe(false);
    expect([...sessionStorage.entries, ...localStorage.entries]).toEqual([]);
    expect(storage.reserveAttempt(eligible)).toBe(true);
  });

  it("serializes two coordinators synchronously before any provider promise", async () => {
    const { storage, sessionStorage, localStorage } = fixture();
    const remounted = createDevicePromptStorage({ sessionStorage, localStorage });
    const provider = vi.fn(async () => {});
    const start = async (controller: typeof storage) => {
      if (controller.reserveAttempt(eligible)) await provider();
    };
    await Promise.all([start(storage), start(remounted)]);
    expect(provider).toHaveBeenCalledTimes(1);
  });
});

describe("device prompt storage: dismissal privacy and cooldown", () => {
  it("records an explicit user dismissal as only a timestamp", () => {
    const { storage, localStorage } = fixture();
    expect(storage.reserveAttempt(eligible)).toBe(true);
    expect(storage.recordDismissal("user", NOW)).toBe(true);
    expect([...localStorage.entries]).toEqual([[DEVICE_PROMPT_DISMISSAL_KEY, String(NOW)]]);
    expect(storage.read(NOW)).toEqual({ status: "ready", visitUsed: true, dismissedAt: NOW });
  });

  it("applies the full 14-day cooldown across visits, allowing the exact boundary", () => {
    const { storage, localStorage } = fixture();
    storage.reserveAttempt(eligible);
    storage.recordDismissal("user", NOW);
    const next = createDevicePromptStorage({ sessionStorage: memoryStorage(), localStorage });
    expect(next.reserveAttempt({ ...eligible, now: NOW + DEVICE_AUTO_PROMPT_QUIET_MS - 1 })).toBe(false);
    expect(next.reserveAttempt({ ...eligible, now: NOW + DEVICE_AUTO_PROMPT_QUIET_MS })).toBe(true);
    expect(storage.reserveAttempt({ ...eligible, now: NOW + DEVICE_AUTO_PROMPT_QUIET_MS })).toBe(false);
  });

  it("does not record programmatic cancellation or clear an existing dismissal", () => {
    const { storage, localStorage } = fixture();
    storage.reserveAttempt(eligible);
    expect(storage.recordDismissal("programmatic", NOW)).toBe(false);
    expect([...localStorage.entries]).toEqual([]);
    expect(storage.reserveAttempt(eligible)).toBe(false);
    const next = createDevicePromptStorage({ sessionStorage: memoryStorage(), localStorage });
    expect(next.reserveAttempt(eligible)).toBe(true);
    next.recordDismissal("user", NOW);
    expect(next.recordDismissal("programmatic", NOW + 10)).toBe(false);
    expect(localStorage.getItem(DEVICE_PROMPT_DISMISSAL_KEY)).toBe(String(NOW));
  });

  it.each([NaN, Infinity, -1, 0.25, Number.MAX_SAFE_INTEGER + 1])("refuses invalid dismissal time %s", now => {
    const { storage, localStorage } = fixture();
    expect(storage.recordDismissal("user", now)).toBe(false);
    expect([...localStorage.entries]).toEqual([]);
    expect(storage.read(NOW)).toEqual({ status: "quiet" });
  });

  it("leaves unrelated browser data untouched", () => {
    const { storage, sessionStorage, localStorage } = fixture();
    sessionStorage.setItem("unrelated-draft", "keep");
    localStorage.setItem("unrelated-setting", "keep");
    storage.reserveAttempt(eligible);
    storage.recordDismissal("user", NOW);
    expect(sessionStorage.getItem("unrelated-draft")).toBe("keep");
    expect(localStorage.getItem("unrelated-setting")).toBe("keep");
    expect(sessionStorage.entries.size).toBe(2);
    expect(localStorage.entries.size).toBe(2);
  });
});

describe("device prompt storage: malformed or denied storage stays quiet", () => {
  it.each(["", "0", "true", "{bad", '{"version":2}', "false"])("does not repair/retry a malformed visit flag %j", value => {
    const { storage, sessionStorage, localStorage } = fixture();
    sessionStorage.setItem(DEVICE_PROMPT_VISIT_KEY, value);
    expect(storage.read(NOW)).toEqual({ status: "quiet" });
    expect(storage.reserveAttempt(eligible)).toBe(false);
    expect(createDevicePromptStorage({ sessionStorage, localStorage }).reserveAttempt(eligible)).toBe(false);
    expect(sessionStorage.getItem(DEVICE_PROMPT_VISIT_KEY)).toBe(value);
  });

  it.each(["", "NaN", "Infinity", "-1", "1.5", "1e10", " 100", "0100", "{bad", "9007199254740992", String(NOW + 1)])(
    "does not treat malformed/future dismissal %j as permission", value => {
      const { storage, localStorage, sessionStorage } = fixture();
      localStorage.setItem(DEVICE_PROMPT_DISMISSAL_KEY, value);
      expect(storage.read(NOW)).toEqual({ status: "quiet" });
      expect(storage.reserveAttempt(eligible)).toBe(false);
      expect(createDevicePromptStorage({ sessionStorage, localStorage }).reserveAttempt(eligible)).toBe(false);
      expect(localStorage.getItem(DEVICE_PROMPT_DISMISSAL_KEY)).toBe(value);
    },
  );

  it.each(["session", "local"])("stays quiet when %s storage reads are denied", store => {
    const storage = createDevicePromptStorage({
      sessionStorage: store === "session" ? denied : memoryStorage(),
      localStorage: store === "local" ? denied : memoryStorage(),
    });
    expect(storage.read(NOW)).toEqual({ status: "quiet" });
    expect(storage.reserveAttempt(eligible)).toBe(false);
    expect(storage.reserveAttempt(eligible)).toBe(false);
  });

  it("latches a failed visit write quiet even if the store later recovers", () => {
    const sessionStorage = memoryStorage();
    const setItem = vi.fn(sessionStorage.setItem).mockImplementationOnce(() => { throw new Error("quota"); });
    const storage = createDevicePromptStorage({ sessionStorage: { ...sessionStorage, setItem }, localStorage: memoryStorage() });
    expect(storage.reserveAttempt(eligible)).toBe(false);
    expect(storage.reserveAttempt(eligible)).toBe(false);
    expect(setItem).toHaveBeenCalledTimes(1);
    expect(storage.read(NOW)).toEqual({ status: "quiet" });
  });

  it("never attempts a provider if a visit write silently fails", () => {
    const storage = createDevicePromptStorage({
      sessionStorage: { getItem: () => null, setItem: () => {} }, localStorage: memoryStorage(),
    });
    expect(storage.reserveAttempt(eligible)).toBe(false);
    expect(storage.read(NOW)).toEqual({ status: "quiet" });
  });

  it("keeps this visit reserved when persisting a dismissal fails", () => {
    const sessionStorage = memoryStorage();
    const localStorage = { getItem: () => null, setItem: denied.setItem };
    const storage = createDevicePromptStorage({ sessionStorage, localStorage });
    expect(storage.reserveAttempt(eligible)).toBe(true);
    expect(storage.recordDismissal("user", NOW)).toBe(false);
    expect(storage.reserveAttempt(eligible)).toBe(false);
    expect(createDevicePromptStorage({ sessionStorage, localStorage }).reserveAttempt(eligible)).toBe(false);
  });

  it("is SSR-safe and handles browser storage getters that throw", () => {
    expect(typeof window).toBe("undefined");
    expect(createDevicePromptStorage().read(NOW)).toEqual({ status: "quiet" });
    const getter = vi.fn(() => { throw new Error("privacy mode"); });
    vi.stubGlobal("window", Object.defineProperties({}, {
      sessionStorage: { get: getter }, localStorage: { get: getter },
    }));
    expect(createDevicePromptStorage().reserveAttempt(eligible)).toBe(false);
    expect(getter).toHaveBeenCalled();
  });
});
