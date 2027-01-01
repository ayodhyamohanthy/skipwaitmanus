// ALERTS-channels-release (D-571, D-497): composed proof on the real Express server, real client bundle and
// real MySQL at 1280, 390 and 320. A signed-in seeker connects a Slack webhook and a Microsoft Teams webhook
// through the real /api/alert-channels routes, sees only masked hints, and the real alert-channel delivery
// module sends one digest message per person per UTC day through a fake transport (zero real external
// messages). WhatsApp stays off (404 and hidden). Fictional accounts and rows are created per run and removed
// in a finally block.
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import { eq, inArray } from "drizzle-orm";
import type { Page } from "playwright/test";
import {
  alertChannelDeliveries, alertChannelDestinations, canonicalPeople, users,
} from "../drizzle/schema";
import * as db from "../server/db";
import { createAlertChannelDelivery } from "../server/alertChannelsDelivery";
import { createAlertChannelsStore } from "../server/alertChannelsStore";
import { ALERT_CHANNELS_PATH, WHATSAPP_WEBHOOK_PATH } from "../shared/alertChannels";
import { devSignIn, expect, test } from "./fixtures";
import { settleConsent } from "./consent";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const CAPTURE_DIR = process.env.ALERT_CHANNELS_CAPTURE_DIR ? join(ROOT, process.env.ALERT_CHANNELS_CAPTURE_DIR) : null;
const target = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
if (!["127.0.0.1", "localhost"].includes(target.hostname)) throw new Error("ALERTS-channels QA requires a local e2e database");
process.env.DATABASE_URL = target.href;

const WIDTHS = [
  { label: "1280", width: 1280, height: 900 },
  { label: "390", width: 390, height: 844 },
  { label: "320", width: 320, height: 700 },
] as const;
const SLACK_URL = "https://hooks.slack.com/services/T000/B000/XXXXXXXXXXXXXXXX";
const TEAMS_URL = "https://contoso.webhook.office.com/webhookb2/abc123/IncomingWebhook/def456/ghi789";
const SECRET = "alert-channels-release-e2e-secret";
const NOW_MS = Date.parse("2026-12-18T12:00:00.000Z");
const UTC_DAY = "2026-12-18";
const EARLY_SESSION_EPOCH = new Date("2000-01-01T00:00:00.000Z");

type CaptureResult = { state: string; width: number; overflow: number; a11y: string[] };

const overflowOf = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/**
 * One failure line per violation, then a block per node: target, html, axe's failure summary, the checks'
 * measured data and the related nodes. A selector alone cannot say whether a target was too small or
 * something was covering it, and that ambiguity cost a night. Keep this shape identical in all six copies.
 */
async function a11yViolations(page: Page): Promise<string[]> {
  const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  const checks = (node: { any?: unknown[]; all?: unknown[]; none?: unknown[] }) =>
    [...(node.any ?? []), ...(node.all ?? []), ...(node.none ?? [])] as Array<{ id?: string; data?: unknown; relatedNodes?: Array<{ target?: unknown[] }> }>;
  return result.violations.map(violation => [
    `${violation.id} (${violation.impact}): ${violation.nodes.map(node => node.target.join(" ")).join(" | ")}`,
    ...violation.nodes.map(node => {
      const own = checks(node);
      const related = [...new Set(own.flatMap(check => (check.relatedNodes ?? []).map(item => (item.target ?? []).join(" ")).filter(Boolean)))];
      const data = own.filter(check => check.data !== undefined).map(check => `${check.id}: ${JSON.stringify(check.data)}`);
      return [
        `  target: ${node.target.join(" ")}`,
        `  html: ${node.html}`,
        `  why: ${(node.failureSummary ?? "").replace(/\s+/g, " ").trim()}`,
        ...(data.length ? [`  data: ${data.join(" ; ")}`] : []),
        ...(related.length ? [`  related: ${related.join(" | ")}`] : []),
      ].join("\n");
    }),
  ].join("\n"));
}

