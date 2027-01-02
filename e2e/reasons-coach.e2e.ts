// REASONS-coach-ui-qa (D-094/D-431): synthetic sandbox journey for the real
// /ask page and explore AskDrawer mounts. The shared source flag stays false;
// a test-only Vite transform exposes it only for this file's `?coach-proof=on`
// requests. Every API response is a local fictional fixture over loopback: no
// provider, no real account, no production write.
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { expect, test, type Browser, type BrowserContext, type Page } from "playwright/test";
import { LAUNCH_COMPANY_SEED } from "../shared/companyDirectorySeed";
import { REASONS_COACH_HELP, REASONS_COACH_LIMIT_MESSAGE } from "../shared/reasonsCoach";
import { settleConsent } from "./consent";

const root = fileURLToPath(new URL("..", import.meta.url));
const coachPath = resolve(root, "shared/reasonsCoach.ts");
const serverScript = resolve(root, "design/goal-ui/captures/reasons-coach/vite-server.mjs");
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const REASONS = ["Led a checkout redesign that cut drop-off 18%.", "Shipped a design system used by 40 teams.", "Built the onboarding flow end to end."];
const WIPRO_SEED = LAUNCH_COMPANY_SEED.find(company => company.slug === "wipro");
if (!WIPRO_SEED) throw new Error("missing Wipro fixture seed");
const WIPRO = { ...WIPRO_SEED, openToReferrals: true };
const CREATED = { requestId: 501, companyDomain: "wipro.com", coverageStatus: "visible", fastTrack: false, slots: { plan: "free", planLabel: "Free", open: 1, cap: 3, full: false, nextPlan: null } };
const SETUP = { goal: "Actively looking", roles: [], level: "", links: [], city: "", countries: "", remote: true, visa: "No sponsorship needed", resume: { id: 77, fileName: "ada-resume.pdf" } };
const SEEKER = { id: 7, name: "Ada Byron", email: "ada@fixture.example", role: "user" };

type CoachMode = "questions" | "empty" | "limit" | "unavailable" | "network";
type State = {
  coachMode: CoachMode;
  coachDelayMs: number;
  coachRequests: { key: string | undefined; body: Record<string, unknown> }[];
  sends: Record<string, unknown>[];
  events: string[];
  unmocked: string[];
};

function fixtureState(coachMode: CoachMode = "questions", coachDelayMs = 0): State {
  return { coachMode, coachDelayMs, coachRequests: [], sends: [], events: [], unmocked: [] };
}

let serverProcess: ReturnType<typeof spawn> | undefined;
let base = "";

test.beforeAll(async () => {
  expect(readFileSync(coachPath, "utf8")).toContain('export const REASONS_COACH_ENABLED = runtimeFlag("REASONS_COACH_ENABLED", false);');
  serverProcess = spawn(process.execPath, [serverScript], { cwd: root, stdio: ["ignore", "pipe", "pipe"] });
  let stderr = "";
  serverProcess.stderr?.on("data", chunk => { stderr += String(chunk); });
  const line = await new Promise<string>((resolveLine, rejectLine) => {
    const timeout = setTimeout(() => rejectLine(new Error(`proof server did not start: ${stderr}`)), 60_000);
    serverProcess?.once("exit", code => { clearTimeout(timeout); rejectLine(new Error(`proof server exited ${code}: ${stderr}`)); });
    const reader = createInterface({ input: serverProcess!.stdout! });
    reader.on("line", text => {
      if (!text.startsWith("READY ")) return;
      clearTimeout(timeout);
      reader.close();
      resolveLine(text);
    });
  });
  base = line.slice("READY ".length).trim();
});

