// @vitest-environment node
// OPS-live-qa-runner (D-373 (3)): signed-in live QA runs in GitHub Actions with the demo accounts, so no session needs
// the passwords. Everything here runs on fixtures: a fake browser, a fake fetch and no network.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { bugsFromSummary, planIssueActions } from "./qa-file-bugs.mjs";
import {
  ACCOUNTS, ORIGIN, ROUTES, VIEWPORTS, captureName, exitCodeOf, judgeRoute, markdownOf, parseRoles, redactor, runLiveQa, signInMessage,
} from "./live-qa-signed-in.mjs";

const root = path.resolve(__dirname, "..");
const SOURCE = readFileSync(path.join(root, "scripts/live-qa-signed-in.mjs"), "utf8");
const WORKFLOW = readFileSync(path.join(root, ".github/workflows/live-qa.yml"), "utf8");
const SEEKER_PW = "seeker-fixture-password-0001";
const REFERRER_PW = "referrer-fixture-password-02";
const EMPLOYER_PW = "employer-fixture-password-03";
const API_SHA = "a".repeat(40);
const WEB_SHA = "b".repeat(40);

type PageScript = { status?: number; pageError?: string; consoleError?: string; failed5xx?: boolean; failed4xx?: string; sideways?: boolean; finalPath?: string; accountMenuButtonVisible?: boolean; accountMenuButtonLate?: boolean; signOutVisible?: boolean; throws?: string; savedStatus?: number; savedNetworkFailure?: boolean; savedRenderError?: boolean; savedNeverSettles?: boolean; savedSideways?: boolean; homeNeverSettles?: boolean; homeRenderError?: boolean; homeDisappears?: boolean; homePathAfterSettle?: string };
type ScreenshotOptions = { path: string; fullPage: boolean; animations?: "disabled" | "allow" };
type ReadResponse = { status: () => number; ok: () => boolean; url: () => string; request: () => { method: () => string } };
type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };
type IdentityScript = { status?: number; body?: JsonValue; throws?: string; jsonError?: string };
type IdentityReadOptions = { failOnStatusCode: boolean; maxRedirects: number; timeout: number; headers: Record<string, string> };
const OWN_HOMES = {
  seeker: { path: "/explore", ready: '[data-skipwait-screen="find-a-referral"] [data-testid="goal-directory-summary"], [data-skipwait-screen="find-a-referral"] [data-testid="goal-empty-state"]' },
  referrer: { path: "/referrer-home", ready: '[data-skipwait-screen="referrer-home"] #referrer-requests-heading' },
} as const;
const identityBody = (email: string = ACCOUNTS.seeker.email, id = 21) => ({ result: { data: { json: { id, email } } } });

