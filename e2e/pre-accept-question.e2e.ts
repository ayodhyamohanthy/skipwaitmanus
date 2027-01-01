// CLARIFY-release (D-475, D-497, D-514): the composed pre-accept anonymous 1-question journey on the
// real Express server, the real client bundle and real MySQL at 1280, 390 and 320. A verified referrer
// claims a pending request, asks one anonymous factual question, the seeker sees only the question and
// replies once, and the referrer reads the reply before deciding. Every read and mutation is checked
// for anonymity (no account ids, names, emails, claim event id or document links), no credit, claim
// deadline or request state moves, and replays or second attempts are refused. Fictional accounts and
// rows are created per run and removed in a finally block.
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import { and, desc, eq, inArray } from "drizzle-orm";
import type { Page } from "playwright/test";
import {
  canonicalPeople, jobs, notifications, operationalActivityLogs, preAcceptQuestionOutbox, preAcceptQuestions,
  referralRequests, referralTransitionEvents, tokenTransactions, users,
} from "../drizzle/schema";
import * as db from "../server/db";
import { CLAIM_LAPSE_MS } from "../shared/referral";
import { PRE_ACCEPT_QUESTION_PRIVACY_LINE } from "../shared/preAcceptQuestion";
import {
  attachResume, devSignIn, dismissBothRolesPromptIfShown, expect, expectCreated, REFERRER_COMPANY,
  SEEDED_REFERRER_EMAIL, sendAsk, test, writeAsk,
} from "./fixtures";
import { settleConsent } from "./consent";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const CAPTURE_DIR = process.env.CLARIFY_CAPTURE_DIR ? join(ROOT, process.env.CLARIFY_CAPTURE_DIR) : null;
const target = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
if (!["127.0.0.1", "localhost"].includes(target.hostname)) throw new Error("CLARIFY QA requires a local e2e database");
process.env.DATABASE_URL = target.href;

const WIDTHS = [
  { label: "1280", width: 1280, height: 900 },
  { label: "390", width: 390, height: 844 },
  { label: "320", width: 320, height: 700 },
] as const;
const QUESTION = "Are you open to relocating to Bengaluru for this role?";
const REPLY = "Yes. I can relocate after my 30-day notice period.";
const IDENTITY_KEYS = ["canonicalPersonId", "jobSeekerId", "referrerId", "fileKey", "/api/documents/"];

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
  // Bring the clarification panel into the middle of the viewport so the fixed phone navigation
  // bar never covers the control under test (axe target-size flags an obscured target).
  const panel = page.locator('[data-testid="pre-accept-question"]');
  if (await panel.count()) {
    await panel.first().evaluate(element => element.scrollIntoView({ block: "center" }));
    await page.waitForTimeout(100);
  }
  // Capture the viewport around the panel before axe runs, with no focused control overlaying it.
  await page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : undefined));
  await page.evaluate(() => document.fonts.ready);
  if (CAPTURE_DIR) {
    mkdirSync(CAPTURE_DIR, { recursive: true });
    await page.screenshot({ path: join(CAPTURE_DIR, `${state}-${viewport.label}.png`), fullPage: false, animations: "disabled" });
  }
  const overflow = await overflowOf(page);
  const a11y = await a11yViolations(page);
  results.push({ state, width: viewport.width, overflow, a11y });
  expect(overflow, `${state} horizontal overflow at ${viewport.width}`).toBeLessThanOrEqual(0);
  expect(a11y, `${state} axe WCAG 2.2 AA at ${viewport.width}`).toEqual([]);
}

/** No identity, account id, claim event id or document link may cross the clarification boundary. */
function expectAnonymous(payload: unknown, forbidden: Array<string | number>, allowClaimEvent = false): void {
  const text = JSON.stringify(payload);
  // Emails and id/key names never cross; numeric ids are matched as whole values (a timestamp may contain "17").
  const numbers = new Set(forbidden.filter((token): token is number => typeof token === "number"));
  for (const token of forbidden) if (typeof token === "string") expect(text, `payload leaked ${token}`).not.toContain(token);
  for (const key of IDENTITY_KEYS) expect(text, `payload leaked ${key}`).not.toContain(key);
  if (!allowClaimEvent) expect(text).not.toContain("claimEventId");
  // An allowed claim event id is the request's own event, not a person: in a fresh database its value can
  // equal a person id by chance, so only that field is exempt. Every other number is still matched.
  const walk = (value: unknown, key?: string): void => {
    if (typeof value === "number") {
      if (!(allowClaimEvent && key === "claimEventId")) expect(numbers.has(value), `payload leaked id ${value}`).toBe(false);
    } else if (Array.isArray(value)) value.forEach(item => walk(item, key));
    else if (value && typeof value === "object") Object.entries(value as Record<string, unknown>).forEach(([name, item]) => walk(item, name));
  };
  walk(payload);
}

