// @vitest-environment node
// OPS-live-qa-runner (D-373 (3)): signed-in live QA runs in GitHub Actions with the demo accounts, so no session needs
// the passwords. Everything here runs on fixtures: a fake browser, a fake fetch and no network.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { bugsFromSummary, planIssueActions } from "./qa-file-bugs.mjs";
import {
  ACCOUNTS, NO_ACCOUNT_MENU, ORIGIN, ROUTES, SIGNED_IN_RELEASE_ATTEMPTS, SIGNED_IN_RUN_BUDGET_MS, VIEWPORTS, captureName, exitCodeOf, judgeRoute, markdownOf, parseRoles, redactor, releaseStable, runLiveQa, shouldRetrySignedIn, signInMessage,
} from "./live-qa-signed-in.mjs";

const root = path.resolve(__dirname, "..");
const SOURCE = readFileSync(path.join(root, "scripts/live-qa-signed-in.mjs"), "utf8");
const WORKFLOW = readFileSync(path.join(root, ".github/workflows/live-qa.yml"), "utf8");
const SEEKER_PW = "seeker-fixture-password-0001";
const REFERRER_PW = "referrer-fixture-password-02";
const EMPLOYER_PW = "employer-fixture-password-03";
const API_SHA = "a".repeat(40);
const WEB_SHA = "b".repeat(40);

type PageScript = { status?: number; pageError?: string; consoleError?: string; failed5xx?: boolean; failed4xx?: string; sideways?: boolean; finalPath?: string; accountMenuButtonVisible?: boolean; accountMenuButtonLate?: boolean; accountMenuButtonAfterRetry?: boolean; signOutVisible?: boolean; signOutVisibleAfterRetry?: boolean; throws?: string; savedStatus?: number; savedNetworkFailure?: boolean; savedRenderError?: boolean; savedNeverSettles?: boolean; savedSideways?: boolean; savedClickDelayMs?: number; savedResponseDelayMs?: number;
  visible?: string[]; afterCapture?: string[]; screenshotError?: boolean; retry?: PageScript;
};
type ScreenshotOptions = { path: string; fullPage: boolean; animations?: "disabled" | "allow" };
type ReadResponse = { status: () => number; ok: () => boolean; url: () => string; request: () => { method: () => string } };

