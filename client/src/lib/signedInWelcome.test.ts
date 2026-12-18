import { describe, expect, it } from "vitest";
import {
  SIGNED_IN_WELCOME_KEY, markSignedInWelcomeShown, resetSignedInWelcome, shouldShowSignedInWelcome, welcomedUserId,
  type WelcomeStorage,
} from "./signedInWelcome";

function memoryStorage(initial: Record<string, string> = {}): WelcomeStorage & { dump(): Record<string, string> } {
  const data = new Map<string, string>(Object.entries(initial));
  return {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => { data.set(key, String(value)); },
    removeItem: key => { data.delete(key); },
    dump: () => Object.fromEntries(data),
  };
}

describe("signedInWelcome (SHELL-who-signed-in, D-493)", () => {
  it("shows once for a userId in a tab, then stays quiet for the same user", () => {
    const storage = memoryStorage();
    expect(shouldShowSignedInWelcome("12", storage)).toBe(true);
    expect(markSignedInWelcomeShown("12", storage)).toBe(true);
    expect(shouldShowSignedInWelcome("12", storage)).toBe(false);
    expect(welcomedUserId(storage)).toBe("12");
  });

  it("stores only the userId, never an email, address or token", () => {
    const storage = memoryStorage();
    markSignedInWelcomeShown("12", storage);
    expect(storage.dump()).toEqual({ [SIGNED_IN_WELCOME_KEY]: "12" });
  });

  it("welcomes a different account in the same tab", () => {
    const storage = memoryStorage();
    markSignedInWelcomeShown("12", storage);
    expect(shouldShowSignedInWelcome("13", storage)).toBe(true);
  });

  it("a new tab (fresh per-tab storage) shows again; a duplicated tab that copies storage stays quiet", () => {
    const tabA = memoryStorage();
    markSignedInWelcomeShown("12", tabA);
    const newTab = memoryStorage();
    const duplicatedTab = memoryStorage(tabA.dump());
    expect(shouldShowSignedInWelcome("12", newTab)).toBe(true);
    expect(shouldShowSignedInWelcome("12", duplicatedTab)).toBe(false);
  });

  it("a silent expiry with no observed sign-out keeps the mark, so the line does not return", () => {
    const storage = memoryStorage();
    markSignedInWelcomeShown("12", storage);
    // No sign-out was observed: nothing resets the flag.
    expect(shouldShowSignedInWelcome("12", storage)).toBe(false);
  });

  it("only an explicit reset after a successful sign-out lets the same user be welcomed again", () => {
    const storage = memoryStorage();
    markSignedInWelcomeShown("12", storage);
    resetSignedInWelcome(storage);
    expect(shouldShowSignedInWelcome("12", storage)).toBe(true);
  });

  it("a failed or unreadable storage never shows the line and never throws", () => {
    const blocked: WelcomeStorage = {
      getItem: () => { throw new Error("blocked"); },
      setItem: () => { throw new Error("blocked"); },
      removeItem: () => { throw new Error("blocked"); },
    };
    expect(shouldShowSignedInWelcome("12", blocked)).toBe(false);
    expect(markSignedInWelcomeShown("12", blocked)).toBe(false);
    expect(welcomedUserId(blocked)).toBeNull();
    expect(() => resetSignedInWelcome(blocked)).not.toThrow();
  });

  it("missing storage and missing userId never show the line", () => {
    expect(shouldShowSignedInWelcome("12", null)).toBe(false);
    expect(shouldShowSignedInWelcome(null, memoryStorage())).toBe(false);
    expect(shouldShowSignedInWelcome("", memoryStorage())).toBe(false);
    expect(markSignedInWelcomeShown("12", null)).toBe(false);
  });
});