test.afterAll(async () => {
  if (serverProcess && serverProcess.exitCode === null) {
    serverProcess.kill("SIGTERM");
    await new Promise(resolveExit => {
      const timer = setTimeout(() => { serverProcess?.kill("SIGKILL"); resolveExit(undefined); }, 5_000);
      serverProcess?.once("exit", () => { clearTimeout(timer); resolveExit(undefined); });
    });
  }
  expect(readFileSync(coachPath, "utf8")).toContain('export const REASONS_COACH_ENABLED = runtimeFlag("REASONS_COACH_ENABLED", false);');
});

async function openContext(browser: Browser, width: number, state: State): Promise<BrowserContext> {
  const context = await browser.newContext({
    viewport: { width, height: width === 1280 ? 800 : 844 }, locale: "en-US", timezoneId: "UTC", reducedMotion: "reduce", serviceWorkers: "block",
  });
  await context.addInitScript(() => {
    try {
      localStorage.setItem("skipwait:cookie-consent", "essential");
      localStorage.setItem("sw:language-consent", "1");
    } catch { /* opaque initial document before the origin page loads */ }
  });
  await context.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.hostname !== "127.0.0.1") return route.abort("blockedbyclient");
    if (!url.pathname.startsWith("/api/")) return route.continue();
    const method = request.method();
    const json = (status: number, body: unknown) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (url.pathname.startsWith("/api/trpc/")) {
      const names = url.pathname.slice("/api/trpc/".length).split(",");
      const body = names.map(name => ({ result: { data: { json: name === "auth.me" ? SEEKER : null } } }));
      return json(200, url.searchParams.get("batch") ? body : body[0]);
    }
    if (url.pathname === "/api/ask/reasons-coach" && method === "POST") {
      state.events.push("coach-request");
      state.coachRequests.push({ key: request.headers()["idempotency-key"], body: JSON.parse(request.postData() ?? "{}") as Record<string, unknown> });
      if (state.coachDelayMs > 0) await new Promise(resolve => setTimeout(resolve, state.coachDelayMs));
      if (state.coachMode === "network") return route.abort("failed");
      if (state.coachMode === "limit") return json(429, { error: REASONS_COACH_LIMIT_MESSAGE });
      if (state.coachMode === "unavailable") return json(503, { error: "Coaching is unavailable right now." });
      if (state.coachMode === "empty") return json(200, { questions: [] });
      state.events.push("coach-answered");
      return json(200, { questions: ["Which result did you get there?"] });
    }
    if (url.pathname === "/api/company-referrals" && method === "POST") {
      state.events.push("send");
      state.sends.push(JSON.parse(request.postData() ?? "{}") as Record<string, unknown>);
      return json(200, CREATED);
    }
    // D-538: the released first-request sheet asks once; this fixture is already verified/not eligible.
    if (url.pathname === "/api/account/both-roles-prompt" && method === "GET") return json(200, { show: false });
    if (url.pathname === "/api/companies") return json(200, { companies: [WIPRO], openCount: 1 });
    if (url.pathname === "/api/best-bets") return json(200, { profilePrompt: true, bets: [] });
    if (url.pathname === "/api/companies/wipro") return json(200, { company: WIPRO });
    if (url.pathname === "/api/companies/wipro/opportunities") return json(200, { opportunities: [] });
    // ACTIVATION-coverage-before-resume (#99): the composer reads the public coverage answer for the company in
    // the link field before it asks for a resume, so the journey answers that read rather than discovering it as
    // an unmocked request. Wipro is the fixture company here, so it is covered.
    if (url.pathname.startsWith("/api/company-coverage/")) {
      const domain = decodeURIComponent(url.pathname.slice("/api/company-coverage/".length));
      return json(200, { domain, state: "covered", companyName: "Wipro", companySlug: "wipro" });
    }
    if (url.pathname === "/api/company-referrals/quote") return json(200, { level: 1, cost: 1, totalAvailable: 4, shortfall: 0 });
    if (url.pathname === "/api/company-referrals/mine") return json(200, { requests: [] });
    if (url.pathname === "/api/company-referrals/access") return json(200, { verifiedCompanyAccess: false, workEmailDomain: null, companyName: null, companyInitials: null });
    if (url.pathname === "/api/company-demand") return json(200, { companies: [] });
    if (url.pathname === "/api/skippie/access") return json(200, { available: false });
    if (url.pathname === "/api/trust/score-summary") return json(200, { enabled: true, referrer: null, seeker: null });
    if (url.pathname === "/api/locations/default") return json(404, { error: "unavailable" });
    if (url.pathname === "/api/job-link/preview" && method === "POST") return json(404, { error: "preview unavailable" });
    if (url.pathname === "/api/work-items") return json(200, { items: [] });
    // VOUCH-evidence (D-572) released: the composer reads saved verified employers; none here.
    if (url.pathname === "/api/seeker/verified-employers") return json(200, { employers: [] });
    if (url.pathname === "/api/account/signup-language" && method === "POST") return route.fulfill({ status: 204, body: "" });
    // D-1245: the shell reports the closed campaign labels once per account per device; nothing to record here.
    if (url.pathname === "/api/account/signup-attribution" && method === "POST") return route.fulfill({ status: 204, body: "" });
    // FUNNEL-drawer-open: opening the drawer reports one closed-set step to the public counter, which answers 204
    // whether it counted or not. Intentional, so it is answered here rather than recorded as an unmocked request.
    if (url.pathname === "/api/funnel/step" && method === "POST") return route.fulfill({ status: 204, body: "" });
    if (url.pathname.startsWith("/api/credits/summary")) return json(200, { summary: { totalAvailable: 4 } });
    // OFFER-early-bird-release (D-474): the released Claim offer check reads the banded offer; off here.
    if (url.pathname === "/api/chargebee/banded/offer") return json(200, { onSale: false });
    if (url.pathname === "/api/profile/setup") return json(200, SETUP);
    if (url.pathname === "/api/ask-drafts") return json(200, method === "GET" ? { draft: null } : method === "PUT" ? { draft: { updatedAt: "x" } } : { ok: true });
    if (url.pathname === "/api/company-response-time") return json(200, { version: 1, windowDays: 90, state: "insufficient" });
    if (url.pathname === "/api/notifications/unread-count") return json(200, { count: 0 });
    if (url.pathname === "/api/notifications") return json(200, { notifications: [], unreadCount: 0 });
    if (url.pathname === "/api/account/preferences") return json(200, { preferences: { timeZone: "UTC", dateFormat: "mdy", language: "en" } });
    if (url.pathname === "/api/auth/passkey/availability") return json(200, { available: false });
    if (url.pathname === "/api/auth/passkey/list") return json(200, { passkeys: [] });
    // CIRCLE-release (D-565): the composer's circle coverage reads the seeker's circles; this seeker is in none.
    // PERF-first-api-cold-start (D-1024): the shell starts the API container at parse time on a route with no
    // prefetch of its own. Session-free, answer unused, nothing written - expected, so not an unmocked request.
    if (url.pathname === "/api/health") return json(200, { ok: true });
    if (url.pathname === "/api/circles" && method === "GET") return json(200, { circles: [] });
    // OPEN-release: the sent state offers "Open to referrals"; this seeker has not opted in.
    if (url.pathname === "/api/open-referrals/seeker/state" && method === "GET") return json(200, { consent: false });
    if (url.pathname === "/api/open-referrals/seeker/options" && method === "GET") return json(200, { companies: [{ slug: "wipro", name: "Wipro" }], roles: [], page: 0, hasMore: false });
    state.unmocked.push(`${method} ${url.pathname}`);
    return json(404, { error: "Fixture route not provided" });
  });
  return context;
}

