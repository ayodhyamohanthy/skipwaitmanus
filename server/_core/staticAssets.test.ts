import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { COOKIE_NAME } from "@shared/const";
import { SIGNED_IN_HINT_COOKIE, signedInHintCookie } from "./staticAssets";

function app() {
  const server = express();
  server.use(signedInHintCookie);
  server.get("*", (_req, res) => res.type("html").send("<html></html>"));
  return server;
}

describe("signedInHintCookie (PERF-phone-budget-2500-next)", () => {
  it("sets the readable signed-in hint cookie on an HTML response when the session cookie is present", async () => {
    const response = await request(app()).get("/queue").set("Cookie", `${COOKIE_NAME}=session-token`);
    const cookies = response.headers["set-cookie"] ?? [];
    expect(cookies.some(cookie => cookie.startsWith(`${SIGNED_IN_HINT_COOKIE}=1;`))).toBe(true);
    const hint = cookies.find(cookie => cookie.startsWith(`${SIGNED_IN_HINT_COOKIE}=`)) ?? "";
    expect(hint).toContain("Path=/");
    expect(hint).not.toContain("HttpOnly");
  });

  it("clears the hint cookie on an HTML response when the session cookie is gone", async () => {
    const response = await request(app()).get("/queue").set("Cookie", `${SIGNED_IN_HINT_COOKIE}=1`);
    const cookies = response.headers["set-cookie"] ?? [];
    expect(cookies.some(cookie => cookie.startsWith(`${SIGNED_IN_HINT_COOKIE}=;`))).toBe(true);
  });

  it("leaves signed-out visitors without a hint cookie and never touches asset responses", async () => {
    const signedOut = await request(app()).get("/queue");
    expect(signedOut.headers["set-cookie"]).toBeUndefined();
    const asset = await request(app()).get("/assets/index-abc.js").set("Cookie", `${COOKIE_NAME}=session-token`);
    expect(asset.headers["set-cookie"]).toBeUndefined();
  });
});