async function captureState(page: Page, state: string, viewport: (typeof WIDTHS)[number], results: CaptureResult[]): Promise<void> {
  const section = page.locator('[data-skipwait-screen="alert-channels"]');
  if (await section.count()) {
    // Bring the section's last control into the middle of the viewport so the fixed phone navigation
    // bar never covers the control under test (axe target-size flags an obscured target).
    const lastControl = section.locator("button, input").last();
    if (await lastControl.count()) await lastControl.evaluate(element => element.scrollIntoView({ block: "center", behavior: "instant" }));
    else await section.first().evaluate(element => element.scrollIntoView({ block: "center", behavior: "instant" }));
    await page.waitForTimeout(100);
  }
  await page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : undefined));
  await page.evaluate(() => document.fonts.ready);
  if (CAPTURE_DIR) {
    mkdirSync(CAPTURE_DIR, { recursive: true });
    await page.screenshot({ path: join(CAPTURE_DIR, `${state}-${viewport.label}.png`), fullPage: false, animations: "disabled" });
  }
  // Scan from the top of the page so no control is clipped by the sticky header or phone bar.
  // The app sets `html { scroll-behavior: smooth }`, so a plain scrollTo(0, 0) is still animating
  // when axe runs and the welcome banner's dismiss button is clipped at the viewport edge
  // (target-size). Scroll instantly and wait until the page is actually at the top.
  await page.evaluate(() => window.scrollTo({ top: 0, left: 0, behavior: "instant" }));
  await page.waitForFunction(() => window.scrollY === 0);
  await page.waitForTimeout(50);
  const overflow = await overflowOf(page);
  const a11y = await a11yViolations(page);
  results.push({ state, width: viewport.width, overflow, a11y });
  expect(overflow, `${state} horizontal overflow at ${viewport.width}`).toBeLessThanOrEqual(0);
  expect(a11y, `${state} axe WCAG 2.2 AA at ${viewport.width}`).toEqual([]);
}

function mergeResults(results: CaptureResult[]): void {
  if (!CAPTURE_DIR) return;
  mkdirSync(CAPTURE_DIR, { recursive: true });
  const file = join(CAPTURE_DIR, "results.json");
  let existing: { states?: CaptureResult[] } = {};
  try { existing = JSON.parse(readFileSync(file, "utf8")) as { states?: CaptureResult[] }; } catch { existing = {}; }
  const merged = [...(existing.states ?? []).filter(item => !results.some(next => next.state === item.state && next.width === item.width)), ...results]
    .sort((a, b) => a.state.localeCompare(b.state) || a.width - b.width);
  writeFileSync(file, `${JSON.stringify({ switch: "ALERTS_CHANNELS_ENABLED = true; WHATSAPP_ALERTS_ENABLED = false", states: merged }, null, 2)}\n`);
}

async function apiInPage(page: Page, method: string, path: string, body?: unknown) {
  return await page.evaluate(async ({ method: verb, path: targetPath, body: payload }) => {
    const init: RequestInit = {
      method: verb, credentials: "include", cache: "no-store",
      ...(payload === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) }),
    };
    const response = await fetch(targetPath, init);
    return { status: response.status, body: await response.json().catch(() => null) as Record<string, unknown> | null };
  }, { method, path, body });
}

