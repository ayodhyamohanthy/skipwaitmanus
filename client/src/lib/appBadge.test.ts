import { describe, expect, it, vi } from "vitest";
import { INSTALL_SUCCESS_EVENT, inboxUnreadCount, notifyInstallSuccess, takePendingInstallSuccess, updateAppBadge } from "./appBadge";

describe("installed app unread badge", () => {
  it("sets the actual count and preserves the native receiver", async () => {
    const badge = { setAppBadge: vi.fn(async function(this: object, count?: number) { expect(this).toBe(badge); expect(count).toBe(4); }), clearAppBadge: vi.fn(async () => undefined) };
    await updateAppBadge(4, badge);
    expect(badge.setAppBadge).toHaveBeenCalledWith(4);
  });
  it("clears at zero or sign-out rather than showing an unread dot", async () => {
    const badge = { setAppBadge: vi.fn(), clearAppBadge: vi.fn(async () => undefined) };
    await updateAppBadge(0, badge); await updateAppBadge(null, badge);
    expect(badge.clearAppBadge).toHaveBeenCalledTimes(2);
    expect(badge.setAppBadge).not.toHaveBeenCalled();
  });
  it("ignores invalid counts and unsupported devices", async () => {
    const badge = { setAppBadge: vi.fn(), clearAppBadge: vi.fn() };
    for (const count of [-1, NaN, Infinity, 1.5]) await updateAppBadge(count, badge);
    await expect(updateAppBadge(3, {})).resolves.toBeUndefined();
    expect(badge.setAppBadge).not.toHaveBeenCalled(); expect(badge.clearAppBadge).not.toHaveBeenCalled();
  });
  it("absorbs rejected and synchronously throwing browser APIs", async () => {
    await expect(updateAppBadge(3, { setAppBadge: () => Promise.reject(new Error("Denied")) })).resolves.toBeUndefined();
    await expect(updateAppBadge(0, { clearAppBadge: () => { throw new Error("Denied"); } })).resolves.toBeUndefined();
  });
  it("counts message unread values, deduplicating a thread across lists", () => {
    expect(inboxUnreadCount([{ id: 1, unreadMessageCount: 3 }, { id: 2, unreadMessageCount: 1 }], [{ id: 1, unreadMessageCount: 3 }])).toBe(4);
    expect(inboxUnreadCount([], [])).toBe(0);
  });
});

describe("a referral success waiting for the install prompt (#5167, D-1179)", () => {
  it("is kept until the prompt takes it, and taken only once", () => {
    const page = new EventTarget(); vi.stubGlobal("window", page);
    try {
      takePendingInstallSuccess();
      expect(takePendingInstallSuccess()).toBe(false);
      const listener = vi.fn(); page.addEventListener(INSTALL_SUCCESS_EVENT, listener);
      notifyInstallSuccess();
      expect(listener).toHaveBeenCalledTimes(1);
      expect(takePendingInstallSuccess()).toBe(true);
      expect(takePendingInstallSuccess()).toBe(false);
    } finally { vi.unstubAllGlobals(); }
  });
});