async function fillAsk(page: Page) {
  // The /explore search box is labelled "Job title, company or job link", which Playwright's
  // substring label match also resolves, so the composer field is anchored at the start.
  const link = page.getByLabel(/^Job link/);
  await link.fill("https://careers.wipro.com/jobs/1234567-product-designer");
  await link.blur();
  await page.getByPlaceholder(/One result/).fill(REASONS[0]);
  await page.getByPlaceholder(/Another result/).fill(REASONS[1]);
  await page.getByPlaceholder(/A third reason/).fill(REASONS[2]);
  await page.getByTestId("goal-verified-mark").waitFor();
}

async function waitForSend(page: Page) {
  await expect(page.getByRole("heading", { name: "Referral request sent to Wipro." })).toBeVisible();
}

function expectSendBody(body: Record<string, unknown>, reasons = REASONS) {
  expect(body.companySlug).toBe("wipro");
  expect(body.targetRoleUrl).toBe("https://careers.wipro.com/jobs/1234567-product-designer");
  expect(body.attachmentIds).toEqual([77]);
  expect(body.candidateMessage).toBe(reasons.join("\n"));
  expect(Object.keys(body).sort()).toEqual(["attachmentIds", "candidateMessage", "companySlug", "contactEmail", "targetRoleUrl"]);
}