/** A fake Playwright: records every call so the tests can prove what was (and was not) requested. */
function harness({ signIn = { seeker: 200, referrer: 200, employer: 200 } as Record<string, number>, pages = {} as Record<string, PageScript>, echoPasswordInError = false, signInError = {} as Record<string, string>, launchError = "", newPageError = {} as Record<string, string> } = {}) {
  const calls: string[] = [];
  const files = new Map<string, string>();
  const lines: string[] = [];
  const summaries: string[] = [];
  const outputs: string[] = [];
  const screenshots: ScreenshotOptions[] = [];
  const launch = async () => {
    if (launchError) throw new Error(launchError);
    return {
    newContext: async () => {
      let role = "";
      return {
        // SENTRY-qa-traffic (D-1091): the walk marks every page so its own traffic never files production errors.
        addInitScript: async () => {},
        request: {
          post: async (url: string, opts: { data: { email: string; password: string } }) => {
            role = opts.data.email.split("@")[0];
            calls.push(`POST ${url} ${opts.data.email}`);
            if (signInError[role]) throw new Error(signInError[role]);
            return { status: () => signIn[role] };
          },
        },
        newPage: async () => {
          if (newPageError[role]) throw new Error(newPageError[role]);
          const handlers: Record<string, (arg: unknown) => void> = {};
          let width = 0, current = "", menuOpen = false, savedOpen = false, savedSettled = false;
          let savedResponse: (() => void) | undefined;
          // BUG-7167: models Playwright's real response deadline without wall-clock waits. A logical clock runs from
          // the wait's creation: the click resolves after savedClickDelayMs and the GET answers savedResponseDelayMs later.
          let savedWaitTimeout = Number.POSITIVE_INFINITY, savedWake: (() => void) | undefined;
          const appeared = new Set<string>(); // QA-account-menu-wait: a late button shows once waited for
          const menuChecks = new Map<string, number>(); // BUG-4402: a signed-out first render shows the button after a reload
          const signOutWaits = new Map<string, number>(); // QA-account-menu-retry: first Sign out wait misses, the reopened one resolves
          let retry: PageScript | undefined, captured = false;
          const pageScript = () => retry ?? pages[`${role}${current}@${width}`] ?? pages[`${role}${current}`] ?? {};
          const scoped = (key: string) => ({
            locator: (selector: string) => scoped(`${key} ${selector}`),
            getByRole: (kind: string, opts?: { name: string; exact: boolean }) => scoped(`${key} ${kind}${opts?.exact ? `:${opts.name}` : ""}`),
            getByText: (text: string, opts: { exact: boolean }) => scoped(`${key} text:${opts.exact ? text : ""}`),
            isVisible: async () => ((captured && pageScript().afterCapture) || pageScript().visible || []).includes(key),
          });
          return {
            setViewportSize: async (v: { width: number }) => { width = v.width; },
            on: (event: string, fn: (arg: unknown) => void) => { handlers[event] = fn; },
            goto: async (url: string) => {
              calls.push(`GOTO ${url} ${width}`);
              current = new URL(url).pathname;
              savedOpen = false; savedSettled = false;
              savedWaitTimeout = Number.POSITIVE_INFINITY; savedWake = undefined; savedResponse = undefined;
              captured = false;
              retry = undefined;
              if (menuChecks.has(`${role}${current}@${width}`)) retry = pageScript().retry;
              const s = pageScript();
              if (s.throws) throw new Error(echoPasswordInError ? `${s.throws} ${SEEKER_PW}` : s.throws);
              if (s.pageError) handlers.pageerror?.(new Error(echoPasswordInError ? `${s.pageError} ${SEEKER_PW}` : s.pageError));
              if (s.consoleError) handlers.console?.({ type: () => "error", text: () => s.consoleError });
              if (s.failed5xx) handlers.response?.({ status: () => 502, url: () => `${ORIGIN}/api/x?token=abc`, request: () => ({ method: () => "GET" }) });
              if (s.failed4xx) handlers.response?.({ status: () => 400, url: () => s.failed4xx, request: () => ({ method: () => "POST" }) });
              if (s.finalPath) current = s.finalPath;
              return { status: () => s.status ?? 200 };
            },
            waitForLoadState: async () => { if (savedOpen) calls.push(`IDLE Saved alerts ${role}${current}@${width}`); },
            waitForResponse: (predicate: (response: ReadResponse) => boolean, opts: { timeout: number }) => new Promise<ReadResponse>((resolve, reject) => {
              calls.push(`WAIT saved response ${role}${current}@${width} ${opts.timeout}`);
              savedWaitTimeout = opts.timeout;
              let done = false;
              savedWake = () => { if (done) return; done = true; reject(new Error(`Timeout ${opts.timeout}ms exceeded.`)); };
              savedResponse = () => {
                if (done) return;
                if (pageScript().savedNetworkFailure) { done = true; reject(new Error(`network failure ${SEEKER_PW} ?token=private`)); return; }
                const status = pageScript().savedStatus ?? 200;
                const response = { status: () => status, ok: () => status >= 200 && status < 300, url: () => `${ORIGIN}/api/seeker-alerts`, request: () => ({ method: () => "GET" }) };
                if (!predicate(response)) { done = true; reject(new Error("unexpected response predicate")); return; }
                done = true;
                handlers.response?.(response); resolve(response);
              };
            }),
            title: async () => `Title ${current}`,
            url: () => `${ORIGIN}${current}`,
            evaluate: async () => Boolean(pageScript().sideways || (savedOpen && pageScript().savedSideways)),
            locator: (selector: string) => {
              if (selector === `[data-skipwait-screen="${current.slice(1)}"]` && role === "referrer") return scoped("");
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
                  calls.push(`GET ${ORIGIN}/api/seeker-alerts`);
                  const elapsed = (pageScript().savedClickDelayMs ?? 0) + (pageScript().savedResponseDelayMs ?? 0);
                  if (elapsed >= savedWaitTimeout) savedWake?.(); else savedResponse?.();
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
                    if (s.accountMenuButtonAfterRetry) {
                      const seen = (menuChecks.get(key) ?? 0) + 1;
                      menuChecks.set(key, seen);
                      return seen > 1;
                    }
                    return s.accountMenuButtonLate ? appeared.has(key) : true;
                  },
                  click: async () => { calls.push(`CLICK Account menu ${key}`); menuOpen = true; },
                };
              }
              if (roleName === "menuitem" && options.name === "Sign out" && options.exact === true) {
                return {
                  waitFor: async (opts: { state: string; timeout: number }) => {
                    calls.push(`WAIT Sign out ${key} ${opts.state} ${opts.timeout}`);
                    const s = pageScript();
                    if (s.signOutVisibleAfterRetry) {
                      const seen = (signOutWaits.get(key) ?? 0) + 1;
                      signOutWaits.set(key, seen);
                      if (seen === 1) throw new Error("menu item not visible");
                    }
                    if (!menuOpen || s.signOutVisible === false) throw new Error("menu item not visible");
                  },
                };
              }
              throw new Error("unexpected role locator");
            },
            keyboard: { press: async (key: string) => { calls.push(`KEY ${key} ${role}${current}@${width}`); menuOpen = false; } },
            screenshot: async (o: ScreenshotOptions) => {
              if (o.path.includes("alerts-saved-") && !savedSettled) throw new Error("saved capture before settled view");
              if (pageScript().screenshotError) throw new Error("capture failed");
              captured = true;
              screenshots.push({ ...o }); calls.push(`SCREENSHOT ${o.path}`); files.set(o.path, "png");
            },
            close: async () => {},
          };
        },
        close: async () => {},
      };
    },
    close: async () => {},
  };
  };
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
  return { io, calls, files, lines, summaries, outputs, screenshots };
}
const run = (h: ReturnType<typeof harness>, extra: object = {}) =>
  runLiveQa({ roles: ["seeker", "referrer"], passwords: { seeker: SEEKER_PW, referrer: REFERRER_PW }, trigger: "workflow_dispatch", ...h.io, ...extra });