/** A fake Playwright: records every call so the tests can prove what was (and was not) requested. */
function harness({ signIn = { seeker: 200, referrer: 200, employer: 200 } as Record<string, number>, pages = {} as Record<string, PageScript>, identities = {} as Record<string, IdentityScript[]>, echoPasswordInError = false } = {}) {
  const calls: string[] = [];
  const files = new Map<string, string>();
  const lines: string[] = [];
  const summaries: string[] = [];
  const outputs: string[] = [];
  const screenshots: ScreenshotOptions[] = [];
  const identityReads: { url: string; options: IdentityReadOptions }[] = [];
  const launch = async () => ({
    newContext: async () => {
      let role = "", identityRead = 0;
      return {
        request: {
          get: async (url: string, options: IdentityReadOptions) => {
            calls.push(`GET ${url} ${role} ${++identityRead}`);
            identityReads.push({ url, options });
            const script = identities[role]?.[identityRead - 1] ?? {};
            if (script.throws) throw new Error(script.throws);
            return { status: () => script.status ?? 200, json: async () => {
              if (script.jsonError) throw new Error(script.jsonError);
              return Object.hasOwn(script, "body") ? script.body : identityBody(`${role}@reviewer.skipwait.me`, role === "seeker" ? 21 : 22);
            } };
          },
          post: async (url: string, opts: { data: { email: string; password: string } }) => {
            role = opts.data.email.split("@")[0];
            calls.push(`POST ${url} ${opts.data.email}`);
            return { status: () => signIn[role] };
          },
        },
        newPage: async () => {
          const handlers: Record<string, (arg: unknown) => void> = {};
          let width = 0, current = "", navigationRoute = "", menuOpen = false, savedOpen = false, savedSettled = false;
          let savedResponse: (() => void) | undefined;
          const appeared = new Set<string>(); // QA-account-menu-wait: a late button shows once waited for
          const pageScript = () => pages[`${role}${navigationRoute}@${width}`] ?? pages[`${role}${navigationRoute}`] ?? {};
          return {
            setViewportSize: async (v: { width: number }) => { width = v.width; },
            on: (event: string, fn: (arg: unknown) => void) => { handlers[event] = fn; },
            goto: async (url: string) => {
              calls.push(`GOTO ${url} ${width}`);
              current = navigationRoute = new URL(url).pathname;
              savedOpen = false; savedSettled = false;
              const s = pages[`${role}${current}@${width}`] ?? pages[`${role}${current}`] ?? {};
              if (s.throws) throw new Error(echoPasswordInError ? `${s.throws} ${SEEKER_PW}` : s.throws);
              if (s.pageError) handlers.pageerror?.(new Error(echoPasswordInError ? `${s.pageError} ${SEEKER_PW}` : s.pageError));
              if (s.consoleError) handlers.console?.({ type: () => "error", text: () => s.consoleError });
              if (s.failed5xx) handlers.response?.({ status: () => 502, url: () => `${ORIGIN}/api/x?token=abc`, request: () => ({ method: () => "GET" }) });
              if (s.failed4xx) handlers.response?.({ status: () => 400, url: () => s.failed4xx, request: () => ({ method: () => "POST" }) });
              if (s.finalPath) current = s.finalPath;
              return { status: () => s.status ?? 200 };
            },
            waitForLoadState: async () => { if (savedOpen) calls.push(`IDLE Saved alerts ${role}${current}@${width}`); },
            waitForURL: async (expected: string, opts: { timeout: number; waitUntil: string }) => {
              calls.push(`WAIT own home ${role}@${width} ${expected} ${opts.timeout}`);
              current = pageScript().finalPath ?? (role === "seeker" ? OWN_HOMES.seeker.path : OWN_HOMES.referrer.path);
              if (new URL(current, ORIGIN).href !== expected) throw new Error(`unexpected private destination ${current}`);
            },
            waitForResponse: (predicate: (response: ReadResponse) => boolean, opts: { timeout: number }) => new Promise<ReadResponse>((resolve, reject) => {
              calls.push(`WAIT saved response ${role}${current}@${width} ${opts.timeout}`);
              savedResponse = () => {
                if (pageScript().savedNetworkFailure) { reject(new Error(`network failure ${SEEKER_PW} ?token=private`)); return; }
                const status = pageScript().savedStatus ?? 200;
                const response = { status: () => status, ok: () => status >= 200 && status < 300, url: () => `${ORIGIN}/api/seeker-alerts`, request: () => ({ method: () => "GET" }) };
                if (!predicate(response)) { reject(new Error("unexpected response predicate")); return; }
                handlers.response?.(response); resolve(response);
              };
            }),
            title: async () => `Title ${current}`,
            url: () => new URL(current, ORIGIN).href,
            evaluate: async () => Boolean(pageScript().sideways || (savedOpen && pageScript().savedSideways)),
            locator: (selector: string) => {
              if (Object.values(OWN_HOMES).some(home => home.ready === selector)) {
                const ready = {
                  first: () => ready,
                  waitFor: async (opts: { state: string; timeout: number }) => {
                    calls.push(`SETTLE own home ${role}${current}@${width} ${opts.timeout}`);
                    if (pageScript().homeNeverSettles || pageScript().homeRenderError) throw new Error("private home is loading or failed");
                    if (pageScript().homePathAfterSettle) current = pageScript().homePathAfterSettle ?? current;
                  },
                  isVisible: async () => !pageScript().homeDisappears,
                };
                return ready;
              }
              if (selector !== '[data-skipwait-saved-alerts="live"]') throw new Error("unexpected selector");
              const terminal = {
                or: () => terminal, first: () => terminal,
                waitFor: async (opts: { state: string; timeout: number }) => {
                  calls.push(`SETTLE Saved alerts ${role}${current}@${width} ${opts.timeout}`);
                  if (!savedOpen || pageScript().savedNeverSettles) throw new Error("saved alerts still loading");
                  savedSettled = true;
                },
                isVisible: async () => Boolean(pageScript().savedNetworkFailure || pageScript().savedRenderError || (pageScript().savedStatus ?? 200) >= 400),
              };
              return { getByRole: () => terminal };
            },
            getByRole: (roleName: string, options: { name: string; exact?: boolean }) => {
              const key = `${role}${current}@${width}`;
              calls.push(`LOCATOR ${roleName} ${options.name} ${key}`);
              if (roleName === "button" && options.name === "Saved alerts" && options.exact === true) {
                return { click: async () => {
                  calls.push(`CLICK Saved alerts ${key}`); savedOpen = true;
                  calls.push(`GET ${ORIGIN}/api/seeker-alerts`); savedResponse?.();
                } };
              }
              if (roleName === "button" && options.name === "Account menu" && options.exact === true) {
                return {
                  waitFor: async (opts: { state: string; timeout: number }) => {
                    calls.push(`WAIT Account menu ${key} ${opts.state} ${opts.timeout}`);
                    if (pageScript().accountMenuButtonVisible === false) throw new Error("button not visible");
                    appeared.add(key);
                  },
                  isVisible: async () => {
                    calls.push(`VISIBLE Account menu ${key}`);
                    const s = pageScript();
                    if (s.accountMenuButtonVisible === false) return false;
                    return s.accountMenuButtonLate ? appeared.has(key) : true;
                  },
                  click: async () => { calls.push(`CLICK Account menu ${key}`); menuOpen = true; },
                };
              }
              if (roleName === "menuitem" && options.name === "Sign out" && options.exact === true) {
                return {
                  waitFor: async (opts: { state: string; timeout: number }) => {
                    calls.push(`WAIT Sign out ${key} ${opts.state} ${opts.timeout}`);
                    if (!menuOpen || pageScript().signOutVisible === false) throw new Error("menu item not visible");
                  },
                };
              }
              throw new Error("unexpected role locator");
            },
            keyboard: { press: async (key: string) => { calls.push(`KEY ${key} ${role}${current}@${width}`); menuOpen = false; } },
            screenshot: async (o: ScreenshotOptions) => {
              if (o.path.includes("alerts-saved-") && !savedSettled) throw new Error("saved capture before settled view");
              screenshots.push({ ...o }); calls.push(`SCREENSHOT ${o.path}`); files.set(o.path, "png");
            },
            close: async () => {},
          };
        },
        close: async () => {},
      };
    },
    close: async () => {},
  });
  const io = {
    launch,
    fetchText: async (url: string) => {
      calls.push(`FETCH ${url}`);
      if (url === `${ORIGIN}/api/health/ready`) return JSON.stringify({ ok: true, state: "ready", service: "skipwait-api", commitSha: API_SHA });
      if (url === `${ORIGIN}/`) return `<html><head><meta name="git-commit" content="${WEB_SHA}"></head></html>`;
      throw new Error(`unexpected fetch ${url}`);
    },
    mkdir: async () => {},
    writeFile: async (p: string, text: string) => { files.set(p, text); },
    appendSummary: async (text: string) => { summaries.push(text); },
    setOutput: async (text: string) => { outputs.push(text); },
    log: (line: string) => { lines.push(line); },
    outDir: "live-qa",
  };
  return { io, calls, files, lines, summaries, outputs, screenshots, identityReads };
}
const run = (h: ReturnType<typeof harness>, extra: object = {}) =>
  runLiveQa({ roles: ["seeker", "referrer"], passwords: { seeker: SEEKER_PW, referrer: REFERRER_PW }, trigger: "workflow_dispatch", ...h.io, ...extra });
const everything = (h: ReturnType<typeof harness>) => [...h.lines, ...h.summaries, ...h.outputs, ...h.files.values()].join("\n");

