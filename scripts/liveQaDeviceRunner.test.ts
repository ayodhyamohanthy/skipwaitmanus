// @vitest-environment node
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runDevices } from "./live-qa-devices.mjs";
import { SANDBOX_COMPANY } from "./liveQaJourneyContracts.mjs";

const browserstack = ["BROWSERSTACK_USERNAME", "BROWSERSTACK_ACCESS_KEY"];
const lambdatest = ["LT_USERNAME", "LT_ACCESS_KEY"];
const passwords = ["REVIEWER_SEEKER_PASSWORD", "REVIEWER_REFERRER_PASSWORD"];
const dispatch = { GITHUB_EVENT_NAME: "workflow_dispatch", GITHUB_REF: "refs/heads/main" };
const env = { ...dispatch, ...Object.fromEntries([...browserstack, ...lambdatest, ...passwords].map(k => [k, "fixture-private"])) };
const stages = ["seeker-sign-in", "seeker-free-quote", "sandbox-request-created", "seeker-my-requests",
  "referrer-sign-in", "referrer-inbox", "referrer-private-preview", "seeker-withdrawal-refund"];
const api = "a".repeat(40), web = "b".repeat(40), leak = "fixture-private someone@example.invalid ::warning::";
const home = (sha: string) => `<meta name="git-commit" content="${sha}">`;
const ready = { ok: true, state: "ready", commitSha: api };
const fail = () => { throw Error(leak); };
const contents = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
beforeEach(() => vi.stubGlobal("fetch", vi.fn(fail)));
afterEach(() => { expect(globalThis.fetch).not.toHaveBeenCalled(); vi.unstubAllGlobals(); });

function harness(fault = "") {
  const trace: string[] = [], lines: string[] = [], scripts: string[] = [];
  const fetch = vi.fn(async (url: string, options: RequestInit) => {
    const path = new URL(url).pathname;
    const after = trace.includes("close ios");
    trace.push(`fetch ${path}`);
    if (url !== `https://skipwait.me${path}` || options.redirect !== "error" || !options.signal) fail();
    if (path === "/api/health/ready") {
      if (fault === "offline" || after && fault === "after-offline") fail();
      if (fault === "unready") return Response.json({ ...ready, state: "starting" });
      if (fault === "oversized") return Response.json({ ...ready, unexpected: "x".repeat(65_536) });
      if (fault === "malformed") return Response.json({ ...ready, commitSha: [api] });
      return Response.json(after && fault === "api" ? { ...ready, commitSha: web } : ready);
    }
    if (path === "/") return new Response(home(fault === "bad-meta" ? leak : after && fault === "web" ? api : web),
      { status: fault === "http" ? 503 : 200 });
    if (path === "/api/companies") return Response.json({ companies: [{ slug: "other-company" }] });
    if (path.startsWith("/api/companies/")) return Response.json({ company: { slug: path.split("/").at(-1),
      referrerPresence: fault === "none-eligible" || fault === "directory" && path.endsWith("/wipro") ? "present" : "none" } });
    return fail();
  });
  const device = (platform: string) => {
    let path = "", more = false, dismissed = false;
    const script = async (source: string, ...args: (string | string[] | boolean)[]) => {
      scripts.push(source);
      new Function(source); // W3C script body must compile. No browser code runs here.
      const labels = args.find(Array.isArray);
      if (labels) {
        const referrer = path.endsWith("referrer");
        if ((referrer && fault === "referrer-off") || (dismissed && fault === "stuck")) return null;
        const signIn = referrer ? "Sign in with Face ID / fingerprint" : more ? "Use a saved passkey" : "More ways to sign in";
        const chosen = path.startsWith("/explore/") ? "Share company page" : path === "/ask" ? "Paste job link" : signIn;
        trace.push(`label ${chosen}`);
        if (chosen === "More ways to sign in") more = true;
        return labels.includes(chosen) ? chosen : null;
      }
      if (source.includes("auth.me")) {
        trace.push(dismissed ? "identity-after" : "identity-before");
        if (!source.includes(".value === ''") || !source.includes(".json === null")) fail();
        return fault !== (dismissed ? "signed-in" : "already-signed-in") && fault !== (dismissed ? "filled-after" : "filled-before");
      }
      if (source.includes("navigator.")) trace.push(`fixture ${args.includes(SANDBOX_COMPANY.jobUrl)}`);
      if (source.includes(".value")) return fault !== (args.includes(SANDBOX_COMPANY.jobUrl) ? "wrong-link" : "not-empty");
      return true;
    };
    return {
      async go(url: string) { path = url; trace.push(`go ${url}`); },
      async wait(css: string) {
        trace.push(`wait ${css}`);
        if (fault === "write-failed" && css.includes("data-written")) fail();
      },
      async click(css: string) { trace.push(`tap ${css}`); },
      execute: script, asyncScript: script,
      async native(kind: string) {
        trace.push(`${platform} native ${kind}`);
        if (platform === "android" && fault === kind) fail();
        dismissed = true;
      },
    };
  };
  type Work = (phone: ReturnType<typeof device>) => Promise<void>;
  const openSession = vi.fn(async ({ platform, provider }: { platform: string; provider: string }, work: Work) => {
    trace.push(`open ${platform} ${provider}`);
    if (fault === "no-device") return;
    try { await work(device(platform)); } finally {
      trace.push(`close ${platform}`);
      if (platform === "ios" && fault === "teardown") fail();
    }
  });
  const requests = vi.fn(async ({ session, record }: { session: (work: Work) => Promise<void>; record: (step: string) => void }) => {
    await session(async () => {
      if (fault === "provider") fail();
      if (fault === "extra") record("fixture-private");
      (fault === "incomplete" ? stages.slice(0, -1) : fault === "order" ? [...stages].reverse() : stages).forEach(record);
    });
  });
  const run = async (journey = "requests", override: object = {}) => {
    const result = await runDevices({ env, journey, freeConfirmed: "true", fetch, requests, openSession,
      log: (line: string) => lines.push(line), ...override });
    expect(JSON.stringify([result, lines])).not.toMatch(/fixture-private|example\.invalid|::warning::/);
    return result.code;
  };
  return { run, trace, lines, scripts, requests, openSession };
}