test("shipped switch off: neither real mount shows a coach control, and Send is unchanged at 1280 and 390", async ({ browser }) => {
  for (const width of [1280, 390]) {
    const state = fixtureState();
    const context = await openContext(browser, width, state);
    try {
      const page = await context.newPage();
      await page.goto(`${base}/ask?coach-proof=off`, { waitUntil: "domcontentloaded" });
      await settleConsent(page);
      await page.getByRole("heading", { name: "Get referred." }).waitFor();
      await fillAsk(page);
      await expect(page.getByRole("button", { name: "Sharpen this" })).toHaveCount(0);
      await page.getByRole("button", { name: "Send referral request" }).click();
      await waitForSend(page);
      expect(state.coachRequests).toHaveLength(0);
      expect(state.sends).toHaveLength(1);
      expectSendBody(state.sends[0] ?? {});
      expect(state.unmocked).toEqual([]);
    } finally { await context.close(); }
  }
});

test("ask at 1280: explicit press is keyed, slow answer never blocks the unchanged Send, and the late question appears", async ({ browser }) => {
  const state = fixtureState("questions", 1500);
  const context = await openContext(browser, 1280, state);
  try {
    const page = await context.newPage();
    await page.goto(`${base}/ask?coach-proof=on`, { waitUntil: "domcontentloaded" });
    await page.getByRole("heading", { name: "Get referred." }).waitFor();
    await fillAsk(page);
    expect(state.coachRequests).toHaveLength(0);
    await page.getByRole("button", { name: "Sharpen this" }).click();
    const pending = page.getByRole("button", { name: "Finding questions…" });
    await expect(pending).toBeVisible();
    await page.getByRole("button", { name: "Send referral request" }).click();
    await waitForSend(page);
    expect(state.sends).toHaveLength(1);
    expectSendBody(state.sends[0] ?? {});
    expect(state.coachRequests).toHaveLength(1);
    expect(state.coachRequests[0]?.key).toMatch(UUID_V4);
    expect(state.coachRequests[0]?.body).toEqual({ reasons: REASONS, companyName: "Wipro" });
    await expect.poll(() => state.events.includes("coach-answered"), { timeout: 10_000 }).toBe(true);
    expect(state.events.indexOf("send")).toBeLessThan(state.events.indexOf("coach-answered"));
    expect(state.unmocked).toEqual([]);
  } finally { await context.close(); }
});