describe("canonical root own-home journey", () => {
  it("verifies the same exact demo identity around each settled home at both widths before capturing and checking Sign out", async () => {
    const h = harness();
    const { code, summary } = await run(h);
    expect(code).toBe(0);
    expect(h.identityReads).toHaveLength(8);
    expect(h.identityReads).toEqual(Array.from({ length: 8 }, () => ({
      url: `${ORIGIN}/api/trpc/auth.me`,
      options: { failOnStatusCode: false, maxRedirects: 0, timeout: 30000, headers: { "cache-control": "no-cache" } },
    })));
    for (const role of ["seeker", "referrer"] as const) {
      const ownHome = OWN_HOMES[role].path;
      const result = summary.roles.find((r: { role: string }) => r.role === role);
      expect(result.complete).toBe(true);
      expect(result.routes.filter((r: { route: string }) => r.route === "/")).toMatchObject(VIEWPORTS.map(({ width }) => ({
        route: "/", width, status: 200, title: `Title ${ownHome}`, finalPath: ownHome,
        capture: `${role}/home-${width}.png`, accountMenuCapture: `${role}/home-${width}-account-menu.png`, fails: [], findings: [],
      })));
      for (const [index, { width }] of VIEWPORTS.entries()) {
        const identityBefore = h.calls.indexOf(`GET ${ORIGIN}/api/trpc/auth.me ${role} ${index * 2 + 1}`);
        const navigation = h.calls.indexOf(`GOTO ${ORIGIN}/ ${width}`, identityBefore);
        const redirected = h.calls.indexOf(`WAIT own home ${role}@${width} ${ORIGIN}${ownHome} 30000`);
        const settled = h.calls.indexOf(`SETTLE own home ${role}${ownHome}@${width} 10000`);
        const identityAfter = h.calls.indexOf(`GET ${ORIGIN}/api/trpc/auth.me ${role} ${index * 2 + 2}`);
        const capture = h.calls.indexOf(`SCREENSHOT live-qa/${role}/home-${width}.png`);
        expect(navigation).toBeGreaterThan(identityBefore);
        expect(redirected).toBeGreaterThan(navigation);
        expect(settled).toBeGreaterThan(redirected);
        expect(identityAfter).toBeGreaterThan(settled);
        expect(capture).toBeGreaterThan(identityAfter);
        expect(h.calls.indexOf(`CLICK Account menu ${role}${ownHome}@${width}`, capture)).toBeGreaterThan(capture);
        expect(h.screenshots).toContainEqual({ path: `live-qa/${role}/home-${width}.png`, fullPage: true, animations: "disabled" });
      }
    }
    expect(h.calls.filter(c => /^(POST|PUT|PATCH|DELETE) /.test(c))).toEqual([
      `POST ${ORIGIN}/api/auth/reviewer/sign-in ${ACCOUNTS.seeker.email}`,
      `POST ${ORIGIN}/api/auth/reviewer/sign-in ${ACCOUNTS.referrer.email}`,
    ]);
    expect(h.calls.filter(c => c.startsWith("GET ")).every(c => c.startsWith(`GET ${ORIGIN}/api/trpc/auth.me `) || c === `GET ${ORIGIN}/api/seeker-alerts`)).toBe(true);
    expect(h.calls.some(c => c.startsWith("CLICK Sign out"))).toBe(false);
    expect(everything(h)).not.toContain("@reviewer.skipwait.me");
    expect(JSON.parse(h.files.get("live-qa/summary.json") ?? "{}")).toEqual(summary);
  });

  it.each([
    { label: "superjson", body: identityBody() },
    { label: "plain", body: { result: { data: { id: 21, email: ACCOUNTS.seeker.email } } } },
    { label: "single-call batch", body: [identityBody()] },
  ])("accepts the current auth.me $label envelope without retaining its fields", async ({ body }) => {
    const h = harness({ identities: { seeker: [{ body }, { body }, { body }, { body }] } });
    const { code } = await run(h, { roles: ["seeker"] });
    expect(code).toBe(0);
    expect(h.identityReads).toHaveLength(4);
    expect(everything(h)).not.toContain(ACCOUNTS.seeker.email);
  });

  it.each([
    { label: "unauthorized", script: { status: 401 } },
    { label: "server failure", script: { status: 503 } },
    { label: "redirect", script: { status: 302 } },
    { label: "signed out", script: { body: { result: { data: { json: null } } } } },
    { label: "wrong account", script: { body: identityBody("private-person@example.test") } },
    { label: "wrong role", script: { body: identityBody(ACCOUNTS.referrer.email) } },
    { label: "no account ID", script: { body: { result: { data: { json: { email: ACCOUNTS.seeker.email } } } } } },
    { label: "invalid account ID", script: { body: identityBody(ACCOUNTS.seeker.email, 0) } },
    { label: "unsafe account ID", script: { body: identityBody(ACCOUNTS.seeker.email, Number.MAX_SAFE_INTEGER + 1) } },
    { label: "malformed envelope", script: { body: { email: ACCOUNTS.seeker.email } } },
    { label: "ambiguous batch", script: { body: [identityBody(), identityBody()] } },
    { label: "request failure", script: { throws: `identity request private-person@example.test ${SEEKER_PW} ?token=private` } },
    { label: "malformed JSON", script: { jsonError: `identity response private-person@example.test ${SEEKER_PW} ?token=private` } },
  ])("fails closed on $label before navigation and leaves unchecked route issues open", async ({ script }) => {
    const h = harness({ identities: { seeker: [script] } });
    const { code, summary } = await run(h);
    expect(code).toBe(1);
    expect(summary.roles[0]).toMatchObject({ role: "seeker", signIn: { ok: true }, complete: false, routes: [
      { route: "/", width: 1280, capture: null, fails: ["own home: expected demo identity could not be verified before navigation"] },
    ] });
    expect(h.calls[h.calls.indexOf(`GET ${ORIGIN}/api/trpc/auth.me seeker 1`) + 1]).toBe(`POST ${ORIGIN}/api/auth/reviewer/sign-in ${ACCOUNTS.referrer.email}`);
    expect(h.screenshots.some(s => s.path.startsWith("live-qa/seeker/"))).toBe(false);
    expect(summary.roles[1].complete).toBe(true);
    expect(everything(h)).not.toMatch(/private-person|@reviewer\.skipwait\.me|token=private|identity request|identity response|seeker-fixture-password/);
    const actions = planIssueActions({ summary, openIssues: [{ number: 8, body: "<!-- live-qa-key: seeker:/plans -->" }], runUrl: "fixture-run" });
    expect(actions.some(action => action.kind === "close")).toBe(false);
    expect(bugsFromSummary(summary).map(bug => bug.key)).toEqual(["seeker:/"]);
  });

  it.each([
    { label: "another identity", script: { body: identityBody("private-person@example.test") } },
    { label: "a different ID with the same email", script: { body: identityBody(ACCOUNTS.seeker.email, 99) } },
    { label: "expired session", script: { body: null } },
    { label: "failed verification", script: { throws: `private-person@example.test ${SEEKER_PW}` } },
  ])("suppresses captures when the settled home has $label", async ({ script }) => {
    const h = harness({ identities: { seeker: [{}, script] } });
    const { code, summary } = await run(h, { roles: ["seeker"] });
    expect(code).toBe(1);
    expect(summary.roles[0].complete).toBe(false);
    expect(summary.roles[0].routes).toHaveLength(1);
    expect(summary.roles[0].routes[0].fails).toEqual(["own home: expected demo identity changed or could not be verified after settling"]);
    expect(h.screenshots).toEqual([]);
    expect(h.calls.some(c => c.startsWith("CLICK "))).toBe(false);
    expect(everything(h)).not.toMatch(/private-person|@reviewer\.skipwait\.me|seeker-fixture-password/);
  });

  it.each([
    { label: "landing that never redirects", script: { finalPath: "/" } },
    { label: "sign-in redirect", script: { finalPath: "/sign-in?token=private" } },
    { label: "another role's home", script: { finalPath: "/referrer-home" } },
    { label: "another origin", script: { finalPath: "https://elsewhere.test/explore?token=private" } },
    { label: "loading shell", script: { homeNeverSettles: true } },
    { label: "load error", script: { homeRenderError: true } },
    { label: "disappearing loaded content", script: { homeDisappears: true } },
    { label: "redirect after settling", script: { homePathAfterSettle: "/sign-in?token=private" } },
  ])("rejects a $label without exposing a private destination or capturing an incomplete home", async ({ script }) => {
    const h = harness({ pages: { "seeker/@1280": script } });
    const { code, summary } = await run(h, { roles: ["seeker"] });
    expect(code).toBe(1);
    expect(summary.roles[0].complete).toBe(false);
    expect(summary.roles[0].routes).toHaveLength(1);
    expect(summary.roles[0].routes[0].fails).toEqual(["own home: expected home did not settle at /explore"]);
    expect(h.screenshots).toEqual([]);
    expect(h.calls.some(c => c.startsWith("CLICK "))).toBe(false);
    expect(everything(h)).not.toMatch(/token=private|elsewhere\.test|private destination/);
  });

  it("fails a root document error before capture and retains its HTTP evidence", async () => {
    const h = harness({ pages: { "seeker/@1280": { status: 503 } } });
    const { code, summary } = await run(h, { roles: ["seeker"] });
    expect(code).toBe(1);
    expect(summary.roles[0]).toMatchObject({ complete: false, routes: [{ route: "/", status: 503, capture: null,
      fails: ["own home: root document did not answer 200", "document answered 503"],
    }] });
    expect(h.screenshots).toEqual([]);
  });

  it("stops after a phone root failure and preserves already-checked desktop evidence", async () => {
    const h = harness({ pages: { "referrer/@390": { homeNeverSettles: true } } });
    const { code, summary } = await run(h, { roles: ["referrer"] });
    expect(code).toBe(1);
    expect(summary.roles[0].complete).toBe(false);
    expect(summary.roles[0].routes.at(-1)).toMatchObject({ route: "/", width: 390, capture: null, fails: ["own home: expected home did not settle at /referrer-home"] });
    expect(h.files.has("live-qa/referrer/home-1280.png")).toBe(true);
    expect(h.files.has("live-qa/referrer/home-390.png")).toBe(false);
    expect(summary.roles[0].routes.filter((r: { width: number }) => r.width === 390)).toHaveLength(1);
  });
});

