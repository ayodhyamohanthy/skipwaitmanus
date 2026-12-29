// FLAGS-endpoint: the answer a reader gets when they ask which switches this build is running with. Booleans and
// sources only; the source is the effective one, so a variable that is set but unreadable never claims to be the reason.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RUNTIME_FLAG_NAMES } from "../shared/runtimeFlag";
import { RUNTIME_FLAG_DEFAULTS } from "../shared/flagReport";
import { readFlags, registerFlagsRoute } from "./flagsRoute";

const app = () => { const a = express(); registerFlagsRoute(a); return a; };
const saved: Record<string, string | undefined> = {};
const set = (name: string, value: string | undefined) => { if (!(name in saved)) saved[name] = process.env[name]; if (value === undefined) delete process.env[name]; else process.env[name] = value; };
afterEach(() => { for (const [name, value] of Object.entries(saved)) { if (value === undefined) delete process.env[name]; else process.env[name] = value; delete saved[name]; } });

describe("GET /api/flags", () => {
  it("answers every runtime flag plus the two compile-time switches, and nothing else", async () => {
    const res = await request(app()).get("/api/flags");
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(Object.keys(res.body.flags).sort()).toEqual([...RUNTIME_FLAG_NAMES, "DEMO_TEST_BILLING_ENABLED", "FREE_CREDITS_REQUIRE_CARD_VALIDATION"].sort());
  });

  it("emits booleans and source strings only - no values, no literals, no config dump", async () => {
    const res = await request(app()).get("/api/flags");
    for (const [name, reading] of Object.entries(res.body.flags as Record<string, { value: unknown; source: unknown }>)) {
      expect(typeof reading.value, name).toBe("boolean");
      expect(["env", "build", "constant"]).toContain(reading.source as string);
      expect(Object.keys(reading).sort()).toEqual(["source", "value"]);
    }
    expect(typeof res.body.commit).toBe("string");
    expect(Object.keys(res.body).sort()).toEqual(["commit", "flags"]);
  });

  it("reports the effective source: an environment value wins where the reader consults it", () => {
    set("FREE_CREDITS_REQUIRE_CARD_VALIDATION", "false");
    expect(readFlags().FREE_CREDITS_REQUIRE_CARD_VALIDATION).toEqual({ value: false, source: "env" });
    set("DEMO_TEST_BILLING_ENABLED", "true");
    expect(readFlags().DEMO_TEST_BILLING_ENABLED).toEqual({ value: true, source: "env" });
  });

  it("does not claim an environment variable that cannot be parsed", () => {
    set("FREE_CREDITS_REQUIRE_CARD_VALIDATION", "yes please");
    const reading = readFlags().FREE_CREDITS_REQUIRE_CARD_VALIDATION;
    expect(reading.source).toBe("constant");
    expect(reading.value).toBe(freeCreditsDefault());
  });

  it("keeps a recorded default for every runtime flag, so a new flag fails here instead of going stale", () => {
    expect(Object.keys(RUNTIME_FLAG_DEFAULTS).sort()).toEqual([...RUNTIME_FLAG_NAMES].sort());
  });
});

function freeCreditsDefault() { const savedEnv = process.env.FREE_CREDITS_REQUIRE_CARD_VALIDATION; delete process.env.FREE_CREDITS_REQUIRE_CARD_VALIDATION; const value = readFlags().FREE_CREDITS_REQUIRE_CARD_VALIDATION.value; if (savedEnv !== undefined) process.env.FREE_CREDITS_REQUIRE_CARD_VALIDATION = savedEnv; return value; }
