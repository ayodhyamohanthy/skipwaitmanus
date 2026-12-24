// @vitest-environment jsdom
// MOBILE-device-native (D-435 (3)): the phone's own features, each behind
// MOBILE_DEVICE_NATIVE (on since the D-538 release) and each with a working fallback.
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MOBILE_DEVICE_NATIVE,
  SHARE_TARGET_MANIFEST_ENTRY,
  canNativeShare,
  canPasteFromClipboard,
  deviceNativeEnabled,
  extractSharedJobLink,
  hapticTick,
  readClipboardText,
  setDeviceNativeForTests,
  shareLink,
} from "./deviceNative";

type Nav = Navigator & { share?: unknown; canShare?: unknown; vibrate?: unknown; clipboard?: unknown };
const nav = navigator as Nav;
const original = { share: nav.share, canShare: nav.canShare, vibrate: nav.vibrate, clipboard: nav.clipboard };
function setNav(key: keyof typeof original, value: unknown) {
  Object.defineProperty(navigator, key, { value, configurable: true, writable: true });
}

const setPhone = (phone: boolean) => vi.stubGlobal("matchMedia", vi.fn((query: string) => ({ matches: phone && query === "(max-width: 640px)" })));
beforeEach(() => { setPhone(true); });

afterEach(() => {
  setDeviceNativeForTests(null);
  for (const key of Object.keys(original) as (keyof typeof original)[]) setNav(key, original[key]);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("switch", () => {
  it("ships on (MOBILE-device-native-release, D-538)", () => {
    expect(MOBILE_DEVICE_NATIVE).toBe(true);
    expect(deviceNativeEnabled()).toBe(true);
  });
  it("the test seam turns it off (rollback path) and back", () => {
    setDeviceNativeForTests(false);
    expect(deviceNativeEnabled()).toBe(false);
    setDeviceNativeForTests(null);
    expect(deviceNativeEnabled()).toBe(true);
  });
});

describe("shareLink", () => {
  const payload = { title: "Stripe on SkipWait", text: "Know someone at Stripe?", url: "https://skipwait.me/explore/stripe" };

  it("switch off: copies the link and never opens the share sheet", async () => {
    setDeviceNativeForTests(false);
    const share = vi.fn();
    const writeText = vi.fn().mockResolvedValue(undefined);
    setNav("share", share);
    setNav("clipboard", { writeText });
    await expect(shareLink(payload)).resolves.toBe("copied");
    expect(share).not.toHaveBeenCalled();
    expect(writeText).toHaveBeenCalledWith(payload.url);
  });

  it("switch on: opens the share sheet with the title, text and link", async () => {
    setDeviceNativeForTests(true);
    const share = vi.fn().mockResolvedValue(undefined);
    setNav("share", share);
    await expect(shareLink(payload)).resolves.toBe("shared");
    expect(share).toHaveBeenCalledWith(payload);
  });

  it("switch on: a dismissed sheet is a cancel, not a failure, and copies nothing", async () => {
    setDeviceNativeForTests(true);
    const writeText = vi.fn();
    setNav("share", vi.fn().mockRejectedValue(new DOMException("dismissed", "AbortError")));
    setNav("clipboard", { writeText });
    await expect(shareLink(payload)).resolves.toBe("cancelled");
    expect(writeText).not.toHaveBeenCalled();
  });

  it("switch on: a share sheet that errors falls back to copying", async () => {
    setDeviceNativeForTests(true);
    const writeText = vi.fn().mockResolvedValue(undefined);
    setNav("share", vi.fn().mockRejectedValue(new DOMException("blocked", "NotAllowedError")));
    setNav("clipboard", { writeText });
    await expect(shareLink(payload)).resolves.toBe("copied");
  });

  it("switch on: no share sheet copies; canShare refusing the payload copies", async () => {
    setDeviceNativeForTests(true);
    const writeText = vi.fn().mockResolvedValue(undefined);
    setNav("share", undefined);
    setNav("clipboard", { writeText });
    await expect(shareLink(payload)).resolves.toBe("copied");
    setNav("share", vi.fn());
    setNav("canShare", () => false);
    await expect(shareLink(payload)).resolves.toBe("copied");
  });

  it("no clipboard either: reports failed so the caller shows the link to copy by hand", async () => {
    setNav("share", undefined);
    setNav("clipboard", undefined);
    await expect(shareLink(payload)).resolves.toBe("failed");
    setNav("clipboard", { writeText: vi.fn().mockRejectedValue(new Error("denied")) });
    await expect(shareLink(payload)).resolves.toBe("failed");
  });
});

describe("phone-only capabilities", () => {
  it.each(["desktop", "missing matchMedia", "SSR"])("%s: refuses native APIs even when they exist, but retains copy and global route semantics", async environment => {
    setDeviceNativeForTests(true);
    const share = vi.fn().mockResolvedValue(undefined);
    const readText = vi.fn().mockResolvedValue("https://example.com/job");
    const writeText = vi.fn().mockResolvedValue(undefined);
    const vibrate = vi.fn();
    setNav("share", share);
    setNav("canShare", () => true);
    setNav("clipboard", { readText, writeText });
    setNav("vibrate", vibrate);
    if (environment === "desktop") setPhone(false);
    else if (environment === "missing matchMedia") vi.stubGlobal("matchMedia", undefined);
    else vi.stubGlobal("window", undefined);

    expect(deviceNativeEnabled()).toBe(true);
    expect(canNativeShare()).toBe(false);
    expect(canPasteFromClipboard()).toBe(false);
    await expect(readClipboardText()).resolves.toBeNull();
    hapticTick();
    await expect(shareLink({ title: "Job", url: "https://example.com/job" })).resolves.toBe("copied");
    expect(share).not.toHaveBeenCalled();
    expect(readText).not.toHaveBeenCalled();
    expect(vibrate).not.toHaveBeenCalled();
    expect(writeText).toHaveBeenCalledWith("https://example.com/job");
  });

  it("re-checks phone width at the tap, not the earlier capability check", async () => {
    setDeviceNativeForTests(true);
    const share = vi.fn();
    const readText = vi.fn();
    const vibrate = vi.fn();
    setNav("share", share);
    setNav("clipboard", { readText, writeText: vi.fn().mockResolvedValue(undefined) });
    setNav("vibrate", vibrate);
    expect(canNativeShare()).toBe(true);
    expect(canPasteFromClipboard()).toBe(true);
    setPhone(false);
    await expect(readClipboardText()).resolves.toBeNull();
    await expect(shareLink({ title: "Job", url: "https://example.com/job" })).resolves.toBe("copied");
    hapticTick();
    expect(share).not.toHaveBeenCalled();
    expect(readText).not.toHaveBeenCalled();
    expect(vibrate).not.toHaveBeenCalled();
  });
});

describe("clipboard paste", () => {
  it("is offered only with the switch on and a readable clipboard", () => {
    setDeviceNativeForTests(false);
    setNav("clipboard", { readText: vi.fn() });
    expect(canPasteFromClipboard()).toBe(false);
    setDeviceNativeForTests(true);
    expect(canPasteFromClipboard()).toBe(true);
    setNav("clipboard", { writeText: vi.fn() });
    expect(canPasteFromClipboard()).toBe(false);
  });

  it("reads the clipboard only when called, trims it, and returns null on refusal", async () => {
    setDeviceNativeForTests(true);
    const readText = vi.fn().mockResolvedValue("  https://boards.greenhouse.io/stripe/jobs/1  ");
    setNav("clipboard", { readText });
    expect(readText).not.toHaveBeenCalled();
    await expect(readClipboardText()).resolves.toBe("https://boards.greenhouse.io/stripe/jobs/1");
    setNav("clipboard", { readText: vi.fn().mockRejectedValue(new DOMException("denied", "NotAllowedError")) });
    await expect(readClipboardText()).resolves.toBeNull();
    setDeviceNativeForTests(false);
    await expect(readClipboardText()).resolves.toBeNull();
  });
});

describe("hapticTick", () => {
  it("vibrates 10 ms only with the switch on and only where vibrate exists", () => {
    setDeviceNativeForTests(false);
    const vibrate = vi.fn().mockReturnValue(true);
    setNav("vibrate", vibrate);
    hapticTick();
    expect(vibrate).not.toHaveBeenCalled();
    setDeviceNativeForTests(true);
    hapticTick();
    expect(vibrate).toHaveBeenCalledWith(10);
    setNav("vibrate", undefined);
    expect(() => hapticTick()).not.toThrow();
    setNav("vibrate", () => { throw new Error("blocked"); });
    expect(() => hapticTick()).not.toThrow();
  });
});

describe("extractSharedJobLink (Android share target)", () => {
  const params = (init: Record<string, string>) => new URLSearchParams(init);
  it("takes the url field when it is a web link", () => {
    expect(extractSharedJobLink(params({ url: "https://jobs.lever.co/notion/123" }))).toBe("https://jobs.lever.co/notion/123");
  });
  it("finds the link inside shared text, as LinkedIn and Chrome send it", () => {
    expect(extractSharedJobLink(params({ title: "Senior Engineer", text: "Check out this job at Notion: https://www.linkedin.com/jobs/view/3971835 via LinkedIn" })))
      .toBe("https://www.linkedin.com/jobs/view/3971835");
  });
  it("rejects anything that is not an http(s) link", () => {
    expect(extractSharedJobLink(params({ url: "javascript:alert(1)" }))).toBeNull();
    expect(extractSharedJobLink(params({ text: "no link here" }))).toBeNull();
    expect(extractSharedJobLink(params({ url: "ftp://example.com/x" }))).toBeNull();
    expect(extractSharedJobLink(params({}))).toBeNull();
  });
  it("caps length so a pasted essay never reaches the composer", () => {
    expect(extractSharedJobLink(params({ url: `https://example.com/${"a".repeat(3000)}` }))).toBeNull();
  });
});

describe("manifest share target", () => {
  const manifest = JSON.parse(readFileSync(path.resolve(__dirname, "../../public/manifest.webmanifest"), "utf8")) as Record<string, unknown>;
  it("is a GET to /share-target carrying title, text and url", () => {
    expect(SHARE_TARGET_MANIFEST_ENTRY).toEqual({ action: "/share-target", method: "GET", params: { title: "title", text: "text", url: "url" } });
  });
  it("is in the manifest exactly when the switch is on (the release adds both together)", () => {
    if (MOBILE_DEVICE_NATIVE) expect(manifest.share_target).toEqual(SHARE_TARGET_MANIFEST_ENTRY);
    else expect(manifest.share_target).toBeUndefined();
  });
});

describe("one-time-code autofill on every six-digit code field", () => {
  const root = path.resolve(__dirname, "..");
  function files(dir: string): string[] {
    return readdirSync(dir).flatMap(name => {
      const full = path.join(dir, name);
      if (statSync(full).isDirectory()) return files(full);
      return /\.tsx$/.test(name) && !/\.test\.tsx$/.test(name) ? [full] : [];
    });
  }
  it("each maxLength={6} code input offers the code from Mail or Messages and a number pad", () => {
    const offenders: string[] = [];
    for (const file of files(root)) {
      const source = readFileSync(file, "utf8");
      for (const match of source.matchAll(/<(?:GoalTextInput|Input|input)\b[\s\S]*?\/>/g)) {
        const tag = match[0];
        if (!/maxLength=\{6\}/.test(tag)) continue;
        if (!/inputMode="numeric"/.test(tag) || !/autoComplete="one-time-code"/.test(tag)) offenders.push(`${path.relative(root, file)}: ${tag.slice(0, 80)}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