function mergeResults(results: CaptureResult[]): void {
  if (!CAPTURE_DIR) return;
  mkdirSync(CAPTURE_DIR, { recursive: true });
  const file = join(CAPTURE_DIR, "results.json");
  let existing: CaptureResult[] = [];
  try { existing = JSON.parse(readFileSync(file, "utf8")) as CaptureResult[]; } catch { existing = []; }
  const width = results[0]?.width;
  const merged = [...existing.filter(row => row.width !== width), ...results]
    .sort((a, b) => a.width - b.width || a.state.localeCompare(b.state));
  writeFileSync(file, `${JSON.stringify(merged, null, 2)}\n`);
}

async function postInPage(page: Page, path: string, body?: unknown) {
  return await page.evaluate(async ({ path: target, body: payload }) => {
    const init: RequestInit = payload === undefined
      ? { credentials: "include" }
      : { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) };
    const response = await fetch(target, init);
    return { status: response.status, body: await response.json() as Record<string, unknown> };
  }, { path, body });
}

for (const viewport of WIDTHS) {
  test(`CLARIFY-release: anonymous question, one reply and anonymity on the real server/MySQL at ${viewport.label}`, async ({ context, page, referrerPage, newContext }, info) => {
    test.setTimeout(120_000);
    const fx = await db.getDb();
    if (!fx) throw new Error("Local e2e MySQL is unavailable");
    const results: CaptureResult[] = [];
    const suffix = randomUUID().replaceAll("-", "").slice(0, 12);
    const actor = await devSignIn(context, `Clarify Seeker ${suffix}`);
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await referrerPage.setViewportSize({ width: viewport.width, height: viewport.height });
    const [seeker] = await fx.select({ id: users.id, canonicalPersonId: users.canonicalPersonId }).from(users).where(eq(users.email, actor.email));
    const [referrer] = await fx.select({ id: users.id, canonicalPersonId: users.canonicalPersonId }).from(users).where(eq(users.email, SEEDED_REFERRER_EMAIL));
    if (!seeker || !referrer) throw new Error("Missing journey identities");
    let requestId = 0;
    let jobId: number | undefined;
    const createdPeople: number[] = [];
    const EARLY_SESSION_EPOCH = new Date("2000-01-01T00:00:00.000Z");
    let seededReferrerPersonId: number | null = null;
    let referrerPersonId = referrer.canonicalPersonId;
    let seekerPersonId = seeker.canonicalPersonId;
    try {
      // The store proves both canonical participants; the dev-auth and seeded test accounts
      // start without a canonical person, so link one for each and unlink it in cleanup.
      if (seekerPersonId === null) {
        const inserted = await fx.insert(canonicalPeople).values({ suspended: false, sessionsValidAfter: EARLY_SESSION_EPOCH }).$returningId();
        const personId = Number(inserted[0]?.id);
        if (!Number.isSafeInteger(personId) || personId <= 0) throw new Error("Seeker canonical person insert failed");
        seekerPersonId = personId;
        createdPeople.push(personId);
        await fx.update(users).set({ canonicalPersonId: personId }).where(eq(users.id, seeker.id));
      }
      if (referrerPersonId === null) {
        const inserted = await fx.insert(canonicalPeople).values({ suspended: false, sessionsValidAfter: EARLY_SESSION_EPOCH }).$returningId();
        const personId = Number(inserted[0]?.id);
        if (!Number.isSafeInteger(personId) || personId <= 0) throw new Error("Referrer canonical person insert failed");
        referrerPersonId = personId;
        seededReferrerPersonId = personId;
        createdPeople.push(personId);
        await fx.update(users).set({ canonicalPersonId: personId }).where(eq(users.id, referrer.id));
      }
      const seekerPerson = seekerPersonId;
      const referrerPerson = referrerPersonId;
      // 1. The seeker sends one real request to the seeded referrer's company.
      await page.goto("/ask");
      await settleConsent(page);
      await writeAsk(page);
      await attachResume(page);
      const sent = await sendAsk(page);
      expectCreated(sent.status);
      await expect(page.getByText(`Referral request sent to ${REFERRER_COMPANY}.`)).toBeVisible();
      await dismissBothRolesPromptIfShown(page);
      const [created] = await fx.select({ id: referralRequests.id, jobId: referralRequests.jobId }).from(referralRequests)
        .where(eq(referralRequests.jobSeekerId, seeker.id)).orderBy(desc(referralRequests.id)).limit(1);
      if (!created) throw new Error("The seeker's request was not stored");
      requestId = created.id;
      jobId = created.jobId;
      const spendsAfterSend = (await fx.select({ id: tokenTransactions.id }).from(tokenTransactions)
        .where(and(eq(tokenTransactions.userId, seeker.id), eq(tokenTransactions.kind, "credit_spend")))).length;

      // 2. The seeded verified referrer claims the request: the panel needs the current claim.
      const preview = await referrerPage.request.get(`/api/company-referrals/${requestId}/preview`);
      expect(preview.ok(), await preview.text()).toBe(true);
      const claim = await referrerPage.request.post(`/api/company-referrals/${requestId}/claim`);
      expect(claim.ok(), await claim.text()).toBe(true);
      const [claimed] = await fx.select({ status: referralRequests.status, referrerId: referralRequests.referrerId, revision: referralRequests.revision })
        .from(referralRequests).where(eq(referralRequests.id, requestId));
      expect(claimed).toMatchObject({ status: "pending", referrerId: referrer.id });
      const eventsBefore = await fx.select({ id: referralTransitionEvents.id, action: referralTransitionEvents.action })
        .from(referralTransitionEvents).where(eq(referralTransitionEvents.referralRequestId, requestId));
      const [claimEvent] = await fx.select({ id: referralTransitionEvents.id, createdAt: referralTransitionEvents.createdAt })
        .from(referralTransitionEvents)
        .where(and(eq(referralTransitionEvents.referralRequestId, requestId), eq(referralTransitionEvents.action, "claim")))
        .orderBy(desc(referralTransitionEvents.id)).limit(1);
      if (!claimEvent) throw new Error("Claim event missing");
      const claimEventId = Number(claimEvent.id);
      const claimDeadlineMs = new Date(claimEvent.createdAt).getTime() + CLAIM_LAPSE_MS;
      const readPath = `/api/company-referrals/${requestId}/pre-accept-question`;
      const replyPath = `${readPath}/reply`;

      // 3. The referrer opens the queue review and asks one anonymous question.
      const referrerReadWait = referrerPage.waitForResponse(response => response.request().method() === "GET"
        && new URL(response.url()).pathname === readPath);
      await referrerPage.goto(`/queue?request=${requestId}`);
      await settleConsent(referrerPage);
      const referrerRead = await (await referrerReadWait).json();
      expect(referrerRead).toEqual({ state: "can_ask", claimEventId, replyDeadlineAt: new Date(claimDeadlineMs).toISOString() });
      expectAnonymous(referrerRead, [actor.email, referrerPerson], true);
      const referrerPanel = referrerPage.getByTestId("pre-accept-question");
      await expect(referrerPanel.getByRole("heading", { name: "One anonymous question", exact: true })).toBeVisible();
      await captureState(referrerPage, "referrer-can-ask", viewport, results);
      await referrerPanel.getByRole("button", { name: "Ask one anonymous question", exact: true }).click();
      await referrerPanel.getByLabel("Your question", { exact: true }).fill(QUESTION);
      await expect(referrerPanel.getByText(PRE_ACCEPT_QUESTION_PRIVACY_LINE, { exact: true })).toBeVisible();
      await captureState(referrerPage, "referrer-compose", viewport, results);
      const askPosted = referrerPage.waitForRequest(request => request.method() === "POST" && new URL(request.url()).pathname === readPath);
      const askAnswered = referrerPage.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname === readPath);
      await referrerPanel.getByRole("button", { name: "Send question", exact: true }).click();
      const askBody = (await askPosted).postDataJSON() as { claimEventId: number; idempotencyKey: string; question: string };
      expect(askBody).toEqual({ claimEventId, idempotencyKey: askBody.idempotencyKey, question: QUESTION });
      const askResponse = await askAnswered;
      expect(askResponse.status(), await askResponse.text()).toBe(200);
      const askJson = await askResponse.json() as Record<string, unknown>;
      expect(askJson).toMatchObject({ replayed: false, clarification: { state: "awaiting_reply", question: QUESTION, replyDeadlineAt: new Date(claimDeadlineMs).toISOString() } });
      expectAnonymous(askJson, [actor.email, referrerPerson]);
      await expect(referrerPanel.getByRole("heading", { name: "Your anonymous question", exact: true })).toBeVisible();
      await expect(referrerPanel.getByText(QUESTION, { exact: true })).toBeVisible();
      await expect(referrerPanel.getByText("Waiting for the seeker’s reply.", { exact: true })).toBeVisible();
      await captureState(referrerPage, "referrer-asked", viewport, results);

      // 4. The seeker sees only the anonymous question and replies once.
      const seekerReadWait = page.waitForResponse(response => response.request().method() === "GET"
        && new URL(response.url()).pathname === readPath);
      await page.goto(`/conversation/${requestId}`);
      const seekerRead = await (await seekerReadWait).json();
      expect(seekerRead).toMatchObject({ state: "awaiting_reply", question: QUESTION, replyDeadlineAt: new Date(claimDeadlineMs).toISOString() });
      expectAnonymous(seekerRead, [actor.email, referrerPerson]);
      const seekerPanel = page.getByTestId("pre-accept-question");
      await expect(seekerPanel.getByText("The employee reviewing your request asked one factual question before deciding.", { exact: true })).toBeVisible();
      await expect(seekerPanel.getByText(QUESTION, { exact: true })).toBeVisible();
      await captureState(page, "seeker-question", viewport, results);
      const replyBox = seekerPanel.getByLabel("Your reply", { exact: true });
      await replyBox.fill("Reach me at candidate@example.com and I can relocate.");
      await expect(seekerPanel.getByTestId("pre-accept-contact-warning")).toContainText("an email address");
      await replyBox.fill(REPLY);
      await expect(seekerPanel.getByTestId("pre-accept-contact-warning")).toHaveCount(0);
      const replyPosted = page.waitForRequest(request => request.method() === "POST" && new URL(request.url()).pathname === replyPath);
      const replyAnswered = page.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname === replyPath);
      await seekerPanel.getByRole("button", { name: "Send reply", exact: true }).click();
      const replyBody = (await replyPosted).postDataJSON() as { questionId: string; idempotencyKey: string; reply: string };
      const replyResponse = await replyAnswered;
      expect(replyResponse.status(), await replyResponse.text()).toBe(200);
      const replyJson = await replyResponse.json() as Record<string, unknown>;
      expect(replyJson).toMatchObject({ replayed: false, clarification: { state: "answered", question: QUESTION, reply: REPLY, repliedAt: expect.any(String) } });
      expectAnonymous(replyJson, [actor.email, referrerPerson]);
      await expect(seekerPanel.getByText("Your reply", { exact: true })).toBeVisible();
      await expect(seekerPanel.getByText(REPLY, { exact: true })).toBeVisible();
      await captureState(page, "seeker-answered", viewport, results);

      // 5. The referrer reads the reply on the same review; the composer is gone.
      const answeredReadWait = referrerPage.waitForResponse(response => response.request().method() === "GET"
        && new URL(response.url()).pathname === readPath);
      await referrerPage.reload();
      const answeredRead = await (await answeredReadWait).json();
      expect(answeredRead).toMatchObject({ state: "answered", question: QUESTION, reply: REPLY });
      expectAnonymous(answeredRead, [actor.email, referrerPerson]);
      await expect(referrerPanel.getByText("Seeker’s reply", { exact: true })).toBeVisible();
      await expect(referrerPanel.getByText(REPLY, { exact: true })).toBeVisible();
      await expect(referrerPanel.getByRole("button", { name: "Ask one anonymous question", exact: true })).toHaveCount(0);
      await captureState(referrerPage, "referrer-answered", viewport, results);
      expect(await referrerPage.content()).not.toContain(actor.email);

      // 6. MySQL: one row, one outbox/notice per operation, no credit, claim or lifecycle movement.
      const [question] = await fx.select().from(preAcceptQuestions).where(eq(preAcceptQuestions.referralRequestId, requestId));
      expect(question).toMatchObject({
        claimEventId, questionText: QUESTION, replyText: REPLY,
        referrerCanonicalPersonId: referrerPerson, seekerCanonicalPersonId: seekerPerson,
        questionIdempotencyKey: askBody.idempotencyKey, replyIdempotencyKey: replyBody.idempotencyKey,
      });
      expect(new Date(question.replyDeadlineAt).getTime()).toBe(claimDeadlineMs);
      const outbox = await fx.select({ operation: preAcceptQuestionOutbox.operation, recipient: preAcceptQuestionOutbox.recipientCanonicalPersonId })
        .from(preAcceptQuestionOutbox).where(eq(preAcceptQuestionOutbox.questionId, question.questionId));
      expect(outbox.map(row => [row.operation, row.recipient]).sort()).toEqual([["ask", seekerPerson], ["reply", referrerPerson]].sort());
      const questionKinds = ["pre_accept_question", "pre_accept_question_reply"];
      const noticesForRequest = () => fx.select({ userId: notifications.userId, kind: notifications.kind }).from(notifications)
        .where(and(eq(notifications.refId, requestId), inArray(notifications.userId, [seeker.id, referrer.id]), inArray(notifications.kind, questionKinds)));
      expect(await noticesForRequest()).toHaveLength(2);
      expect(await noticesForRequest()).toEqual(expect.arrayContaining([
        { userId: seeker.id, kind: "pre_accept_question" },
        { userId: referrer.id, kind: "pre_accept_question_reply" },
      ]));
      const [after] = await fx.select({ status: referralRequests.status, referrerId: referralRequests.referrerId, revision: referralRequests.revision })
        .from(referralRequests).where(eq(referralRequests.id, requestId));
      expect(after).toEqual(claimed);
      const eventsAfter = await fx.select({ id: referralTransitionEvents.id }).from(referralTransitionEvents)
        .where(eq(referralTransitionEvents.referralRequestId, requestId));
      expect(eventsAfter.map(row => row.id)).toEqual(eventsBefore.map(row => row.id));
      const spendsAfterReply = (await fx.select({ id: tokenTransactions.id }).from(tokenTransactions)
        .where(and(eq(tokenTransactions.userId, seeker.id), eq(tokenTransactions.kind, "credit_spend")))).length;
      expect(spendsAfterReply).toBe(spendsAfterSend);

      // 7. Replays, second attempts and outsiders on the real routes.
      const replayAsk = await postInPage(referrerPage, readPath, askBody);
      expect(replayAsk.status).toBe(200);
      expect(replayAsk.body).toMatchObject({ replayed: true, clarification: { question: QUESTION, reply: REPLY } });
      const secondAsk = await postInPage(referrerPage, readPath, { claimEventId, idempotencyKey: randomUUID(), question: "A second question?" });
      expect(secondAsk).toEqual({ status: 409, body: { error: "question_already_sent", message: expect.any(String) } });
      const replayReply = await postInPage(page, replyPath, replyBody);
      expect(replayReply.status).toBe(200);
      expect(replayReply.body).toMatchObject({ replayed: true, clarification: { state: "answered", reply: REPLY } });
      const secondReply = await postInPage(page, replyPath, { questionId: question.questionId, idempotencyKey: randomUUID(), reply: "A second reply." });
      expect(secondReply).toEqual({ status: 409, body: { error: "reply_already_sent", message: expect.any(String) } });
      const outsiderContext = await newContext();
      await devSignIn(outsiderContext, `Clarify Outsider ${suffix}`);
      const outsiderPage = await outsiderContext.newPage();
      await outsiderPage.goto("/");
      expect(await postInPage(outsiderPage, readPath)).toEqual({ status: 200, body: { state: "unavailable" } });
      const outsiderReply = await postInPage(outsiderPage, replyPath, { questionId: question.questionId, idempotencyKey: randomUUID(), reply: "Outsider reply." });
      expect(outsiderReply.status).toBe(404);
      expect(outsiderReply.body).toMatchObject({ error: "not_found" });
      await outsiderContext.close();
      expect((await fx.select({ id: preAcceptQuestionOutbox.id }).from(preAcceptQuestionOutbox).where(eq(preAcceptQuestionOutbox.questionId, question.questionId)))).toHaveLength(2);
      expect((await fx.select({ id: notifications.id }).from(notifications).where(and(eq(notifications.refId, requestId), inArray(notifications.kind, questionKinds))))).toHaveLength(2);
      info.annotations.push({ type: "CLARIFY-release proof", description: `Composed real-server/MySQL anonymous question and one reply at ${viewport.width}: ask, warning, reply, replays/refusals, anonymity and unchanged credit/claim; ${results.length} states captured with 0 overflow and 0 axe WCAG 2.2 AA findings.` });
    } finally {
      if (requestId) {
        await fx.delete(preAcceptQuestions).where(eq(preAcceptQuestions.referralRequestId, requestId));
        if (seeker && referrer) {
          await fx.delete(notifications).where(and(eq(notifications.refId, requestId), inArray(notifications.userId, [seeker.id, referrer.id])));
        }
      }
      if (seeker) {
        await fx.delete(operationalActivityLogs).where(eq(operationalActivityLogs.actorUserId, seeker.id));
        await fx.delete(users).where(eq(users.id, seeker.id));
      }
      if (jobId !== undefined) await fx.delete(jobs).where(eq(jobs.id, jobId));
      if (referrer && seededReferrerPersonId !== null) {
        await fx.update(users).set({ canonicalPersonId: null }).where(eq(users.id, referrer.id));
      }
      if (createdPeople.length) await fx.delete(canonicalPeople).where(inArray(canonicalPeople.id, createdPeople));
      mergeResults(results);
    }
  });
}