for (const viewport of WIDTHS) {
  test(`ALERTS-channels-release: connect Slack and Teams through the real routes and settings at ${viewport.label}`, async ({ context, page }, info) => {
    test.setTimeout(120_000);
    const fx = await db.getDb();
    if (!fx) throw new Error("Local e2e MySQL is unavailable");
    const results: CaptureResult[] = [];
    const suffix = randomUUID().replaceAll("-", "").slice(0, 12);
    const actor = await devSignIn(context, `Alert Channels Seeker ${suffix}`);
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    const [seeker] = await fx.select({ id: users.id, canonicalPersonId: users.canonicalPersonId }).from(users).where(eq(users.email, actor.email));
    if (!seeker) throw new Error("Missing journey identity");
    const createdPeople: number[] = [];
    let personId = seeker.canonicalPersonId;
    try {
      if (personId === null) {
        const inserted = await fx.insert(canonicalPeople).values({ suspended: false, sessionsValidAfter: EARLY_SESSION_EPOCH }).$returningId();
        const created = Number(inserted[0]?.id);
        if (!Number.isSafeInteger(created) || created <= 0) throw new Error("Seeker canonical person insert failed");
        personId = created;
        createdPeople.push(created);
        await fx.update(users).set({ canonicalPersonId: created }).where(eq(users.id, seeker.id));
      }
      await page.goto("/settings?section=notifications");
      await settleConsent(page);
      await expect(page.getByRole("heading", { name: "Alerts beyond email" })).toBeVisible();
      const section = page.locator('[data-skipwait-screen="alert-channels"]');
      await expect(section.getByText(/At most one channel message a day/i)).toBeVisible();
      await expect(section.getByText(/Email stays on/i)).toBeVisible();
      // WhatsApp stays hidden and its endpoints answer 404 while WHATSAPP_ALERTS_ENABLED is false.
      expect(await section.getByText("WhatsApp", { exact: true }).count()).toBe(0);
      expect((await apiInPage(page, "POST", `${ALERT_CHANNELS_PATH}/whatsapp/start`, { phone: "+14155550123" })).status).toBe(404);
      expect((await apiInPage(page, "GET", WHATSAPP_WEBHOOK_PATH)).status).toBe(404);
      await captureState(page, "empty", viewport, results);

      // Invalid Slack URL shows the validation error without echoing the value.
      const slackInput = section.getByLabel("Slack webhook URL for daily alerts");
      await slackInput.fill("https://example.com/hook");
      expect(await section.getByRole("alert").textContent()).toContain("Slack incoming webhooks start with https://hooks.slack.com/");
      await captureState(page, "error", viewport, results);

      // Connect Slack through the real route; only the masked hint is shown.
      await slackInput.fill(SLACK_URL);
      await section.getByRole("button", { name: "Connect Slack for daily alerts" }).click();
      await expect(section.getByText("Slack connected")).toBeVisible();
      await expect(section.getByText("https://hooks.slack.com/…")).toBeVisible();
      await expect(section.getByLabel("Slack webhook URL for daily alerts")).toHaveCount(0);
      const domAfterSlack = await page.evaluate(() => `${document.body.innerText}|${Array.from(document.querySelectorAll("input")).map(input => (input as HTMLInputElement).value).join("|")}`);
      expect(domAfterSlack).not.toContain(SLACK_URL);
      expect(domAfterSlack).not.toContain("T000/B000");
      await captureState(page, "connected", viewport, results);

      // Replace with Microsoft Teams through the real route; only the masked hint is shown.
      await section.getByRole("button", { name: "Replace channel" }).click();
      await section.getByRole("radio", { name: /Microsoft Teams/ }).check();
      const teamsInput = section.getByLabel("Microsoft Teams webhook URL");
      await teamsInput.fill(TEAMS_URL);
      await section.getByRole("button", { name: "Connect Microsoft Teams" }).click();
      await expect(section.getByText("Microsoft Teams connected")).toBeVisible();
      await expect(section.getByText("https://contoso.webhook.office.com/…")).toBeVisible();
      await expect(section.getByLabel("Microsoft Teams webhook URL")).toHaveCount(0);
      const domAfterTeams = await page.evaluate(() => `${document.body.innerText}|${Array.from(document.querySelectorAll("input")).map(input => (input as HTMLInputElement).value).join("|")}`);
      expect(domAfterTeams).not.toContain(TEAMS_URL);
      await captureState(page, "teams", viewport, results);

      // Disconnect is one action and leaves no destination.
      await section.getByRole("button", { name: "Disconnect alert channel" }).click();
      await expect(section.getByRole("group", { name: "Channel" })).toBeVisible();
      await expect.poll(async () => (await apiInPage(page, "GET", ALERT_CHANNELS_PATH)).body, { timeout: 10_000 }).toEqual({ destination: null });
      info.annotations.push({ type: "ALERTS-channels-release proof", description: `Composed real-server/MySQL Slack and Teams connect, masked hints, validation error, disconnect and WhatsApp-off at ${viewport.width}: ${results.length} states with 0 overflow and 0 axe WCAG 2.2 AA findings.` });
    } finally {
      if (personId !== null) {
        await fx.delete(alertChannelDeliveries).where(eq(alertChannelDeliveries.canonicalPersonId, personId));
        await fx.delete(alertChannelDestinations).where(eq(alertChannelDestinations.canonicalPersonId, personId));
      }
      if (createdPeople.length) {
        await fx.update(users).set({ canonicalPersonId: null }).where(eq(users.id, seeker.id));
        await fx.delete(canonicalPeople).where(inArray(canonicalPeople.id, createdPeople));
      }
      mergeResults(results);
    }
  });
}