const everything = (h: ReturnType<typeof harness>) => [...h.lines, ...h.summaries, ...h.outputs, ...h.files.values()].join("\n");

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
    expect(ROUTES.seeker).toEqual(["/plans", "/billing", "/requests", "/ask", "/explore", "/alerts", "/inbox", "/messages", "/profile", "/settings", "/invite", "/support", "/assistants", "/approve", "/connect-assistant", "/agents", "/work", "/onboarding", "/share", "/warm-paths", "/thread", "/premium", "/developer-console", "/start", "/suggest-company", "/forgot-password", "/reset-password"]);
    expect(ROUTES.referrer).toEqual(["/referrer-home", "/referrer-setup", "/queue", "/referrer/impact", "/inbox", "/invite", "/profile", "/settings"]);
    expect(ROUTES.employer).toEqual(["/employer", "/employer/talent", "/employer/billing"]);
    expect(NO_ACCOUNT_MENU).toEqual(["/share", "/premium", "/developer-console", "/forgot-password", "/reset-password"]);
    for (const route of NO_ACCOUNT_MENU) expect(ROUTES.seeker).toContain(route);
    expect(VIEWPORTS).toEqual([{ width: 1280, height: 900 }, { width: 390, height: 844 }, { width: 320, height: 640 }]);
    expect(Object.values(ROUTES).flat().some(r => r.startsWith("/admin"))).toBe(false);
    const app = readFileSync(path.join(root, "client/src/App.tsx"), "utf8");
    for (const route of new Set(Object.values(ROUTES).flat())) expect(app, route).toContain(`path="${route}"`);
  });
  it("QA-seeker-routes-live-coverage: visits the remaining safe seeker routes at both widths, static and read-only", async () => {
    const added = ["/work", "/onboarding", "/share", "/warm-paths", "/thread", "/premium", "/developer-console", "/start", "/suggest-company", "/forgot-password", "/reset-password"];
    for (const route of added) expect(ROUTES.seeker).toContain(route);
    // /thread/:requestId needs a numeric request id owned by the run, so no parameterized route is guessed here.
    expect(Object.values(ROUTES).flat().some(route => route.includes(":"))).toBe(false);
    const h = harness();
    const { code, summary } = await run(h, { roles: ["seeker"], passwords: { seeker: SEEKER_PW, referrer: "" } });
    expect(code).toBe(0);
    for (const route of added) {
      for (const { width } of VIEWPORTS) {
        expect(h.calls).toContain(`GOTO ${ORIGIN}${route} ${width}`);
        expect(summary.roles[0].routes).toContainEqual(expect.objectContaining({ route, width, status: 200, finalPath: route, fails: [], findings: [] }));
      }
    }
    expect(h.calls.filter(c => /^(POST|PUT|PATCH|DELETE) /.test(c))).toEqual([
      `POST ${ORIGIN}/api/auth/reviewer/sign-in seeker@reviewer.skipwait.me`,
    ]);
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
      findings: ["document answered 404", "1 console error", "1 request answered 5xx", "1 request answered 4xx: 400 POST /api/y", "scrolls sideways at 1280", "redirected to /sign-in"],
    });
  });
  it("names the width in a sideways finding at 320 and at 390", () => {
    const ok = { route: "/plans", status: 200, pageErrors: [], consoleErrors: [], failedRequests: [], clientErrors: [], sideways: true, finalPath: "/plans", navigationError: null };
    expect(judgeRoute({ ...ok, width: 320 }).findings).toEqual(["scrolls sideways at 320"]);
    expect(judgeRoute({ ...ok, width: 390 }).findings).toEqual(["scrolls sideways at 390"]);
    expect(judgeRoute({ ...ok, width: 1280 }).findings).toEqual(["scrolls sideways at 1280"]);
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
    expect(h.calls.filter(c => c.startsWith("GOTO"))).toHaveLength((ROUTES.seeker.length + ROUTES.referrer.length) * 3);
    expect(h.calls.filter(c => /^(FETCH|POST|GOTO) /.test(c)).every(c => c.split(" ")[1].startsWith(ORIGIN))).toBe(true);
    expect(summary.release).toEqual({ api: API_SHA, web: WEB_SHA });
    expect(h.files.has(path.join("live-qa", "referrer", "referrer-impact-390.png"))).toBe(true);
    const written = JSON.parse(h.files.get(path.join("live-qa", "summary.json")) ?? "{}");
    expect(written.roles.map((r: { role: string }) => r.role)).toEqual(["seeker", "referrer"]);
    expect(h.outputs).toEqual([`web_sha=${WEB_SHA}`]);
    expect(h.summaries.join("")).toContain("| seeker | /plans | 1280 | 200 |");
  });

  it("D-848: detects a mid-run release change and retries only while attempts remain", () => {
    const start = { api: API_SHA, web: WEB_SHA };
    const changed = { api: API_SHA, web: "c".repeat(40) };
    expect(releaseStable(start, { api: API_SHA, web: WEB_SHA })).toBe(true);
    expect(releaseStable(start, changed)).toBe(false);
    expect(releaseStable(start, { api: null, web: null })).toBe(false);
    expect(shouldRetrySignedIn({ start, after: changed, attempt: 1 })).toBe(true);
    expect(shouldRetrySignedIn({ start, after: changed, attempt: SIGNED_IN_RELEASE_ATTEMPTS })).toBe(false);
    expect(shouldRetrySignedIn({ start, after: { api: API_SHA, web: WEB_SHA }, attempt: 1 })).toBe(false);
  });

  it("D-848: retries the capture when the live release changes mid-run and records the stable release", async () => {
    const h = harness();
    const webB = "c".repeat(40);
    let webReads = 0;
    const fetchText = async (url: string) => {
      if (url === `${ORIGIN}/api/health/ready`) return JSON.stringify({ ok: true, state: "ready", service: "skipwait-api", commitSha: API_SHA });
      if (url === `${ORIGIN}/`) {
        webReads += 1;
        const sha = webReads === 1 ? WEB_SHA : webB;
        return `<html><head><meta name="git-commit" content="${sha}"></head></html>`;
      }
      throw new Error(`unexpected fetch ${url}`);
    };
    const { code, summary } = await run(h, { fetchText });
    expect(code).toBe(0);
    expect(summary.release).toEqual({ api: API_SHA, web: webB });
    expect(summary.inconclusive).toBeUndefined();
    expect(h.calls.filter(c => c.startsWith("GOTO"))).toHaveLength((ROUTES.seeker.length + ROUTES.referrer.length) * 3 * 2);
    expect(h.lines.join("\n")).toMatch(/release changed during the run.*retrying/i);
    expect(h.outputs).toEqual([`web_sha=${webB}`]);
  });

  it("D-848: records an inconclusive run and files no bugs when the live release keeps changing", async () => {
    const h = harness();
    let webReads = 0;
    const fetchText = async (url: string) => {
      if (url === `${ORIGIN}/api/health/ready`) return JSON.stringify({ ok: true, state: "ready", service: "skipwait-api", commitSha: API_SHA });
      if (url === `${ORIGIN}/`) {
        webReads += 1;
        const sha = webReads % 2 === 1 ? WEB_SHA : "d".repeat(40);
        return `<html><head><meta name="git-commit" content="${sha}"></head></html>`;
      }
      throw new Error(`unexpected fetch ${url}`);
    };
    const { code, summary } = await run(h, { fetchText });
    expect(code).toBe(0);
    expect(summary.inconclusive).toBe(true);
    expect(summary.roles).toEqual([]);
    const written = JSON.parse(h.files.get(path.join("live-qa", "summary.json")) ?? "{}");
    expect(bugsFromSummary(written)).toEqual([]);
    expect(h.outputs).toEqual([]);
    expect(h.summaries.join("")).toMatch(/Inconclusive: the live release changed during the run/);
  });

  // #7693: run 53009236047 retried a 15-minute walk after a mid-run web deploy and the job hit its 30-minute
  // timeout at the 63rd seeker page, so the run was cancelled with no verdict. A retry starts only when another
  // pass as long as the last one still fits the run's budget; otherwise the run records the inconclusive verdict.
  it("#7693: retries only while another full pass fits the run budget", () => {
    const start = { api: API_SHA, web: WEB_SHA };
    const changed = { api: API_SHA, web: "c".repeat(40) };
    const minute = 60_000;
    expect(shouldRetrySignedIn({ start, after: changed, attempt: 1, elapsedMs: 15 * minute, lastAttemptMs: 15 * minute })).toBe(false);
    expect(shouldRetrySignedIn({ start, after: changed, attempt: 1, elapsedMs: 2 * minute, lastAttemptMs: 2 * minute })).toBe(true);
    expect(shouldRetrySignedIn({ start, after: changed, attempt: 1, elapsedMs: SIGNED_IN_RUN_BUDGET_MS / 2, lastAttemptMs: SIGNED_IN_RUN_BUDGET_MS / 2 })).toBe(true);
    expect(shouldRetrySignedIn({ start, after: changed, attempt: 1, elapsedMs: SIGNED_IN_RUN_BUDGET_MS / 2, lastAttemptMs: SIGNED_IN_RUN_BUDGET_MS / 2 + 1 })).toBe(false);
  });

  it("#7693: the run budget leaves the job room to start and to write and upload its evidence", () => {
    // Read the live-qa job block by indentation (comments skipped), never a phrase anywhere in the file.
    const lines = WORKFLOW.split("\n");
    const head = lines.indexOf("  live-qa:");
    expect(head).toBeGreaterThan(0);
    const block: string[] = [];
    for (const line of lines.slice(head + 1)) {
      if (/^  \S/.test(line)) break;
      if (!/^\s*#/.test(line)) block.push(line);
    }
    const timeout = block.map(line => /^    timeout-minutes: (\d+)\s*$/.exec(line)?.[1]).find(Boolean);
    expect(timeout).toBeDefined();
    // About 4 minutes of checkout, install and settle run before the walk, and about 2 to write and upload after it.
    expect(SIGNED_IN_RUN_BUDGET_MS).toBeLessThanOrEqual((Number(timeout) - 6) * 60_000);
    expect(SIGNED_IN_RUN_BUDGET_MS).toBeGreaterThanOrEqual(15 * 60_000);
  });

  it("#7693: a mid-run release change with no time for another pass records an inconclusive verdict instead of running out the job", async () => {
    const h = harness();
    let webReads = 0;
    let clock = 0;
    const fetchText = async (url: string) => {
      if (url === `${ORIGIN}/api/health/ready`) return JSON.stringify({ ok: true, state: "ready", service: "skipwait-api", commitSha: API_SHA });
      if (url === `${ORIGIN}/`) {
        webReads += 1;
        // Each pass reads the release before and after; the after-read lands 15 minutes later, as in run 53009236047.
        if (webReads % 2 === 0) clock += 15 * 60_000;
        return `<html><head><meta name="git-commit" content="${webReads === 1 ? WEB_SHA : "c".repeat(40)}"></head></html>`;
      }
      throw new Error(`unexpected fetch ${url}`);
    };
    const { code, summary } = await run(h, { fetchText, now: () => clock });
    expect(code).toBe(0);
    expect(summary.inconclusive).toBe(true);
    expect(h.calls.filter(c => c.startsWith("GOTO"))).toHaveLength((ROUTES.seeker.length + ROUTES.referrer.length) * 3);
    expect(h.lines.join("\n")).not.toMatch(/retrying/);
    expect(h.lines.join("\n")).toMatch(/would not fit the run's time budget/);
    expect(bugsFromSummary(JSON.parse(h.files.get(path.join("live-qa", "summary.json")) ?? "{}"))).toEqual([]);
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
    const visited = summary.roles[0].routes.map((r: { route: string; width: number }) => ({ key: `seeker${r.route}@${r.width}`, route: r.route }));
    expect(h.calls.filter(c => c.startsWith("CLICK "))).toEqual(visited.flatMap(({ key, route }: { key: string; route: string }) => [
      ...(route === "/alerts" ? [`CLICK Saved alerts ${key}`] : []),
      ...(NO_ACCOUNT_MENU.includes(route) ? [] : [`CLICK Account menu ${key}`]),
    ]));
    expect(h.calls.filter(c => c.startsWith("KEY "))).toEqual(visited.filter(({ route }: { route: string }) => !NO_ACCOUNT_MENU.includes(route)).map(({ key }: { key: string }) => `KEY Escape ${key}`));
    expect(JSON.parse(h.files.get(path.join("live-qa", "summary.json")) ?? "{}")).toEqual(summary);
  });

  it("skips the account menu on the five seeker routes outside the app shell and still captures them at both widths", async () => {
    const h = harness();
    const { code, summary } = await run(h, { roles: ["seeker"], passwords: { seeker: SEEKER_PW, referrer: "" } });
    expect(code).toBe(0);
    for (const route of NO_ACCOUNT_MENU) {
      for (const { width } of VIEWPORTS) {
        const entry = summary.roles[0].routes.find((r: { route: string; width: number }) => r.route === route && r.width === width);
        expect(entry).toMatchObject({ route, width, status: 200, fails: [], findings: [], capture: `seeker/${route.slice(1)}-${width}.png` });
        expect(entry.accountMenuCapture).toBeUndefined();
        expect(h.calls).not.toContain(`CLICK Account menu seeker${route}@${width}`);
        expect(h.files.get(path.join("live-qa", "seeker", `${route.slice(1)}-${width}.png`))).toBe("png");
        expect(h.files.has(path.join("live-qa", "seeker", `${route.slice(1)}-${width}-account-menu.png`))).toBe(false);
      }
    }
  });

  it("opens the account menu on every signed-in route with the app shell and viewport, captures it, then only presses Escape", async () => {
    const h = harness();
    const { code, summary } = await run(h);
    const checked = (ROUTES.seeker.filter(route => !NO_ACCOUNT_MENU.includes(route)).length + ROUTES.referrer.length) * VIEWPORTS.length;
    expect(code).toBe(0);
    expect(h.calls.filter(c => c.startsWith("CLICK Account menu "))).toHaveLength(checked);
    expect(h.calls.filter(c => c.startsWith("WAIT Sign out "))).toHaveLength(checked);
    expect(h.calls.filter(c => c.startsWith("KEY Escape "))).toHaveLength(checked);
    expect(h.calls.some(c => c.startsWith("CLICK Sign out"))).toBe(false);
    for (const role of ["seeker", "referrer"] as const) {
      for (const route of ROUTES[role]) {
        for (const viewport of VIEWPORTS) {
          if (role === "seeker" && NO_ACCOUNT_MENU.includes(route)) expect(h.calls).not.toContain(`CLICK Account menu ${role}${route}@${viewport.width}`);
          else expect(h.calls).toContain(`CLICK Account menu ${role}${route}@${viewport.width}`);
        }
      }
    }
    const first = h.calls.filter(c => /^(LOCATOR|VISIBLE|CLICK|WAIT|KEY) /.test(c)).slice(0, 5);
    expect(first).toEqual([
      "LOCATOR button Account menu seeker/plans@1280",
      "WAIT Account menu seeker/plans@1280 visible 15000",
      "VISIBLE Account menu seeker/plans@1280",
      "CLICK Account menu seeker/plans@1280",
      "LOCATOR menuitem Sign out seeker/plans@1280",
    ]);
    expect(h.files.has(path.join("live-qa", "seeker", "plans-1280-account-menu.png"))).toBe(true);
    const saved = JSON.parse(h.files.get(path.join("live-qa", "summary.json")) ?? "{}");
    expect(saved.roles[0].routes[0].accountMenuCapture).toBe("seeker/plans-1280-account-menu.png");
  });

  it("fast-forwards open-menu and settled Saved alerts capture animations on every role, route and viewport", async () => {
    const h = harness();
    const roles = parseRoles("all");
    const { code } = await run(h, { roles, passwords: { seeker: SEEKER_PW, referrer: REFERRER_PW, employer: EMPLOYER_PW } });
    expect(code).toBe(0);
    expect(h.screenshots).toEqual(roles.flatMap(role => VIEWPORTS.flatMap(({ width }) => ROUTES[role].flatMap(route => {
      const file = captureName(route, width);
      return [
        { path: path.join("live-qa", role, file), fullPage: true },
        ...(role === "seeker" && route === "/alerts" ? [{ path: path.join("live-qa", role, `alerts-saved-${width}.png`), fullPage: true, animations: "disabled" }] : []),
        ...(role === "seeker" && NO_ACCOUNT_MENU.includes(route) ? [] : [{ path: path.join("live-qa", role, file.replace(/\.png$/, "-account-menu.png")), fullPage: true, animations: "disabled" }]),
      ];
    }))));
  });

  it("opens the actual Saved alerts button after Notifications, settles its GET and captures both widths without writes", async () => {
    const h = harness();
    const { code, summary } = await run(h);
    expect(code).toBe(0);
    expect(h.calls.filter(c => c.startsWith("CLICK Saved alerts"))).toEqual(VIEWPORTS.map(({ width }) => `CLICK Saved alerts seeker/alerts@${width}`));
    expect(h.calls.filter(c => c.startsWith("GET "))).toEqual(VIEWPORTS.map(() => `GET ${ORIGIN}/api/seeker-alerts`));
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

  it("BUG-7167: a slow Saved alerts click keeps the full click-plus-response window instead of filing a false timeout", async () => {
    // The live failure (run 52740540416, 320 px): a cold page delayed the click past the old shared 10 s quiet window,
    // the GET then answered 200 and the Saved view loaded, yet the expired waiter recorded "failed or timed out".
    const h = harness({ pages: { "seeker/alerts@320": { savedClickDelayMs: 11_000 } } });
    const { code, summary } = await run(h);
    expect(code).toBe(0);
    const route = summary.roles[0].routes.find((r: { route: string; width: number }) => r.route === "/alerts" && r.width === 320);
    expect(route).toMatchObject({ savedAlertsStatus: 200, savedAlertsCapture: "seeker/alerts-saved-320.png", fails: [] });
    expect(bugsFromSummary(summary)).toEqual([]);
    const wait = h.calls.find(c => c.startsWith("WAIT saved response seeker/alerts@320"));
    // The deadline covers the click's own wait (15 s) plus the response window (10 s), not only the quiet window.
    expect(Number(wait?.split(" ").at(-1))).toBeGreaterThanOrEqual(25_000);
  });

  it("BUG-7167: a cold API response inside the combined window still records 200", async () => {
    const h = harness({ pages: { "seeker/alerts@390": { savedResponseDelayMs: 11_000 } } });
    const { code, summary } = await run(h);
    expect(code).toBe(0);
    expect(summary.roles[0].routes.find((r: { route: string; width: number }) => r.route === "/alerts" && r.width === 390))
      .toMatchObject({ savedAlertsStatus: 200, fails: [] });
  });

  it("BUG-7167: a response that never arrives inside the combined window still fails the route", async () => {
    const h = harness({ pages: { "seeker/alerts@320": { savedResponseDelayMs: 30_000 } } });
    const { code, summary } = await run(h);
    expect(code).toBe(1);
    const route = summary.roles[0].routes.find((r: { route: string; width: number }) => r.route === "/alerts" && r.width === 320);
    expect(route.fails).toContain("saved alerts: GET /api/seeker-alerts failed or timed out");
    expect(route.savedAlertsStatus).toBeNull();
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
      "WAIT Account menu seeker/plans@390 visible 15000",
      "VISIBLE Account menu seeker/plans@390",
      "CLICK Account menu seeker/plans@390",
    ]);
  });

  it("QA-account-menu-cold-start: the account menu wait covers the measured cold auth.me latency (D-1024, issues #4402-#4404)", async () => {
    const h = harness({ pages: { "seeker/plans@390": { accountMenuButtonLate: true } } });
    const { code } = await run(h);
    expect(code).toBe(0);
    const wait = h.calls.find(c => c.startsWith("WAIT Account menu seeker/plans@390"));
    const timeout = Number(wait?.split(" ").at(-1));
    // D-1024 measured a cold /api/trpc/auth.me at up to 8.7 s; the wait must cover it with margin.
    expect(timeout).toBeGreaterThanOrEqual(10_000);
  });

  it("records a missing account button as stable route-and-width failures for one deduplicated automated issue", async () => {
    const h = harness({ pages: { "seeker/plans": { accountMenuButtonVisible: false } } });
    const { code, summary } = await run(h);
    const routes = summary.roles[0].routes.filter((r: { route: string }) => r.route === "/plans");
    expect(code).toBe(1);
    expect(routes.map((r: { width: number }) => r.width)).toEqual([1280, 390, 320]);
    expect(routes.map((r: { fails: string[] }) => r.fails)).toEqual([
      ["account menu: button Account menu is not visible"],
      ["account menu: button Account menu is not visible"],
      ["account menu: button Account menu is not visible"],
    ]);
    expect(h.calls.some(c => c.startsWith("KEY Escape seeker/plans@"))).toBe(false);
    expect(h.calls.some(c => c === "CLICK Account menu seeker/plans@1280")).toBe(false);
    const saved = JSON.parse(h.files.get(path.join("live-qa", "summary.json")) ?? "{}");
    expect(saved.roles[0].routes[0].fails).toEqual(routes[0].fails);
    const issues = bugsFromSummary(saved).filter(bug => bug.key === "seeker:/plans");
    expect(issues).toHaveLength(1);
    expect(issues[0]?.body).toContain("**1280px**");
    expect(issues[0]?.body).toContain("**390px**");
    expect(issues[0]?.body).toContain("**320px**");
    expect(issues[0]?.body?.match(/account menu: button Account menu is not visible/g)).toHaveLength(3);
  });

  it("BUG-4402: reloads a route once when the account menu is not visible because the page rendered signed-out, then passes", async () => {
    const h = harness({ pages: { "seeker/suggest-company@1280": { accountMenuButtonAfterRetry: true } } });
    const { code, summary } = await run(h, { roles: ["seeker"], passwords: { seeker: SEEKER_PW, referrer: "" } });
    expect(code).toBe(0);
    const route = summary.roles[0].routes.find((r: { route: string; width: number }) => r.route === "/suggest-company" && r.width === 1280);
    expect(route.fails).toEqual([]);
    expect(route.accountMenuError).toBeUndefined();
    expect(route.accountMenuCapture).toBe("seeker/suggest-company-1280-account-menu.png");
    expect(h.calls.filter(c => c === `GOTO ${ORIGIN}/suggest-company 1280`)).toHaveLength(2);
    expect(h.calls.filter(c => c === "CLICK Account menu seeker/suggest-company@1280")).toHaveLength(1);
  });

  it("records a missing Sign out item, closes the menu with Escape, and never selects it", async () => {
    const h = harness({ pages: { "seeker/requests@390": { signOutVisible: false } } });
    const { code, summary } = await run(h);
    const route = summary.roles[0].routes.find((r: { route: string; width: number }) => r.route === "/requests" && r.width === 390);
    expect(code).toBe(1);
    expect(route.fails).toEqual(["account menu: Sign out menu item did not become visible within 15000 ms"]);
    const menuClick = h.calls.indexOf("CLICK Account menu seeker/requests@390");
    const menuWait = h.calls.indexOf("WAIT Sign out seeker/requests@390 visible 15000");
    const menuCapture = h.calls.indexOf("SCREENSHOT live-qa/seeker/requests-390-account-menu.png");
    const escape = h.calls.lastIndexOf("KEY Escape seeker/requests@390");
    expect(menuClick).toBeGreaterThanOrEqual(0);
    expect(menuWait).toBeGreaterThan(menuClick);
    expect(menuCapture).toBeGreaterThan(menuWait);
    expect(escape).toBeGreaterThan(menuCapture);
    expect(h.calls.some(c => c === "CLICK Sign out seeker/requests@390")).toBe(false);
    expect(route.accountMenuCapture).toBe("seeker/requests-390-account-menu.png");
  });

  it("QA-account-menu-retry: reopens the menu once when Sign out misses after the first opening, then passes", async () => {
    const key = "seeker/requests@390";
    const h = harness({ pages: { [key]: { signOutVisibleAfterRetry: true } } });
    const { code, summary } = await run(h);
    expect(code).toBe(0);
    const route = summary.roles[0].routes.find((r: { route: string; width: number }) => r.route === "/requests" && r.width === 390);
    expect(route.fails).toEqual([]);
    expect(route.accountMenuError).toBeUndefined();
    expect(route.accountMenuCapture).toBe("seeker/requests-390-account-menu.png");
    expect(h.calls.filter(c => c === `CLICK Account menu ${key}`)).toHaveLength(2);
    expect(h.calls.filter(c => c === `WAIT Sign out ${key} visible 15000`)).toHaveLength(2);
    expect(h.calls.filter(c => c === `GOTO ${ORIGIN}/requests 390`)).toHaveLength(1);
    expect(h.calls.filter(c => c === "SCREENSHOT live-qa/seeker/requests-390-account-menu.png")).toHaveLength(1);
    expect(h.calls.some(c => c === `CLICK Sign out ${key}`)).toBe(false);
    const firstWait = h.calls.indexOf(`WAIT Sign out ${key} visible 15000`);
    const escape = h.calls.indexOf(`KEY Escape ${key}`, firstWait + 1);
    const secondClick = h.calls.indexOf(`CLICK Account menu ${key}`, firstWait + 1);
    expect(escape).toBeGreaterThan(firstWait);
    expect(secondClick).toBeGreaterThan(escape);
  });

  it("QA-account-menu-retry: still fails with the exact message when both openings miss, with one capture and Escape", async () => {
    const key = "seeker/requests@390";
    const h = harness({ pages: { [key]: { signOutVisible: false } } });
    const { code, summary } = await run(h);
    expect(code).toBe(1);
    const route = summary.roles[0].routes.find((r: { route: string; width: number }) => r.route === "/requests" && r.width === 390);
    expect(route.fails).toEqual(["account menu: Sign out menu item did not become visible within 15000 ms"]);
    expect(h.calls.filter(c => c === `CLICK Account menu ${key}`)).toHaveLength(2);
    expect(h.calls.filter(c => c === `WAIT Sign out ${key} visible 15000`)).toHaveLength(2);
    expect(h.calls.filter(c => c === "SCREENSHOT live-qa/seeker/requests-390-account-menu.png")).toHaveLength(1);
    expect(h.calls.filter(c => c === `KEY Escape ${key}`).length).toBeGreaterThanOrEqual(1);
    expect(h.calls.some(c => c === `CLICK Sign out ${key}`)).toBe(false);
  });

  it("stops a role at a failed sign-in, never retries, and still runs the other role", async () => {
    const h = harness({ signIn: { seeker: 401, referrer: 200 } });
    const { code, summary } = await run(h);
    expect(code).toBe(1);
    expect(h.calls.filter(c => c.includes("seeker@"))).toHaveLength(1);
    expect(h.calls.some(c => c.startsWith("GOTO") && ROUTES.seeker.includes(new URL(c.split(" ")[1]).pathname) && !ROUTES.referrer.includes(new URL(c.split(" ")[1]).pathname))).toBe(false);
    expect(summary.roles[0].signIn).toMatchObject({ ok: false, status: 401 });
    expect(h.lines.join("\n")).toMatch(/seeker: sign-in failed \(401\).*reset/);
    expect(summary.roles[1].routes).toHaveLength(ROUTES.referrer.length * 3);
  });

  it("BUG-4438: writes a summary with the role's sign-in failure when the sign-in request times out", async () => {
    const h = harness({ signInError: { referrer: "apiRequestContext.post: Timeout 30000ms exceeded." } });
    const { code, summary } = await run(h);
    expect(code).toBe(1);
    const saved = JSON.parse(h.files.get(path.join("live-qa", "summary.json")) ?? "{}");
    expect(saved).toEqual(summary);
    expect(saved.roles[0].signIn).toMatchObject({ ok: true, status: 200 });
    expect(saved.roles[1].signIn).toMatchObject({ ok: false, status: null });
    expect(saved.roles[1].signIn.message).toContain("Timeout 30000ms exceeded");
    expect(h.summaries.join("")).toContain("| referrer | sign-in | |  | | FAILED: apiRequestContext.post: Timeout 30000ms exceeded. |");
    expect(bugsFromSummary(saved).map(bug => bug.key)).toEqual(["referrer:sign-in"]);
  });

  it("BUG-4438: writes a summary with a /run failure when the browser cannot launch", async () => {
    const h = harness({ launchError: "browser launch failed" });
    const { code, summary } = await run(h);
    expect(code).toBe(1);
    const saved = JSON.parse(h.files.get(path.join("live-qa", "summary.json")) ?? "{}");
    expect(saved).toEqual(summary);
    expect(saved.roles[0].routes).toContainEqual(expect.objectContaining({ route: "/run", fails: [expect.stringContaining("could not complete")] }));
    expect(bugsFromSummary(saved).map(bug => bug.key)).toEqual(["run:/run"]);
    expect(h.summaries.join("")).toContain("/run");
  });

  it("BUG-4438: writes a summary and marks the role incomplete when a page crashes mid-run", async () => {
    const h = harness({ newPageError: { referrer: "page crashed" } });
    const { code, summary } = await run(h);
    expect(code).toBe(1);
    const saved = JSON.parse(h.files.get(path.join("live-qa", "summary.json")) ?? "{}");
    expect(saved).toEqual(summary);
    expect(saved.roles[1].complete).toBe(false);
    expect(saved.roles[1].routes).toContainEqual(expect.objectContaining({ route: "/run", fails: [expect.stringContaining("could not complete")] }));
    expect(bugsFromSummary(saved).map(bug => bug.key)).toEqual(["referrer:/run"]);
    const actions = planIssueActions({ summary: saved, openIssues: [{ number: 1, body: "<!-- live-qa-key: referrer:/queue -->" }], runUrl: "https://run" });
    expect(actions.some(action => action.kind === "close")).toBe(false);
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
    expect(JSON.parse(h.files.get(path.join("live-qa", "summary.json")) ?? "{}").roles[0].routes[0].clientErrors).toEqual(["400 POST /api/auth/refresh"]);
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

  it("captures referrer home and setup at both widths after one sign-in without other writes", async () => {
    const h = harness();
    const { code, summary } = await run(h, { roles: ["referrer"], passwords: { referrer: REFERRER_PW } });
    expect(code).toBe(0);
    expect(summary.roles).toHaveLength(1);
    expect(summary.roles[0]).toMatchObject({ role: "referrer", signIn: { ok: true, status: 200 } });
    expect(h.calls.filter(c => /^(POST|PUT|PATCH|DELETE) /.test(c))).toEqual([
      `POST ${ORIGIN}/api/auth/reviewer/sign-in referrer@reviewer.skipwait.me`,
    ]);
    for (const route of ["/referrer-home", "/referrer-setup"]) {
      expect(summary.roles[0].routes.filter((r: { route: string }) => r.route === route)).toMatchObject(VIEWPORTS.map(({ width }) => ({
        route, width, status: 200, title: `Title ${route}`, finalPath: route,
        capture: `referrer/${route.slice(1)}-${width}.png`,
        accountMenuCapture: `referrer/${route.slice(1)}-${width}-account-menu.png`,
        fails: [], findings: [],
      })));
      for (const { width } of VIEWPORTS) {
        expect(h.calls).toContain(`GOTO ${ORIGIN}${route} ${width}`);
        expect(h.files.get(path.join("live-qa", "referrer", `${route.slice(1)}-${width}.png`))).toBe("png");
        expect(h.files.get(path.join("live-qa", "referrer", `${route.slice(1)}-${width}-account-menu.png`))).toBe("png");
        expect(h.summaries.join("")).toContain(`| referrer | ${route} | ${width} | 200 | Title ${route} | ok |`);
      }
    }
    expect(JSON.parse(h.files.get(path.join("live-qa", "summary.json")) ?? "{}")).toEqual(summary);
  });

  describe("referrer preference captures", () => {
    const step = " region:Your next step";
    const progress = ' list:Setup progress li[aria-current="step"]';
    const saved = [`${step} text:Your referral preferences are saved. You can update them whenever you need.`, `${step} link:Edit referral settings`];
    const ready = [`${progress} text:Current step: Ready`, `${step} status text:Saved`, `${step} status button:Edit`, `${step} status link:Go to referrer home`];
    const wizard = [`${progress} text:Current step: Roles`, `${step} heading:Which roles can you judge?`];
    const queue = `${step} link:Open referral queue`;
    const waiting = [queue, `${step} text:Review the referral requests waiting for you.`];
    const referrer = { roles: ["referrer"] };

    it("labels only the saved-idle and Ready screenshots at both widths in JSON and Markdown", async () => {
      const h = harness({ pages: { "referrer/referrer-home": { visible: saved }, "referrer/referrer-setup": { visible: ready } } });
      const { code, summary } = await run(h, referrer);
      const written = JSON.parse(h.files.get("live-qa/summary.json") ?? "{}");
      expect(written).toEqual(summary);
      expect(code).toBe(0);
      expect(bugsFromSummary(written)).toEqual([]);
      expect(written.roles[0].routes.filter((r: { preferenceState?: string }) => r.preferenceState)).toHaveLength(VIEWPORTS.length * 2);
      for (const { width } of VIEWPORTS) {
        for (const [route, preferenceState] of [["/referrer-home", "saved-idle"], ["/referrer-setup", "ready-summary"]]) {
          expect(written.roles[0].routes).toContainEqual(expect.objectContaining({ route, width, preferenceState, capture: `referrer/${captureName(route, width)}` }));
          expect(h.summaries[0]).toContain(`| referrer | ${route} | ${width} | 200 | Title ${route} | ok | ${preferenceState} |`);
        }
      }
      expect(h.calls.filter(c => c.startsWith("CLICK ")).every(c => c.startsWith("CLICK Account menu "))).toBe(true);
    });

    it.each([
      [waiting, wizard, "waiting", "wizard"],
      [[queue], [], "unknown", "unknown"],
      [[queue, `${step} text:We are checking your verified access and referral queue.`], [`${step} text:We are checking your verified work email and saved referral preferences.`], "loading", "loading"],
      [[queue, `${step} text:You can still open your referral queue while we reconnect.`], [`${step} text:Return to your referrer home while we reconnect.`], "unavailable", "unavailable"],
      [[`${step} link:Set referral preferences`], ready.slice(1), "setup-prompt", "unknown"],
      [[`${step} link:Review referral settings`], ready.slice(0, -1), "review-settings", "unknown"],
      [saved.slice(0, 1), ready.filter(item => !item.endsWith("button:Edit")), "unknown", "unknown"],
      [[...saved, queue], [...ready, ...wizard], "unknown", "unknown"],
    ] as const)("describes %s and %s without changing verdicts", async (home, setup, homeState, setupState) => {
      const h = harness({ pages: { "referrer/referrer-home": { visible: [...home] }, "referrer/referrer-setup": { visible: [...setup] } } });
      const { code, summary } = await run(h, referrer);
      expect(summary.roles[0].routes.slice(0, 2)).toMatchObject([{ preferenceState: homeState }, { preferenceState: setupState }]);
      expect(code).toBe(0);
      expect(bugsFromSummary(summary)).toEqual([]);
    });

    it("rejects a changed screen, non-200, redirect or failed locator without recording its error text", async () => {
      const h = harness({ pages: {
        "referrer/referrer-home@1280": { visible: saved, afterCapture: waiting },
        "referrer/referrer-setup@1280": { visible: ready, status: 404 },
        "referrer/referrer-home@390": { visible: saved, finalPath: "/sign-in" },
        "referrer/referrer-setup@390": { get visible(): string[] { throw new Error("private preference text"); } },
      } });
      const { code, summary } = await run(h, referrer);
      expect(code).toBe(0);
      expect(summary.roles[0].routes.filter((r: { preferenceState?: string }) => r.preferenceState)).toMatchObject([
        { preferenceState: "unknown" }, { preferenceState: "unavailable" }, { preferenceState: "redirected" }, { preferenceState: "unknown" },
        { preferenceState: "unknown" }, { preferenceState: "unknown" },
      ]);
      expect(everything(h)).not.toMatch(/private preference text|saved-idle|ready-summary/);
    });

    it("replaces rather than reuses evidence on a reload, even if navigation or capture fails", async () => {
      const reload = (visible: string[], retry: PageScript) => ({ visible, accountMenuButtonAfterRetry: true, retry });
      const h = harness({ pages: {
        "referrer/referrer-home@1280": reload(saved, { visible: waiting }),
        "referrer/referrer-setup@1280": reload(ready, { visible: wizard }),
        "referrer/referrer-home@390": reload(saved, { throws: "navigation failed" }),
        "referrer/referrer-setup@390": reload(ready, { visible: ready, screenshotError: true }),
      } });
      const { code, summary } = await run(h, referrer);
      expect(code).toBe(1);
      expect(summary.roles[0].routes.filter((r: { preferenceState?: string }) => r.preferenceState)).toMatchObject([
        { preferenceState: "waiting" }, { preferenceState: "wizard" },
        { preferenceState: "unavailable", capture: null, status: null }, { preferenceState: "unavailable", capture: null },
        { preferenceState: "unknown" }, { preferenceState: "unknown" },
      ]);
      expect(everything(h)).not.toMatch(/saved-idle|ready-summary/);
    });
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
      `GOTO ${ORIGIN}/employer 320`, `GOTO ${ORIGIN}/employer/talent 320`, `GOTO ${ORIGIN}/employer/billing 320`,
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
    const concurrency = WORKFLOW.match(/^concurrency:\n(?: {2}.*\n)+/m)?.[0] ?? "";
    expect(concurrency).toContain("  group: live-qa-${{ github.event_name }}${{ github.event_name == 'workflow_dispatch' && format('-%s', inputs.mode) || '' }}\n");
    expect(concurrency).not.toMatch(/^ {2}group: live-qa$/m);
    expect(concurrency).toContain("  cancel-in-progress: false\n");
    expect(WORKFLOW).toContain("timeout-minutes: 20");
    expect(WORKFLOW).toContain("ref: main");
    expect(WORKFLOW).toContain("pnpm exec playwright install --with-deps chromium");
    expect(WORKFLOW).toMatch(/name: live-qa-\$\{\{ steps\.qa\.outputs\.web_sha \|\| github\.run_id \}\}/);
    expect(WORKFLOW).toContain("retention-days: 14");
    expect(WORKFLOW).not.toContain("REVIEWER_ALLOW_ADMIN");
    expect(WORKFLOW).not.toMatch(/https?:\/\/(?!skipwait\.me(?:["'`\s)/]|$))/m);
  });
});
