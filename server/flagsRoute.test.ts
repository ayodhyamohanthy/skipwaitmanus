// @vitest-environment node
// FLAGS-endpoint: the answer a reader gets when they ask which switches this build is running with, and who is allowed
// to ask. Every refusal below is an HTTP request to a listening server, not a read of the middleware: it has to be the
// route's behaviour, not its registration.
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import express from "express";
import { afterEach, describe, expect, it } from "vitest";
import { RUNTIME_FLAG_NAMES } from "../shared/runtimeFlag";
import { RUNTIME_FLAG_DEFAULTS } from "../shared/flagReport";
import { readFlags, registerFlagsRoute } from "./flagsRoute";

type Identity = { account: { role: string } } | undefined;

/** A real server on an ephemeral port, so each case is an actual request rather than a stub. */
async function serve(identity: Identity) {
  const app = express();
  registerFlagsRoute(app, { resolveIdentity: async () => identity, releaseCommit: async () => "abc1234" });
  const server = app.listen(0);
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}/api/flags`, close: () => server.close() };
}

const saved: Record<string, string | undefined> = {};
const set = (name: string, value: string | undefined) => {
  if (!(name in saved)) saved[name] = process.env[name];
  if (value === undefined) delete process.env[name]; else process.env[name] = value;
};
afterEach(() => {
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name]; else process.env[name] = value;
    delete saved[name];
  }
});

describe("GET /api/flags: who may read the switches", () => {
  it("refuses a signed-out request", async () => {
    const server = await serve(undefined);
    try {
      const res = await fetch(server.url);
      expect(res.status).toBe(403);
      const body = await res.json() as Record<string, unknown>;
      expect(body.flags).toBeUndefined();
      expect(body.commit).toBeUndefined();
      expect(String(body.error)).toMatch(/administrator/i);
    } finally { server.close(); }
  });

  it("refuses a signed-in non-admin with the same answer", async () => {
    const server = await serve({ account: { role: "seeker" } });
    try {
      const res = await fetch(server.url);
      expect(res.status).toBe(403);
      const body = await res.json() as Record<string, unknown>;
      expect(body.flags).toBeUndefined();
    } finally { server.close(); }
  });

  it("answers a signed-in admin with every flag's value and source, and the release commit", async () => {
    const server = await serve({ account: { role: "admin" } });
    try {
      const res = await fetch(server.url);
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("no-store");
      const body = await res.json() as { flags: Record<string, { value: unknown; source: unknown }>; commit: string };
      expect(Object.keys(body.flags).sort()).toEqual([...RUNTIME_FLAG_NAMES, "DEMO_TEST_BILLING_ENABLED", "FREE_CREDITS_REQUIRE_CARD_VALIDATION"].sort());
      for (const [name, reading] of Object.entries(body.flags)) {
        expect(typeof reading.value, name).toBe("boolean");
        expect(["env", "build", "constant"]).toContain(reading.source as string);
        expect(Object.keys(reading).sort()).toEqual(["source", "value"]);
      }
      expect(body.commit).toBe("abc1234");
      expect(Object.keys(body).sort()).toEqual(["commit", "flags"]);
    } finally { server.close(); }
  });
});

describe("the flags the route reports", () => {
  it("reports the effective source: an environment value wins where the reader consults it", () => {
    set("FREE_CREDITS_REQUIRE_CARD_VALIDATION", "false");
    expect(readFlags().FREE_CREDITS_REQUIRE_CARD_VALIDATION).toEqual({ value: false, source: "env" });
    set("DEMO_TEST_BILLING_ENABLED", "true");
    expect(readFlags().DEMO_TEST_BILLING_ENABLED).toEqual({ value: true, source: "env" });
  });

  it("does not claim an environment variable that cannot be parsed", () => {
    set("FREE_CREDITS_REQUIRE_CARD_VALIDATION", "yes please");
    const unparsed = readFlags().FREE_CREDITS_REQUIRE_CARD_VALIDATION;
    expect(unparsed.source).toBe("constant");
    delete process.env.FREE_CREDITS_REQUIRE_CARD_VALIDATION;
    expect(unparsed.value).toBe(readFlags().FREE_CREDITS_REQUIRE_CARD_VALIDATION.value);
  });

  it("keeps a recorded default for every runtime flag, so a new flag fails here instead of going stale", () => {
    expect(Object.keys(RUNTIME_FLAG_DEFAULTS).sort()).toEqual([...RUNTIME_FLAG_NAMES].sort());
  });
});