describe("constants", () => {
  it("pins the origin to https://skipwait.me and reads nothing that could change it", () => {
    expect(ORIGIN).toBe("https://skipwait.me");
    expect(SOURCE).toContain('export const ORIGIN = "https://skipwait.me";');
    const envNames = [...SOURCE.matchAll(/process\.env\.([A-Z_]+)/g)].map(m => m[1]);
    expect([...new Set(envNames)].sort()).toEqual(["GITHUB_OUTPUT", "GITHUB_STEP_SUMMARY", "LIVE_QA_ROLES", "LIVE_QA_TRIGGER", "REVIEWER_EMPLOYER_PASSWORD", "REVIEWER_REFERRER_PASSWORD", "REVIEWER_SEEKER_PASSWORD"]);
    expect(SOURCE).not.toMatch(/process\.argv\[[2-9]\]/);
    // Any URL in the source is skipwait.me itself, ending there (not skipwait.me.evil.example).
    expect(SOURCE).not.toMatch(/https?:\/\/(?!skipwait\.me(?:["'`\s)/]|$))/m);
  });
  it("uses only the public seeker, referrer and employer demo accounts, never admin", () => {
    expect(ACCOUNTS).toEqual({
      seeker: { email: "seeker@reviewer.skipwait.me", secret: "REVIEWER_SEEKER_PASSWORD" },
      referrer: { email: "referrer@reviewer.skipwait.me", secret: "REVIEWER_REFERRER_PASSWORD" },
      employer: { email: "employer@reviewer.skipwait.me", secret: "REVIEWER_EMPLOYER_PASSWORD" },
    });
  });
  it("captures the packet's routes at 1280 and 390 and never /admin", () => {
    expect(ROUTES.seeker).toEqual(["/", "/plans", "/billing", "/requests", "/ask", "/explore", "/alerts", "/inbox", "/messages", "/profile", "/settings", "/invite", "/support", "/assistants", "/approve", "/connect-assistant", "/agents"]);
    expect(ROUTES.referrer).toEqual(["/", "/referrer-home", "/queue", "/referrer/impact", "/inbox", "/invite", "/profile", "/settings"]);
    expect(ROUTES.employer).toEqual(["/employer", "/employer/talent", "/employer/billing"]);
    expect(VIEWPORTS).toEqual([{ width: 1280, height: 900 }, { width: 390, height: 844 }]);
    expect(Object.values(ROUTES).flat().some(r => r.startsWith("/admin"))).toBe(false);
    const app = readFileSync(path.join(root, "client/src/App.tsx"), "utf8");
    for (const route of new Set(Object.values(ROUTES).flat())) expect(app, route).toContain(`path="${route}"`);
  });
  it("parses the roles input and refuses anything else", () => {
    expect(parseRoles(undefined)).toEqual(["seeker", "referrer"]);
    expect(parseRoles("both")).toEqual(["seeker", "referrer"]);
    expect(parseRoles("seeker")).toEqual(["seeker"]);
    expect(parseRoles("referrer")).toEqual(["referrer"]);
    expect(parseRoles("employer")).toEqual(["employer"]);
    expect(parseRoles("all")).toEqual(["seeker", "referrer", "employer"]);
    expect(() => parseRoles("admin")).toThrow(/both, seeker, referrer, employer or all/);
  });
  it("names captures after the route and width", () => {
    expect(captureName("/plans", 1280)).toBe("plans-1280.png");
    expect(captureName("/referrer/impact", 390)).toBe("referrer-impact-390.png");
  });
});

describe("rules", () => {
  it("explains each sign-in failure", () => {
    expect(signInMessage(401)).toMatch(/do not match the live release.*reset/);
    expect(signInMessage(404)).toMatch(/REVIEWER_LOGIN_ENABLED is off/);
    expect(signInMessage(429)).toMatch(/rate limit/);
    expect(signInMessage(503)).toContain("503");
  });
  it("fails a route only on a 5xx document, an uncaught error or a failed navigation; lists the rest as findings", () => {
    const ok = { route: "/plans", width: 1280, status: 200, pageErrors: [], consoleErrors: [], failedRequests: [], clientErrors: [], sideways: false, finalPath: "/plans", navigationError: null };
    expect(judgeRoute(ok)).toEqual({ fails: [], findings: [] });
    expect(judgeRoute({ ...ok, status: 500 }).fails).toEqual(["document answered 500"]);
    expect(judgeRoute({ ...ok, pageErrors: ["boom"] }).fails).toEqual(["uncaught error: boom"]);
    expect(judgeRoute({ ...ok, navigationError: "timeout" }).fails).toEqual(["navigation failed: timeout"]);
    expect(judgeRoute({ ...ok, status: 404, consoleErrors: ["x"], failedRequests: ["502 /api/x"], clientErrors: ["400 POST /api/y"], sideways: true, finalPath: "/sign-in" })).toEqual({
      fails: [],
      findings: ["document answered 404", "1 console error", "1 request answered 5xx", "1 request answered 4xx: 400 POST /api/y", "scrolls sideways at 390", "redirected to /sign-in"],
    });
  });
  it("names each distinct 4xx request once, so the summary says which call failed", () => {
    const ok = { route: "/plans", width: 1280, status: 200, pageErrors: [], consoleErrors: [], failedRequests: [], sideways: false, finalPath: "/plans", navigationError: null };
    expect(judgeRoute({ ...ok, clientErrors: ["400 POST /a", "400 POST /a", "404 GET /b"] }).findings).toEqual(["3 requests answered 4xx: 400 POST /a; 404 GET /b"]);
    expect(judgeRoute({ ...ok, clientErrors: ["400 POST /a"] }).fails).toEqual([]);
  });
  it("exits 1 for a failed sign-in or a failing route, 0 otherwise", () => {
    const route = (fails: string[]) => ({ fails, findings: ["1 console error"] });
    expect(exitCodeOf({ roles: [{ signIn: { ok: true }, routes: [route([])] }] })).toBe(0);
    expect(exitCodeOf({ roles: [{ signIn: { ok: false }, routes: [] }] })).toBe(1);
    expect(exitCodeOf({ roles: [{ signIn: { ok: true }, complete: false, routes: [] }] })).toBe(1);
    expect(exitCodeOf({ roles: [{ signIn: { ok: true }, routes: [route(["document answered 500"])] }] })).toBe(1);
  });
  it("redacts every password occurrence", () => {
    expect(redactor([SEEKER_PW, ""])(`x ${SEEKER_PW} y ${SEEKER_PW}`)).toBe("x [redacted] y [redacted]");
  });
});

describe("runLiveQa", () => {
  it("signs in once per role, captures every route at both widths and records the release", async () => {
    const h = harness();
    const { code, summary } = await run(h);
    expect(code).toBe(0);
    expect(h.calls.filter(c => c.startsWith("POST"))).toEqual([
      `POST ${ORIGIN}/api/auth/reviewer/sign-in seeker@reviewer.skipwait.me`,
      `POST ${ORIGIN}/api/auth/reviewer/sign-in referrer@reviewer.skipwait.me`,
    ]);
    expect(h.calls.filter(c => c.startsWith("GOTO"))).toHaveLength((ROUTES.seeker.length + ROUTES.referrer.length) * 2);
    expect(h.calls.filter(c => /^(FETCH|POST|GOTO) /.test(c)).every(c => c.split(" ")[1].startsWith(ORIGIN))).toBe(true);
    expect(summary.release).toEqual({ api: API_SHA, web: WEB_SHA });
    expect(h.files.has(path.join("live-qa", "referrer", "referrer-impact-390.png"))).toBe(true);
    const written = JSON.parse(h.files.get(path.join("live-qa", "summary.json")) ?? "{}");
    expect(written.roles.map((r: { role: string }) => r.role)).toEqual(["seeker", "referrer"]);
    expect(h.outputs).toEqual([`web_sha=${WEB_SHA}`]);
    expect(h.summaries.join("")).toContain("| seeker | /plans | 1280 | 200 |");
  });

  it("captures all four assistant routes in a seeker-only run without assistant actions", async () => {
    const assistantRoutes = ["/assistants", "/approve", "/connect-assistant", "/agents"];
    const h = harness();
    const { code, summary } = await run(h, { roles: ["seeker"], passwords: { seeker: SEEKER_PW, referrer: "" } });
    expect(code).toBe(0);
    expect(summary.roles).toHaveLength(1);
    expect(summary.roles[0]).toMatchObject({ role: "seeker", signIn: { ok: true, status: 200 } });
    expect(h.calls.filter(c => /^(POST|PUT|PATCH|DELETE) /.test(c))).toEqual([
      `POST ${ORIGIN}/api/auth/reviewer/sign-in seeker@reviewer.skipwait.me`,
    ]);
    for (const route of assistantRoutes) {
      expect(summary.roles[0].routes.filter((r: { route: string }) => r.route === route)).toMatchObject(VIEWPORTS.map(({ width }) => ({
        route, width, status: 200, title: `Title ${route}`, finalPath: route,
        capture: `seeker/${route.slice(1)}-${width}.png`,
        accountMenuCapture: `seeker/${route.slice(1)}-${width}-account-menu.png`,
        fails: [], findings: [],
      })));
      for (const { width } of VIEWPORTS) {
        expect(h.calls).toContain(`GOTO ${ORIGIN}${route} ${width}`);
        expect(h.files.get(path.join("live-qa", "seeker", `${route.slice(1)}-${width}.png`))).toBe("png");
        expect(h.files.get(path.join("live-qa", "seeker", `${route.slice(1)}-${width}-account-menu.png`))).toBe("png");
        expect(h.summaries.join("")).toContain(`| seeker | ${route} | ${width} | 200 | Title ${route} | ok |`);
      }
    }
    const visited = summary.roles[0].routes.map((r: { finalPath: string; width: number }) => `seeker${r.finalPath}@${r.width}`);
    expect(h.calls.filter(c => c.startsWith("CLICK "))).toEqual(visited.flatMap((key: string) => key.startsWith("seeker/alerts@")
      ? [`CLICK Saved alerts ${key}`, `CLICK Account menu ${key}`] : [`CLICK Account menu ${key}`]));
    expect(h.calls.filter(c => c.startsWith("KEY "))).toEqual(visited.map((key: string) => `KEY Escape ${key}`));
    expect(JSON.parse(h.files.get(path.join("live-qa", "summary.json")) ?? "{}")).toEqual(summary);
  });

  it("opens the account menu on every signed-in route and viewport, captures it, then only presses Escape", async () => {
    const h = harness();
    const { code, summary } = await run(h);
    const checked = (ROUTES.seeker.length + ROUTES.referrer.length) * VIEWPORTS.length;
    expect(code).toBe(0);
    expect(h.calls.filter(c => c.startsWith("CLICK Account menu "))).toHaveLength(checked);
    expect(h.calls.filter(c => c.startsWith("WAIT Sign out "))).toHaveLength(checked);
    expect(h.calls.filter(c => c.startsWith("KEY Escape "))).toHaveLength(checked);
    expect(h.calls.some(c => c.startsWith("CLICK Sign out"))).toBe(false);
    for (const role of ["seeker", "referrer"] as const) {
      for (const route of ROUTES[role]) {
        for (const viewport of VIEWPORTS) expect(h.calls).toContain(`CLICK Account menu ${role}${route === "/" ? OWN_HOMES[role].path : route}@${viewport.width}`);
      }
    }
    const first = h.calls.slice(h.calls.indexOf("LOCATOR button Account menu seeker/plans@1280")).filter(c => /^(LOCATOR|VISIBLE|CLICK|WAIT|KEY) /.test(c)).slice(0, 5);
    expect(first).toEqual([
      "LOCATOR button Account menu seeker/plans@1280",
      "WAIT Account menu seeker/plans@1280 visible 5000",
      "VISIBLE Account menu seeker/plans@1280",
      "CLICK Account menu seeker/plans@1280",
      "LOCATOR menuitem Sign out seeker/plans@1280",
    ]);
    expect(h.files.has(path.join("live-qa", "seeker", "plans-1280-account-menu.png"))).toBe(true);
    const saved = JSON.parse(h.files.get(path.join("live-qa", "summary.json")) ?? "{}");
    expect(saved.roles[0].routes.find((r: { route: string; width: number }) => r.route === "/plans" && r.width === 1280).accountMenuCapture).toBe("seeker/plans-1280-account-menu.png");
  });

  it("fast-forwards open-menu and settled Saved alerts capture animations on every role, route and viewport", async () => {
    const h = harness();
    const roles = parseRoles("all");
    const { code } = await run(h, { roles, passwords: { seeker: SEEKER_PW, referrer: REFERRER_PW, employer: EMPLOYER_PW } });
    expect(code).toBe(0);
    expect(h.screenshots).toEqual(roles.flatMap(role => VIEWPORTS.flatMap(({ width }) => ROUTES[role].flatMap(route => {
      const file = captureName(route, width);
      return [
        { path: path.join("live-qa", role, file), fullPage: true, ...(route === "/" ? { animations: "disabled" } : {}) },
        ...(role === "seeker" && route === "/alerts" ? [{ path: path.join("live-qa", role, `alerts-saved-${width}.png`), fullPage: true, animations: "disabled" }] : []),
        { path: path.join("live-qa", role, file.replace(/\.png$/, "-account-menu.png")), fullPage: true, animations: "disabled" },
      ];
    }))));
  });

  it("opens the actual Saved alerts button after Notifications, settles its GET and captures both widths without writes", async () => {
    const h = harness();
    const { code, summary } = await run(h);
    expect(code).toBe(0);
    expect(h.calls.filter(c => c.startsWith("CLICK Saved alerts"))).toEqual(VIEWPORTS.map(({ width }) => `CLICK Saved alerts seeker/alerts@${width}`));
    expect(h.calls.filter(c => c.startsWith("GET ") && !c.startsWith(`GET ${ORIGIN}/api/trpc/auth.me `))).toEqual(VIEWPORTS.map(() => `GET ${ORIGIN}/api/seeker-alerts`));
    expect(h.calls.filter(c => /^(POST|PUT|PATCH|DELETE) /.test(c))).toEqual([
      `POST ${ORIGIN}/api/auth/reviewer/sign-in seeker@reviewer.skipwait.me`,
      `POST ${ORIGIN}/api/auth/reviewer/sign-in referrer@reviewer.skipwait.me`,
    ]);
    for (const { width } of VIEWPORTS) {
      const before = h.calls.indexOf(`SCREENSHOT live-qa/seeker/alerts-${width}.png`);
      const click = h.calls.indexOf(`CLICK Saved alerts seeker/alerts@${width}`);
      const settled = h.calls.indexOf(`SETTLE Saved alerts seeker/alerts@${width} 10000`);
      const idle = h.calls.indexOf(`IDLE Saved alerts seeker/alerts@${width}`);
      const capture = h.calls.indexOf(`SCREENSHOT live-qa/seeker/alerts-saved-${width}.png`);
      expect(click).toBeGreaterThan(before);
      expect(settled).toBeGreaterThan(click);
      expect(idle).toBeGreaterThan(settled);
      expect(capture).toBeGreaterThan(idle);
      expect(h.calls.indexOf(`CLICK Account menu seeker/alerts@${width}`)).toBeGreaterThan(capture);
      expect(summary.roles[0].routes.find((r: { route: string; width: number }) => r.route === "/alerts" && r.width === width)).toMatchObject({
        savedAlertsStatus: 200, savedAlertsCapture: `seeker/alerts-saved-${width}.png`, fails: [], findings: [],
      });
    }
    expect(JSON.parse(h.files.get(path.join("live-qa", "summary.json")) ?? "{}")).toEqual(summary);
  });

  it.each([
    { script: { savedStatus: 503 }, failure: "GET /api/seeker-alerts answered 503" },
    { script: { savedNetworkFailure: true }, failure: "GET /api/seeker-alerts failed or timed out" },
    { script: { savedRenderError: true }, failure: "view shows a load error" },
    { script: { savedNeverSettles: true }, failure: "view could not settle within 10000 ms" },
  ])("fails Saved alerts read/render errors through the existing issue pipeline: $failure", async ({ script, failure }) => {
    const h = harness({ pages: { "seeker/alerts@390": script } });
    const { code, summary } = await run(h);
    expect(code).toBe(1);
    const route = summary.roles[0].routes.find((r: { route: string; width: number }) => r.route === "/alerts" && r.width === 390);
    expect(route.fails).toContain(`saved alerts: ${failure}`);
    expect(route.capture).toBe("seeker/alerts-390.png");
    expect(route.accountMenuCapture).toBe("seeker/alerts-390-account-menu.png");
    const bugs = bugsFromSummary(summary);
    expect(bugs.map(bug => bug.key)).toEqual(["seeker:/alerts"]);
    expect(bugs[0]?.body).toContain(`saved alerts: ${failure}`);
    expect(everything(h)).not.toMatch(/token=private|seeker-fixture-password/);
  });

  it("checks overflow again after Saved alerts settles without losing existing mobile findings", async () => {
    const h = harness({ pages: { "seeker/alerts@390": { savedSideways: true } } });
    const { code, summary } = await run(h);
    expect(code).toBe(0);
    const route = summary.roles[0].routes.find((r: { route: string; width: number }) => r.route === "/alerts" && r.width === 390);
    expect(route.findings).toEqual(["scrolls sideways at 390"]);
    expect(bugsFromSummary(summary).map(bug => bug.key)).toEqual(["seeker:/alerts"]);
  });

  it("QA-account-menu-wait: waits for an account button that renders late instead of failing the page (#1771, #1794, #1830, #1866)", async () => {
    const h = harness({ pages: { "seeker/plans@390": { accountMenuButtonLate: true } } });
    const { code, summary } = await run(h);
    const late = summary.roles[0].routes.find((r: { route: string; width: number }) => r.route === "/plans" && r.width === 390);
    expect(late.fails).toEqual([]);
    expect(code).toBe(0);
    const order = h.calls.filter(c => c.endsWith("Account menu seeker/plans@390") || c.startsWith("WAIT Account menu seeker/plans@390"));
    expect(order).toEqual([
      "LOCATOR button Account menu seeker/plans@390",
      "WAIT Account menu seeker/plans@390 visible 5000",
      "VISIBLE Account menu seeker/plans@390",
      "CLICK Account menu seeker/plans@390",
    ]);
  });

  it("records a missing account button as stable route-and-width failures for one deduplicated automated issue", async () => {
    const h = harness({ pages: { "seeker/plans": { accountMenuButtonVisible: false } } });
    const { code, summary } = await run(h);
    const routes = summary.roles[0].routes.filter((r: { route: string }) => r.route === "/plans");
    expect(code).toBe(1);
    expect(routes.map((r: { width: number }) => r.width)).toEqual([1280, 390]);
    expect(routes.map((r: { fails: string[] }) => r.fails)).toEqual([
      ["account menu: button Account menu is not visible"],
      ["account menu: button Account menu is not visible"],
    ]);
    expect(h.calls.some(c => c.startsWith("KEY Escape seeker/plans@"))).toBe(false);
    expect(h.calls.some(c => c === "CLICK Account menu seeker/plans@1280")).toBe(false);
    const saved = JSON.parse(h.files.get(path.join("live-qa", "summary.json")) ?? "{}");
    expect(saved.roles[0].routes.find((r: { route: string; width: number }) => r.route === "/plans" && r.width === 1280).fails).toEqual(routes[0].fails);
    const issues = bugsFromSummary(saved).filter(bug => bug.key === "seeker:/plans");
    expect(issues).toHaveLength(1);
    expect(issues[0]?.body).toContain("**1280px**");
    expect(issues[0]?.body).toContain("**390px**");
    expect(issues[0]?.body?.match(/account menu: button Account menu is not visible/g)).toHaveLength(2);
  });

  it("records a missing Sign out item, closes the menu with Escape, and never selects it", async () => {
    const h = harness({ pages: { "seeker/requests@390": { signOutVisible: false } } });
    const { code, summary } = await run(h);
    const route = summary.roles[0].routes.find((r: { route: string; width: number }) => r.route === "/requests" && r.width === 390);
    expect(code).toBe(1);
    expect(route.fails).toEqual(["account menu: Sign out menu item did not become visible within 5000 ms"]);
    const menuClick = h.calls.indexOf("CLICK Account menu seeker/requests@390");
    const menuWait = h.calls.indexOf("WAIT Sign out seeker/requests@390 visible 5000");
    const menuCapture = h.calls.indexOf("SCREENSHOT live-qa/seeker/requests-390-account-menu.png");
    const escape = h.calls.indexOf("KEY Escape seeker/requests@390");
    expect(menuClick).toBeGreaterThanOrEqual(0);
    expect(menuWait).toBeGreaterThan(menuClick);
    expect(menuCapture).toBeGreaterThan(menuWait);
    expect(escape).toBeGreaterThan(menuCapture);
    expect(h.calls.some(c => c === "CLICK Sign out seeker/requests@390")).toBe(false);
    expect(route.accountMenuCapture).toBe("seeker/requests-390-account-menu.png");
  });

  it("stops a role at a failed sign-in, never retries, and still runs the other role", async () => {
    const h = harness({ signIn: { seeker: 401, referrer: 200 } });
    const { code, summary } = await run(h);
    expect(code).toBe(1);
    expect(h.calls.filter(c => c.includes("seeker@"))).toHaveLength(1);
    expect(h.calls.some(c => c.startsWith("GOTO") && ROUTES.seeker.includes(new URL(c.split(" ")[1]).pathname) && !ROUTES.referrer.includes(new URL(c.split(" ")[1]).pathname))).toBe(false);
    expect(summary.roles[0].signIn).toMatchObject({ ok: false, status: 401 });
    expect(h.lines.join("\n")).toMatch(/seeker: sign-in failed \(401\).*reset/);
    expect(summary.roles[1].routes).toHaveLength(ROUTES.referrer.length * 2);
  });

  it("never prints, writes or summarises a password, even when an error message echoes one", async () => {
    const h = harness({ pages: { "seeker/plans": { pageError: "oops" }, "seeker/billing": { throws: "net::ERR" } }, echoPasswordInError: true });
    const { code } = await run(h);
    expect(code).toBe(1);
    const all = everything(h);
    expect(all).not.toContain(SEEKER_PW);
    expect(all).not.toContain(REFERRER_PW);
    expect(all).toContain("[redacted]");
    expect(all).not.toContain("token=abc");
  });

  it("fails on a 5xx document or an uncaught error, but only lists console errors and sideways scroll", async () => {
    const findingsOnly = harness({ pages: { "seeker/plans@390": { sideways: true, consoleError: "warn" }, "referrer/queue": { failed5xx: true } } });
    expect((await run(findingsOnly)).code).toBe(0);
    expect(findingsOnly.summaries.join("")).toContain("scrolls sideways at 390");
    const fivexx = harness({ pages: { "referrer/queue": { status: 502 } } });
    expect((await run(fivexx)).code).toBe(1);
  });

  it("propagates assistant page errors and mobile overflow through the existing failure and bug rules", async () => {
    const h = harness({ pages: {
      "seeker/approve@1280": { pageError: "approval render failed" },
      "seeker/agents@390": { sideways: true },
    } });
    const { code, summary } = await run(h, { roles: ["seeker"], passwords: { seeker: SEEKER_PW, referrer: "" } });
    expect(code).toBe(1);
    expect(summary.roles[0].routes).toEqual(expect.arrayContaining([
      expect.objectContaining({ route: "/approve", width: 1280, fails: ["uncaught error: approval render failed"], findings: [] }),
      expect.objectContaining({ route: "/agents", width: 390, fails: [], findings: ["scrolls sideways at 390"] }),
    ]));
    const saved = JSON.parse(h.files.get(path.join("live-qa", "summary.json")) ?? "{}");
    expect(saved).toEqual(summary);
    expect(bugsFromSummary(saved).map(bug => bug.key)).toEqual(["seeker:/approve", "seeker:/agents"]);
    expect(h.summaries.join("")).toContain("| seeker | /approve | 1280 | 200 | Title /approve | FAIL: uncaught error: approval render failed |");
    expect(h.summaries.join("")).toContain("| seeker | /agents | 390 | 200 | Title /agents | scrolls sideways at 390 |");
  });

  it("records every 4xx request with its method and path, never its query string, and does not fail the run for it", async () => {
    const h = harness({ pages: {
      "seeker/plans": { failed4xx: `${ORIGIN}/api/auth/refresh?code=secret-code&state=xyz` },
      "referrer/queue@390": { failed4xx: "https://api.workos.com/user_management/authenticate?token=abc" },
    } });
    const { code, summary } = await run(h);
    expect(code).toBe(0);
    const plans = summary.roles[0].routes.find((r: { route: string; width: number }) => r.route === "/plans" && r.width === 1280);
    expect(plans.clientErrors).toEqual(["400 POST /api/auth/refresh"]);
    expect(plans.findings).toContain("1 request answered 4xx: 400 POST /api/auth/refresh");
    const queue = summary.roles[1].routes.find((r: { route: string; width: number }) => r.route === "/queue" && r.width === 390);
    expect(queue.clientErrors).toEqual(["400 POST https://api.workos.com/user_management/authenticate"]);
    const all = everything(h);
    expect(all).not.toContain("secret-code");
    expect(all).not.toContain("token=abc");
    expect(all).not.toContain("state=xyz");
    expect(JSON.parse(h.files.get(path.join("live-qa", "summary.json")) ?? "{}").roles[0].routes.find((r: { route: string; width: number }) => r.route === "/plans" && r.width === 1280).clientErrors).toEqual(["400 POST /api/auth/refresh"]);
  });

  it("fails a run after a release when the secrets are missing, instead of passing silently", async () => {
    const after = harness();
    const failed = await run(after, { passwords: { seeker: "", referrer: "" }, trigger: "workflow_run" });
    expect(failed.code).toBe(1);
    expect(failed.summary).toBeNull();
    expect(after.lines.join("\n")).toMatch(/::error::REVIEWER_SEEKER_PASSWORD and REVIEWER_REFERRER_PASSWORD not set/);
    expect(after.lines.join("\n")).not.toMatch(/::notice::|skipped/);
    expect(after.calls).toEqual([]);
    const manual = harness();
    const refused = await run(manual, { passwords: { seeker: SEEKER_PW, referrer: "" }, trigger: "workflow_dispatch" });
    expect(refused.code).toBe(1);
    expect(manual.lines.join("\n")).toMatch(/::error::REVIEWER_REFERRER_PASSWORD not set/);
    expect(manual.calls).toEqual([]);
  });

  it("runs one role on request", async () => {
    const h = harness();
    const { summary } = await run(h, { roles: ["referrer"], passwords: { seeker: "", referrer: REFERRER_PW } });
    expect(summary.roles.map((r: { role: string }) => r.role)).toEqual(["referrer"]);
    expect(h.calls.some(c => c.includes("seeker@"))).toBe(false);
  });

  it("captures only the employer's three routes at both widths when requested", async () => {
    const h = harness();
    const { code, summary } = await run(h, { roles: parseRoles("employer"), passwords: { employer: EMPLOYER_PW } });
    expect(code).toBe(0);
    expect(h.calls.filter(c => c.startsWith("POST"))).toEqual([`POST ${ORIGIN}/api/auth/reviewer/sign-in employer@reviewer.skipwait.me`]);
    expect(h.calls.filter(c => c.startsWith("GOTO"))).toEqual([
      `GOTO ${ORIGIN}/employer 1280`, `GOTO ${ORIGIN}/employer/talent 1280`, `GOTO ${ORIGIN}/employer/billing 1280`,
      `GOTO ${ORIGIN}/employer 390`, `GOTO ${ORIGIN}/employer/talent 390`, `GOTO ${ORIGIN}/employer/billing 390`,
    ]);
    expect(summary.roles.map((r: { role: string }) => r.role)).toEqual(["employer"]);
    expect(h.files.has(path.join("live-qa", "employer", "employer-billing-390.png"))).toBe(true);
    expect(h.summaries.join("")).toContain("| employer | /employer/talent | 1280 | 200 |");
    expect(everything(h)).not.toContain(EMPLOYER_PW);
  });

  it("runs all three roles once, while the existing default still needs no employer password", async () => {
    const h = harness();
    const { code, summary } = await run(h, { roles: parseRoles("all"), passwords: { seeker: SEEKER_PW, referrer: REFERRER_PW, employer: EMPLOYER_PW } });
    expect(code).toBe(0);
    expect(summary.roles.map((r: { role: string }) => r.role)).toEqual(["seeker", "referrer", "employer"]);
    expect(h.calls.filter(c => c.startsWith("POST"))).toHaveLength(3);
    const defaultRun = harness();
    expect((await run(defaultRun)).code).toBe(0);
    expect(defaultRun.calls.some(c => c.includes("employer@"))).toBe(false);
  });

  it("refuses employer capture without its secret before making any request", async () => {
    const h = harness();
    const { code, summary } = await run(h, { roles: ["employer"], passwords: { employer: "" } });
    expect(code).toBe(1);
    expect(summary).toBeNull();
    expect(h.calls).toEqual([]);
    expect(h.lines.join("\n")).toContain("REVIEWER_EMPLOYER_PASSWORD not set");
  });

  it("never retries a refused employer sign-in or visits its pages", async () => {
    const h = harness({ signIn: { employer: 401 } });
    const { code, summary } = await run(h, { roles: ["employer"], passwords: { employer: EMPLOYER_PW } });
    expect(code).toBe(1);
    expect(summary.roles[0].signIn).toMatchObject({ ok: false, status: 401 });
    expect(h.calls.filter(c => c.startsWith("POST"))).toHaveLength(1);
    expect(h.calls.some(c => c.startsWith("GOTO"))).toBe(false);
    expect(everything(h)).not.toContain(EMPLOYER_PW);
  });

  it("redacts the employer password from page errors, console output, files and summaries", async () => {
    const h = harness({ pages: { "employer/employer": { pageError: `failure ${EMPLOYER_PW}`, consoleError: `console ${EMPLOYER_PW}` } } });
    const { code } = await run(h, { roles: ["employer"], passwords: { employer: EMPLOYER_PW } });
    expect(code).toBe(1);
    expect(everything(h)).toContain("[redacted]");
    expect(everything(h)).not.toContain(EMPLOYER_PW);
  });

  it("renders a Markdown table with the release line", () => {
    const md = markdownOf({ origin: ORIGIN, release: { api: API_SHA, web: WEB_SHA }, roles: [{ role: "seeker", signIn: { ok: true, status: 200 }, routes: [{ route: "/plans", width: 1280, status: 200, title: "Plans", fails: [], findings: [] }] }] });
    expect(md).toContain(`web \`${WEB_SHA.slice(0, 8)}\``);
    expect(md).toContain("| seeker | /plans | 1280 | 200 | Plans | ok |");
  });
});

describe("workflow", () => {
  it("runs on demand and after a successful production release on main, never on push or pull_request", () => {
    expect(WORKFLOW).toMatch(/^on:\n  workflow_dispatch:\n/m);
    expect(WORKFLOW).toMatch(/roles:[\s\S]*options: \[both, seeker, referrer, employer, all\][\s\S]*default: both/);
    expect(WORKFLOW).toContain('workflows: ["Deploy API (Cloudflare Containers)", "Deploy Web (Cloudflare Pages)"]');
    expect(WORKFLOW).toContain("branches: [main]");
    expect(WORKFLOW).toContain("github.event.workflow_run.conclusion == 'success'");
    expect(WORKFLOW).not.toMatch(/^\s+(push|pull_request|pull_request_target):/m);
  });
  it("reads the secrets only through env, masks them first and never puts them in a command", () => {
    const uses = WORKFLOW.match(/secrets\.REVIEWER_(SEEKER|REFERRER|EMPLOYER)_PASSWORD/g) ?? [];
    expect(uses.length).toBeGreaterThan(0);
    expect(WORKFLOW).not.toMatch(/run:[^\n]*secrets\./);
    expect(WORKFLOW).not.toMatch(/with:[\s\S]{0,200}secrets\.REVIEWER/);
    const mask = WORKFLOW.indexOf("::add-mask::");
    expect(mask).toBeGreaterThan(0);
    expect(mask).toBeLessThan(WORKFLOW.indexOf("node scripts/live-qa-signed-in.mjs"));
    expect(WORKFLOW).toContain('for value in "$SEEKER" "$REFERRER" "$EMPLOYER"; do');
    expect(WORKFLOW).toContain("REVIEWER_EMPLOYER_PASSWORD: ${{ secrets.REVIEWER_EMPLOYER_PASSWORD }}");
  });
  it("keeps the job narrow: read-only token, one run at a time, 20 minutes, main, the artifact for 14 days", () => {
    expect(WORKFLOW).toMatch(/permissions:\n\s+contents: read/);
    expect(WORKFLOW).toMatch(/concurrency:\n\s+group: live-qa\n\s+cancel-in-progress: false/);
    expect(WORKFLOW).toContain("timeout-minutes: 20");
    expect(WORKFLOW).toContain("ref: main");
    expect(WORKFLOW).toContain("pnpm exec playwright install --with-deps chromium");
    expect(WORKFLOW).toMatch(/name: live-qa-\$\{\{ steps\.qa\.outputs\.web_sha \|\| github\.run_id \}\}/);
    expect(WORKFLOW).toContain("retention-days: 14");
    expect(WORKFLOW).not.toContain("REVIEWER_ALLOW_ADMIN");
    expect(WORKFLOW).not.toMatch(/https?:\/\/(?!skipwait\.me(?:["'`\s)/]|$))/m);
  });
});