test("ALERTS-channels-release: real store and delivery with a fake transport send one message per person per UTC day and never call a real provider", async () => {
  test.setTimeout(120_000);
  const fx = await db.getDb();
  if (!fx) throw new Error("Local e2e MySQL is unavailable");
  const suffix = randomUUID().replaceAll("-", "").slice(0, 12);
  const createdPeople: number[] = [];
  const createdUsers: number[] = [];
  try {
    const makePerson = async (label: string) => {
      const [person] = await fx.insert(canonicalPeople).values({ normalizedVerifiedEmail: `alerts.${label}.${suffix}@example.invalid`, suspended: false, sessionsValidAfter: EARLY_SESSION_EPOCH }).$returningId();
      if (!person) throw new Error("person insert failed");
      const [user] = await fx.insert(users).values({ openId: `alerts-${label}-${suffix}`, canonicalPersonId: person.id, email: `alerts.${label}.${suffix}@example.invalid`, name: `Fictional ${label}`, loginMethod: "test_seed", suspended: false, sessionsValidAfter: EARLY_SESSION_EPOCH }).$returningId();
      if (!user) throw new Error("user insert failed");
      createdPeople.push(person.id);
      createdUsers.push(user.id);
      return { personId: person.id, userId: user.id };
    };
    const store = createAlertChannelsStore(fx, { now: () => NOW_MS, secret: () => SECRET });
    const facts = {
      companyItems: [{ companyName: "Fictional Kestrel Labs", companyUrl: "https://skipwait.me/companies/kestrel-labs" }],
      jobItems: [{ title: "Senior Backend Engineer", companyName: "Fictional Kestrel Labs", locationLine: "Bengaluru · Hybrid", url: "https://skipwait.me/jobs?job=42" }],
    };
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    let status = 200;
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return new Response(null, { status });
    }) as unknown as typeof fetch;
    const activities: Array<Record<string, unknown>> = [];
    const deliver = createAlertChannelDelivery({
      fetchImpl, now: () => NOW_MS, secret: () => SECRET, enabled: () => true, whatsappEnabled: () => false,
      recordActivity: entry => { activities.push(entry as unknown as Record<string, unknown>); },
    });

    // Slack: one message per person per UTC day; same-day rerun sends nothing.
    const slack = await makePerson("slack");
    await store.connectWebhook(slack.userId, "slack", { webhookUrl: SLACK_URL });
    expect(await deliver({ db: fx, canonicalPersonId: slack.personId, utcDay: UTC_DAY, ...facts, nowMs: NOW_MS })).toBe("sent");
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(SLACK_URL);
    expect(calls[0]?.init?.redirect).toBe("error");
    const slackPayload = JSON.parse(String(calls[0]?.init?.body)) as { text: string; blocks: unknown[] };
    expect(slackPayload.text).toContain("Fictional Kestrel Labs");
    expect(slackPayload.text).toContain("Senior Backend Engineer");
    expect(slackPayload.text).toContain("https://skipwait.me/alerts");
    expect(JSON.stringify(slackPayload)).not.toContain(`alerts.slack.${suffix}@example.invalid`);
    expect(JSON.stringify(slackPayload)).not.toContain(SLACK_URL);
    expect(JSON.stringify(slackPayload)).not.toContain("unsubscribe");
    expect(await deliver({ db: fx, canonicalPersonId: slack.personId, utcDay: UTC_DAY, ...facts, nowMs: NOW_MS })).toBe("skipped");
    expect(calls).toHaveLength(1);
    const slackRows = await fx.select().from(alertChannelDeliveries).where(eq(alertChannelDeliveries.canonicalPersonId, slack.personId));
    expect(slackRows).toHaveLength(1);
    expect(slackRows[0]).toMatchObject({ channel: "slack", utcDay: UTC_DAY, status: "sent" });
    expect(JSON.stringify(activities)).not.toContain(SLACK_URL);

    // Teams: Adaptive Card payload; zero items sends nothing.
    const teams = await makePerson("teams");
    await store.connectWebhook(teams.userId, "teams", { webhookUrl: TEAMS_URL });
    expect(await deliver({ db: fx, canonicalPersonId: teams.personId, utcDay: UTC_DAY, companyItems: [], jobItems: [], nowMs: NOW_MS })).toBe("skipped");
    expect(calls).toHaveLength(1);
    expect(await deliver({ db: fx, canonicalPersonId: teams.personId, utcDay: UTC_DAY, ...facts, nowMs: NOW_MS })).toBe("sent");
    expect(calls).toHaveLength(2);
    expect(calls[1]?.url).toBe(TEAMS_URL);
    const teamsPayload = JSON.parse(String(calls[1]?.init?.body)) as { type: string; attachments: Array<{ contentType: string; content: { type: string } }> };
    expect(teamsPayload.type).toBe("message");
    expect(teamsPayload.attachments[0]?.contentType).toBe("application/vnd.microsoft.card.adaptive");
    expect(teamsPayload.attachments[0]?.content.type).toBe("AdaptiveCard");

    // A failed channel is recorded and never retried the same UTC day.
    const failing = await makePerson("failing");
    const failingSlackUrl = "https://hooks.slack.com/services/T000/B001/YYYYYYYYYYYYYYYY";
    await store.connectWebhook(failing.userId, "slack", { webhookUrl: failingSlackUrl });
    status = 500;
    expect(await deliver({ db: fx, canonicalPersonId: failing.personId, utcDay: UTC_DAY, ...facts, nowMs: NOW_MS })).toBe("failed");
    expect(calls).toHaveLength(3);
    expect(await deliver({ db: fx, canonicalPersonId: failing.personId, utcDay: UTC_DAY, ...facts, nowMs: NOW_MS })).toBe("skipped");
    expect(calls).toHaveLength(3);
    const failedRows = await fx.select().from(alertChannelDeliveries).where(eq(alertChannelDeliveries.canonicalPersonId, failing.personId));
    expect(failedRows[0]).toMatchObject({ status: "failed" });
    status = 200;

    // WhatsApp stays off even if a destination row exists: the delivery is skipped before any HTTP call.
    const whatsapp = await makePerson("whatsapp");
    const { encryptAlertChannelDestination, alertChannelDestinationLookup } = await import("../server/alertChannelsStore");
    const phone = "+14155550123";
    await fx.insert(alertChannelDestinations).values({
      canonicalPersonId: whatsapp.personId, userId: whatsapp.userId, channel: "whatsapp",
      destinationCiphertext: encryptAlertChannelDestination(phone, SECRET),
      destinationLookup: alertChannelDestinationLookup("whatsapp", phone, SECRET),
      destinationHint: "…23", isActive: true, verifiedAt: new Date(NOW_MS), createdAt: new Date(NOW_MS), updatedAt: new Date(NOW_MS),
    });
    expect(await deliver({ db: fx, canonicalPersonId: whatsapp.personId, utcDay: UTC_DAY, ...facts, nowMs: NOW_MS })).toBe("skipped");
    expect(calls).toHaveLength(3);
  } finally {
    if (createdPeople.length) {
      await fx.delete(alertChannelDeliveries).where(inArray(alertChannelDeliveries.canonicalPersonId, createdPeople));
      await fx.delete(alertChannelDestinations).where(inArray(alertChannelDestinations.canonicalPersonId, createdPeople));
    }
    if (createdUsers.length) await fx.delete(users).where(inArray(users.id, createdUsers));
    if (createdPeople.length) await fx.delete(canonicalPeople).where(inArray(canonicalPeople.id, createdPeople));
  }
});
