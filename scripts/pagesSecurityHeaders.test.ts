import { describe, expect, it } from "vitest";
import { isInternalAsset, isVerificationFile, onRequest, referrerPolicyFor } from "../functions/_middleware";

/**
 * Security headers the Pages middleware sets on every response. The reset page is special: its URL carries a
 * live WorkOS token until the page drops it from the address bar, and the requests the browser makes before
 * the app runs (scripts, styles, fonts) would otherwise send that URL as their Referer.
 */
async function headersFor(path: string): Promise<Headers> {
  const context = {
    request: new Request(`https://skipwait.me${path}`),
    next: async () => new Response("<!doctype html><title>SkipWait</title>", { status: 200, headers: { "content-type": "text/html; charset=utf-8" } }),
  };
  const response = await onRequest(context as never);
  return response.headers;
}

describe("Referrer-Policy", () => {
  it("is no-referrer on the reset page, with or without its token", async () => {
    expect((await headersFor("/reset-password?token=wos_reset_abc")).get("Referrer-Policy")).toBe("no-referrer");
    expect((await headersFor("/reset-password/")).get("Referrer-Policy")).toBe("no-referrer");
    expect(referrerPolicyFor("/reset-password")).toBe("no-referrer");
  });

  it("stays strict-origin-when-cross-origin everywhere else", async () => {
    for (const path of ["/", "/sign-in", "/forgot-password", "/reset-passwords", "/explore"]) {
      expect((await headersFor(path)).get("Referrer-Policy"), path).toBe("strict-origin-when-cross-origin");
    }
  });
});

describe("search-engine verification files", () => {
  async function statusFor(path: string): Promise<number> {
    const context = {
      request: new Request(`https://skipwait.me${path}`),
      next: async () => new Response("<html></html>", { status: 200, headers: { "content-type": "text/html; charset=utf-8" } }),
    };
    return (await onRequest(context as never)).status;
  }

  it("keeps a Yandex verification file at 200 while unknown paths still report 404", async () => {
    expect(isVerificationFile("/yandex_0d5935273c643aec")).toBe(true);
    expect(isVerificationFile("/yandex_0d5935273c643aec.html")).toBe(true);
    expect(await statusFor("/yandex_0d5935273c643aec")).toBe(200);
    expect(await statusFor("/yandex_not-hex")).toBe(404);
    expect(await statusFor("/anything")).toBe(404);
  });
});

describe("internal app-shell asset", () => {
  async function responseFor(path: string): Promise<Response> {
    const context = {
      request: new Request(`https://skipwait.me${path}`),
      next: async () => new Response('<!doctype html><title>SkipWait</title><div id="root"></div>', { status: 200, headers: { "content-type": "text/html; charset=utf-8" } }),
    };
    return onRequest(context as never);
  }

  it("recognises only /app-shell, with or without one trailing slash", () => {
    expect(isInternalAsset("/app-shell")).toBe(true);
    expect(isInternalAsset("/app-shell/")).toBe(true);
    expect(isInternalAsset("/app-shells")).toBe(false);
    expect(isInternalAsset("/app-shell/x")).toBe(false);
    expect(isInternalAsset("/explore")).toBe(false);
  });

  it("answers 200 for the shell with its body intact while unknown paths still report 404", async () => {
    const shell = await responseFor("/app-shell");
    expect(shell.status).toBe(200);
    expect(await shell.text()).toContain('<div id="root"></div>');
    expect((await responseFor("/anything")).status).toBe(404);
  });

  it("keeps the 200 shell out of the index with X-Robots-Tag: noindex, follow", async () => {
    expect((await responseFor("/app-shell")).headers.get("X-Robots-Tag")).toBe("noindex, follow");
    expect((await responseFor("/app-shell/")).headers.get("X-Robots-Tag")).toBe("noindex, follow");
  });
});

describe("signed-in hint cookie on the Pages HTML path (BUG-5898)", () => {
  async function responseFor(path: string, init: { method?: string; cookie?: string; contentType?: string } = {}): Promise<Response> {
    const request = new Request(`https://skipwait.me${path}`, {
      method: init.method ?? "GET",
      headers: init.cookie ? { cookie: init.cookie } : {},
    });
    const context = {
      request,
      next: async () => new Response("<!doctype html><title>SkipWait</title>", { status: 200, headers: { "content-type": init.contentType ?? "text/html; charset=utf-8" } }),
    };
    return onRequest(context as never);
  }
  const setCookies = (response: Response): string[] => {
    const headers = response.headers as Headers & { getSetCookie?: () => string[] };
    if (typeof headers.getSetCookie === "function") return headers.getSetCookie();
    const single = headers.get("set-cookie");
    return single ? [single] : [];
  };

  it("sets the readable sw_signed_in=1 hint cookie on an HTML response when the session cookie is present", async () => {
    const response = await responseFor("/inbox", { cookie: "app_session_id=session-token" });
    const cookies = setCookies(response);
    const hint = cookies.find(cookie => cookie.startsWith("sw_signed_in=")) ?? "";
    expect(hint.startsWith("sw_signed_in=1;")).toBe(true);
    expect(hint).toContain("Path=/");
    expect(hint).not.toContain("HttpOnly");
  });

  it("clears the hint cookie on an HTML response when the session cookie is gone", async () => {
    const response = await responseFor("/inbox", { cookie: "sw_signed_in=1" });
    expect(setCookies(response).some(cookie => cookie.startsWith("sw_signed_in=;"))).toBe(true);
  });

  it("leaves signed-out HTML, non-HTML assets and writes without a hint cookie", async () => {
    expect(setCookies(await responseFor("/inbox"))).toEqual([]);
    const asset = await responseFor("/assets/index-abc.js", { cookie: "app_session_id=session-token", contentType: "text/javascript; charset=utf-8" });
    expect(setCookies(asset)).toEqual([]);
    const post = await responseFor("/inbox", { method: "POST", cookie: "app_session_id=session-token" });
    expect(setCookies(post)).toEqual([]);
  });
});