describe("device QA dispatch", () => {
  it("binds blank, workflow-only secrets to just the selected provider on manual main runs", () => {
    const workflow = contents(".github/workflows/live-qa-devices.yml"), example = contents(".env.example");
    expect(workflow).toMatch(/^on:\n  workflow_dispatch:/m);
    expect(workflow).toContain("github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main'");
    expect(workflow).toContain("options: [requests, native, passkeys, all]");
    expect(workflow).toContain("default: false");
    const steps = workflow.split(/\n      - name: /).filter(step => step.includes("node scripts/live-qa-devices.mjs"));
    expect(steps).toHaveLength(2);
    for (const step of steps) {
      const bs = step.includes("inputs.provider == 'browserstack'");
      expect(step).toContain('node scripts/live-qa-devices.mjs "$PROVIDER" "$JOURNEY" "$FREE_CONFIRMED"');
      for (const key of [...(bs ? browserstack : lambdatest), ...passwords]) {
        expect(step).toContain(`${key}: \${{ secrets.${key} }}`);
        expect(example).toMatch(new RegExp(`^${key}=$`, "m"));
        expect(contents("src/worker.ts")).not.toMatch(new RegExp(`\\b${key}\\b`));
      }
      for (const key of bs ? lambdatest : browserstack) expect(step).not.toContain(key);
    }
  });

  it.each([{ provider: leak }, { journey: "automatic" }, { freeConfirmed: "TRUE" }, { freeConfirmed: true },
    { env: { ...env, GITHUB_REF: "refs/heads/test" } }, { env: { ...env, GITHUB_EVENT_NAME: "push" } }])(
    "refuses invalid inputs before I/O (%#)", async override => {
      const h = harness();
      expect(await h.run("requests", override)).toBe(1);
      expect(h.trace).toEqual([]);
    });

  it.each(["browserstack", "lambdatest"])("names all absent %s secrets even for native-only runs", async provider => {
    const h = harness();
    expect(await h.run("native", { provider, env: dispatch })).toBe(1);
    expect(h.trace).toEqual([]);
    expect(h.lines.join(" ").match(/\b[A-Z_]+(?:USERNAME|ACCESS_KEY|PASSWORD)\b/g))
      .toEqual([...(provider === "browserstack" ? browserstack : lambdatest), ...passwords]);
  });
});