test("ask at 390: explicit press shows labelled questions, dismissal keeps the reasons, and a new press gets a new key", async ({ browser }) => {
  const state = fixtureState("questions", 300);
  const context = await openContext(browser, 390, state);
  try {
    const page = await context.newPage();
    await page.goto(`${base}/ask?coach-proof=on`, { waitUntil: "domcontentloaded" });
    await page.getByRole("heading", { name: "Get referred." }).waitFor();
    await fillAsk(page);
    expect(state.coachRequests).toHaveLength(0);
    await page.getByRole("button", { name: "Sharpen this" }).click();
    await expect(page.getByRole("button", { name: "Finding questions…" })).toBeVisible();
    await page.getByText("Which result did you get there?").waitFor();
    await expect(page.getByText("Coach suggests - your words, your facts")).toBeVisible();
    expect(await page.getByPlaceholder(/One result/).inputValue()).toBe(REASONS[0]);
    expect(await page.getByPlaceholder(/Another result/).inputValue()).toBe(REASONS[1]);
    expect(await page.getByPlaceholder(/A third reason/).inputValue()).toBe(REASONS[2]);
    await page.getByRole("button", { name: "Dismiss coaching" }).click();
    await expect(page.getByText("Which result did you get there?")).toHaveCount(0);
    expect(await page.getByPlaceholder(/One result/).inputValue()).toBe(REASONS[0]);
    await page.getByRole("button", { name: "Sharpen this" }).click();
    await page.getByText("Which result did you get there?").waitFor();
    expect(state.coachRequests).toHaveLength(2);
    expect(state.coachRequests[1]?.key).toMatch(UUID_V4);
    expect(state.coachRequests[1]?.key).not.toBe(state.coachRequests[0]?.key);
    expect(state.unmocked).toEqual([]);
  } finally { await context.close(); }
});

test("ask at 390: empty, 429, 503 and offline answers keep help and never block Send", async ({ browser }) => {
  for (const mode of ["empty", "limit", "unavailable", "network"] as const) {
    const state = fixtureState(mode);
    const context = await openContext(browser, 390, state);
    try {
      const page = await context.newPage();
      await page.goto(`${base}/ask?coach-proof=on`, { waitUntil: "domcontentloaded" });
      await page.getByRole("heading", { name: "Get referred." }).waitFor();
      await fillAsk(page);
      await page.getByRole("button", { name: "Sharpen this" }).click();
      const expected = mode === "limit" ? REASONS_COACH_LIMIT_MESSAGE : REASONS_COACH_HELP;
      await expect(page.getByText(expected).last()).toBeVisible();
      expect(state.coachRequests).toHaveLength(1);
      await expect(page.getByRole("button", { name: "Send referral request" })).toBeEnabled();
      await page.getByRole("button", { name: "Send referral request" }).click();
      await waitForSend(page);
      expect(state.sends).toHaveLength(1);
      expectSendBody(state.sends[0] ?? {});
      expect(state.unmocked).toEqual([]);
    } finally { await context.close(); }
  }
});

test("explore drawer at 390 and 1280: explicit keyed press and Send while pending", async ({ browser }) => {
  for (const width of [1280, 390]) {
    const state = fixtureState("questions", 900);
    const context = await openContext(browser, width, state);
    try {
      const page = await context.newPage();
      await page.goto(`${base}/explore?coach-proof=on`, { waitUntil: "domcontentloaded" });
      const row = page.getByRole("link", { name: /Wipro/ }).first();
      await row.waitFor();
      await row.click();
      await page.getByRole("button", { name: "Send referral request" }).waitFor();
      await fillAsk(page);
      await page.getByRole("button", { name: "Sharpen this" }).click();
      await expect(page.getByRole("button", { name: "Finding questions…" })).toBeVisible();
      expect(state.coachRequests).toHaveLength(1);
      expect(state.coachRequests[0]?.key).toMatch(UUID_V4);
      expect(state.coachRequests[0]?.body).toEqual({ reasons: REASONS, companyName: "Wipro" });
      await page.getByRole("button", { name: "Send referral request" }).click();
      await expect(page.getByText("Referral request sent to Wipro.")).toBeVisible();
      expect(state.sends).toHaveLength(1);
      expectSendBody(state.sends[0] ?? {});
      await expect.poll(() => state.events.includes("coach-answered"), { timeout: 10_000 }).toBe(true);
      expect(state.unmocked).toEqual([]);
    } finally { await context.close(); }
  }
});
