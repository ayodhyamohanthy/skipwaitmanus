// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

const init = vi.fn();
vi.mock("@sentry/react", () => ({ init: (...args: unknown[]) => init(...args), captureMessage: vi.fn() }));

describe("client Sentry and our own QA traffic", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.restoreAllMocks();
    init.mockClear();
    vi.stubEnv("VITE_SENTRY_DSN", "https://key@example.invalid/1");
    delete (window as { __swQaTraffic?: boolean }).__swQaTraffic;
  });

  it("never initializes when the page was opened by our own QA walk", async () => {
    (window as { __swQaTraffic?: boolean }).__swQaTraffic = true;
    const { initClientSentry } = await import("./sentry");
    expect(await initClientSentry()).toBe(false);
    expect(init).not.toHaveBeenCalled();
  });

  it("initializes as before when the marker is absent, so a real user still reports", async () => {
    const { initClientSentry } = await import("./sentry");
    expect(await initClientSentry()).toBe(true);
    expect(init).toHaveBeenCalledTimes(1);
  });

  it("never initializes in a headless browser, so our own walks stop filing production errors", async () => {
    // 23 Dec 2026: 149 of the 155 stale-chunk events on /jobs in one window were HeadlessChrome, from walks
    // that launched Chromium without setting __swQaTraffic. A headless browser is not a person.
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 HeadlessChrome/151.0.7922.0 Safari/537.36");
    const { initClientSentry } = await import("./sentry");
    expect(await initClientSentry()).toBe(false);
    expect(init).not.toHaveBeenCalled();
  });

  it("tags the shell sha and a per-tab session id, so a count can be per person and per shell", async () => {
    vi.stubEnv("VITE_GIT_COMMIT_SHA", "a4f3ebfaa83e6cc5d57f6919ad0aabb23cfee618");
    const { initClientSentry } = await import("./sentry");
    expect(await initClientSentry()).toBe(true);
    const options = init.mock.calls[0][0] as { initialScope?: { tags?: Record<string, string> } };
    expect(options.initialScope?.tags?.shell_sha).toBe("a4f3ebfaa83e6cc5d57f6919ad0aabb23cfee618");
    expect(options.initialScope?.tags?.session_id).toMatch(/[0-9a-f-]{16,}/);
  });

  it("keeps one session id across a reload and mints a fresh one when storage refuses", async () => {
    const { clientSessionId } = await import("./sentry");
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) } as unknown as Storage;
    let minted = 0;
    const mint = () => `id-${++minted}`;
    const first = clientSessionId(storage, mint);
    expect(clientSessionId(storage, mint)).toBe(first);
    expect(minted).toBe(1);
    const refusing = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("denied"); } } as unknown as Storage;
    expect(clientSessionId(refusing, mint)).toBe("id-2");
    expect(clientSessionId(refusing, mint)).toBe("id-3");
  });
});