describe("device evidence", () => {
  it("runs serially inside a bounded canonical release pair and reports ordered request proof", async () => {
    const h = harness();
    expect(await h.run()).toBe(0);
    expect(h.trace).toEqual(["fetch /api/health/ready", "fetch /", "open android browserstack", "close android",
      "open ios browserstack", "close ios", "fetch /api/health/ready", "fetch /"]);
    for (const sha of [api, web]) expect(h.lines.filter(line => line.includes(sha))).toHaveLength(2);
    for (const stage of stages) expect(h.lines.filter(line => line.includes(stage))).toHaveLength(2);
  });

  it.each(["unready", "malformed", "oversized", "bad-meta", "http", "offline"])("stops before a session on %s", async fault => {
    const h = harness(fault);
    expect(await h.run()).toBe(1);
    expect(h.openSession).not.toHaveBeenCalled();
  });

  it.each(["incomplete", "extra", "order", "no-device", "teardown", "provider", "web", "api", "after-offline"])(
    "fails closed and rechecks release after %s without leaking provider output", async fault => {
      const h = harness(fault);
      expect(await h.run()).toBe(1);
      expect(h.trace.at(-1)).toMatch(/^fetch /);
      expect(h.lines.join(" ")).toContain("FAIL");
      if (fault === "teardown") expect(h.lines.join("\n")).toMatch(/ios .*requests.*FAIL/);
    });

  it("taps company sharing, paste and both sign-in roles on each device, receiving only on Android", async () => {
    const h = harness("directory");
    expect(await h.run("all", { provider: "lambdatest" })).toBe(0);
    expect(h.requests).toHaveBeenCalledTimes(2);
    expect(h.trace.filter(s => s.includes(" native "))).toEqual(["android native share", "android native receive",
      "android native passkey", "android native passkey", "ios native share", "ios native passkey", "ios native passkey"]);
    expect(h.trace.filter(s => s.startsWith("open ")).every(s => s.endsWith("lambdatest"))).toBe(true);
    for (const action of ["go /explore/other-company", "label Share company page", "go /ask", "label Paste job link",
      "go /sign-in?intent=seeker", "go /sign-in?intent=referrer", "label More ways to sign in"]) {
      expect(h.trace.filter(s => s === action)).toHaveLength(2);
    }
    expect(h.trace.filter(s => s.startsWith("identity-"))).toEqual(Array(4).fill(["identity-before", "identity-after"]).flat());
    expect(h.trace.filter(s => s === "fixture true")).toHaveLength(3);
    expect(h.trace.filter(s => s.startsWith("tap "))).toHaveLength(13);
    expect(h.scripts.join(" ")).toMatch(/navigator\.clipboard\.writeText/);
    expect(h.scripts.join(" ")).toContain("navigator.share");
    expect(h.scripts.join(" ")).not.toMatch(/readText|\.click\(|credentials\.create|\.value\s*=[^=]/);
  });

  it.each([["share", "share"], ["receive", "receive"], ["wrong-link", "paste"], ["none-eligible", "share"],
    ["not-empty", "paste"], ["write-failed", "paste"], ["stuck", "seeker"], ["already-signed-in", "seeker"],
    ["filled-before", "seeker"], ["filled-after", "seeker"], ["passkey", "seeker"], ["referrer-off", "referrer"], ["signed-in", "seeker"]])(
    "isolates and reports missing %s proof", async (fault, failed) => {
      const h = harness(fault);
      expect(await h.run(["seeker", "referrer"].includes(failed) ? "passkeys" : "native")).toBe(1);
      expect(h.requests).not.toHaveBeenCalled();
      expect(h.lines.some(s => s.includes("android") && s.includes(failed) && s.includes("FAIL"))).toBe(true);
      expect(h.trace.filter(s => s.startsWith("open "))).toHaveLength(h.trace.filter(s => s.startsWith("close ")).length);
      if (fault === "receive") expect(h.lines.join(" ")).toMatch(/installed/i);
      if (fault === "referrer-off") expect(h.lines.join("\n")).toMatch(/ios .*seeker.*ok/);
      if (fault === "share") expect(h.lines.join("\n")).toMatch(/android .*paste.*ok/);
      if (fault === "already-signed-in" || fault === "filled-before") expect(h.trace.join(" ")).not.toContain("native passkey");
      if (fault === "write-failed") expect(h.trace).not.toContain("go /ask");
    });
});
