// FEEDBACK-release (D-472, D-497): the Give Feedback release proof on the real server,
// real client bundle and real MySQL. A seeker submits Bug Report (with Steps to Reproduce
// and a screenshot upload receipt), Feature Request and General Feedback; the same
// signed-in seeker unticks "Send feedback as <email>" and proves an anonymous row; an
// administrator reads those rows on /admin/feedback and triages one with a status + note.
// 1280/390/320 captures of the three modal states and /admin/feedback are written when
// FEEDBACK_CAPTURE_DIR names a folder.
//
// Local/CI has no R2 credentials, so the browser's screenshot upload request is answered
// in this test by inserting the same stored upload receipt the settlement store writes
// after a provider completion; the real submission transaction then consumes it. The R2
// multipart protocol, settlement and erasure stay covered by server/feedbackScreenshotR2.test.ts,
// server/feedbackScreenshotStore.test.ts and server/feedbackRoutes.test.ts.
import { createHmac, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import mysql, { type Pool, type RowDataPacket } from "mysql2/promise";
import type { BrowserContext, Page } from "playwright/test";
import { devSignIn, expect, test } from "./fixtures";
import { settleConsent } from "./consent";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const CAPTURE_DIR = process.env.FEEDBACK_CAPTURE_DIR ? join(ROOT, process.env.FEEDBACK_CAPTURE_DIR) : null;
const WIDTHS = [1280, 390, 320] as const;
const HEIGHTS: Record<(typeof WIDTHS)[number], number> = { 1280: 900, 390: 844, 320: 568 };
const MODAL_STATES = [
  { label: "Bug Report", slug: "bug-report", placeholder: "Describe the bug you encountered..." },
  { label: "Feature Request", slug: "feature-request", placeholder: "Describe the feature you would like to see..." },
  { label: "General Feedback", slug: "general-feedback", placeholder: "Enter your feedback here..." },
] as const;
const BUG_DESCRIPTION = "E2E proof: the Give Feedback button is not reachable from the More menu on a narrow screen.";
const BUG_STEPS = "1. Open Settings at 390 px.\n2. Tap the More menu.\n3. Choose Give Feedback and check it opens.";
const FEATURE_DESCRIPTION = "E2E proof: let people reopen a sent feedback note from the confirmation screen.";
const GENERAL_DESCRIPTION = "E2E proof: the feedback dialog wording is clear and the submit button works.";
const ADMIN_NOTE = "E2E proof: reproduced and queued for the next fix pass.";
const E2E_JWT_SECRET = process.env.E2E_JWT_SECRET || "e2e-only-session-secret-not-used-anywhere-else";
const FEEDBACK_ACTOR_DOMAIN = "skipwait.feedback.actor.v1";
// The shared screenshot validator checks only the PNG signature/length; this fixture is a
// deterministic 16-byte image header, not a decoded picture.
const PNG_FIXTURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 0]);

/** Drizzle reads DATETIME as UTC wall-clock; write the receipt timestamps the same way on any host timezone. */
function sqlUtc(value: Date): string {
  return value.toISOString().replace("T", " ").replace(/Z$/, "");
}

function localPool(): Pool {
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (!["127.0.0.1", "localhost"].includes(url.hostname) || url.pathname !== "/skipwait") {
    throw new Error("The feedback release proof writes only to the local e2e database");
  }
  return mysql.createPool({
    host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password), database: "skipwait", connectionLimit: 4,
  });
}

type FeedbackRow = RowDataPacket & {
  id: number; publicRef: string; feedbackType: string; description: string; stepsToReproduce: string | null;
  contactEmail: string | null; contactEmailVerified: number; userId: number | null; canonicalPersonId: number | null;
  screenshotKey: string | null; screenshotMime: string | null; screenshotBytes: number | null;
  status: string; adminNote: string | null; reviewedAt: Date | null;
};

async function feedbackRow(pool: Pool, publicRef: string): Promise<FeedbackRow> {
  const [rows] = await pool.execute<FeedbackRow[]>(
    `SELECT id, publicRef, feedbackType, description, stepsToReproduce, contactEmail, contactEmailVerified,
      userId, canonicalPersonId, screenshotKey, screenshotMime, screenshotBytes, status, adminNote, reviewedAt
     FROM userFeedback WHERE publicRef = ?`, [publicRef],
  );
  const row = rows[0];
  if (!row) throw new Error(`feedback row ${publicRef} was not stored`);
  return row;
}

async function capture(target: Page, name: string, fullPage = false): Promise<void> {
  if (!CAPTURE_DIR) return;
  mkdirSync(CAPTURE_DIR, { recursive: true });
  await target.screenshot({ path: join(CAPTURE_DIR, `${name}.png`), fullPage, animations: "disabled" });
}

async function openFeedback(page: Page) {
  const more = page.getByRole("button", { name: "More", exact: true }).filter({ visible: true }).first();
  await expect(more).toBeVisible();
  // CONSENT-shell-mount: the cookie notice is mounted once above every route in App.tsx, so a first visit to
  // /settings opens it. On a phone its sheet sits over the bottom bar's More until the visitor chooses, so answer
  // it first as a visitor does (the notice and its choices are CookieConsent's own tests).
  const notice = page.getByRole("dialog", { name: /^Cookie (?:choices|notice)$/, exact: true });
  if (await notice.count()) {
    const essential = notice.getByRole("button", { name: "Essential only", exact: true });
    if (await essential.count()) await essential.click();
    else await notice.getByRole("button", { name: "Got it", exact: true }).click();
    await expect(notice).toHaveCount(0);
  }
  await more.click();
  await page.getByRole("menuitem", { name: "Give Feedback" }).click();
  const dialog = page.getByRole("dialog", { name: "Give Feedback" });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function noHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, "no horizontal page scroll").toBeLessThanOrEqual(0);
}

async function submittedRef(dialog: ReturnType<Page["getByRole"]>): Promise<string> {
  await expect(dialog.getByText(/Thanks — your feedback is recorded as/)).toBeVisible();
  const text = await dialog.innerText();
  const match = /FB-[1-9]\d*/.exec(text);
  if (!match) throw new Error("the success state did not show a public reference");
  const ref = match[0];
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(dialog).toHaveCount(0);
  return ref;
}

/** Reads the acknowledged feedback nonce cookie from the browser context. */
async function feedbackNonce(context: BrowserContext): Promise<string> {
  const cookie = (await context.cookies()).find(item => item.name === "skipwait_feedback_session");
  if (!cookie) throw new Error("the feedback session acknowledgement set no cookie");
  const nonce = cookie.value.split(".")[1];
  if (!nonce) throw new Error("the feedback session cookie has no nonce");
  return nonce;
}

/** The same request-specific pseudonym server/feedbackSession.ts derives. */
function actorDigestFor(nonce: string, requestId: string): string {
  const key = createHmac("sha256", E2E_JWT_SECRET).update(FEEDBACK_ACTOR_DOMAIN).digest();
  return createHmac("sha256", key).update(`${nonce}:${requestId}`).digest("hex");
}

test.describe("FEEDBACK-release on the real server and MySQL", () => {
  test("submits all three feedback types, proves anonymous opt-out, triages on /admin/feedback and captures 1280/390/320", async ({ newContext, baseURL }) => {
    test.setTimeout(240_000);
    const pool = localPool();
    const uploadIds: string[] = [];
    const publicRefs: string[] = [];
    try {
      const signIn = await newContext();
      const { email } = await devSignIn(signIn, "Feedback Release Seeker");
      const [seekerRows] = await pool.execute<RowDataPacket[]>("SELECT id FROM users WHERE email = ? LIMIT 1", [email]);
      const seekerId = Number(seekerRows[0]?.id ?? 0);

      // 1. Captures of all three modal states at 1280, 390 and 320.
      for (const width of WIDTHS) {
        const page = await signIn.newPage();
        await page.setViewportSize({ width, height: HEIGHTS[width] });
        await page.goto("/settings");
        await settleConsent(page);
        const dialog = await openFeedback(page);
        for (const state of MODAL_STATES) {
          await dialog.getByRole("radio", { name: state.label }).click();
          await expect(dialog.getByRole("radio", { name: state.label })).toHaveAttribute("aria-checked", "true");
          await expect(dialog.locator("#feedback-description")).toHaveAttribute("placeholder", state.placeholder);
          await expect(dialog.locator("[data-g-primary]")).toHaveCount(1);
          const box = await dialog.boundingBox();
          if (!box) throw new Error("the feedback modal has no visible box");
          expect(box.x).toBeGreaterThanOrEqual(-0.5);
          expect(box.x + box.width).toBeLessThanOrEqual(width + 0.5);
          expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth + 1), "modal content fits its width").toBe(true);
          await noHorizontalOverflow(page);
          await capture(page, `${state.slug}-${width}`);
        }
        await dialog.getByRole("button", { name: "Close Give Feedback" }).click();
        await expect(dialog).toHaveCount(0);
        await page.close();
      }

      // 2. Real submissions: Bug Report with Steps to Reproduce + screenshot receipt,
      //    Feature Request, and General Feedback with the email checkbox unticked.
      const page = await signIn.newPage();
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.route("**/api/feedback/screenshot", async route => {
        const request = route.request();
        const headers = request.headers();
        const requestId = headers["x-feedback-request-id"] ?? "";
        const body = request.postDataBuffer();
        expect(headers["content-type"], "the modal uploads raw PNG bytes").toContain("image/png");
        expect(body?.equals(PNG_FIXTURE), "the uploaded bytes are the picked screenshot").toBe(true);
        const nonce = await feedbackNonce(signIn);
        const now = new Date();
        const month = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
        const suffix = randomUUID().replaceAll("-", "").slice(0, 8);
        const intendedKey = `feedback-screenshots/${month}/${requestId}.png`;
        const actualKey = `feedback-screenshots/${month}/${requestId}_${suffix}.png`;
        await pool.execute(
          `INSERT INTO feedbackScreenshotUploads
             (uploadId, clientRequestId, actorDigest, userId, canonicalPersonId, intendedKey, actualKey,
              mimeType, byteSize, state, storedAt, expiresAt, createdAt, updatedAt)
           VALUES (?, ?, ?, NULL, NULL, ?, ?, 'image/png', ?, 'stored', ?, ?, ?, ?)`,
          [requestId, requestId, actorDigestFor(nonce, requestId), intendedKey, actualKey, PNG_FIXTURE.length,
            sqlUtc(now), sqlUtc(new Date(now.getTime() + 86_400_000)), sqlUtc(now), sqlUtc(now)],
        );
        uploadIds.push(requestId);
        await route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ uploadId: requestId }) });
      });
      await page.goto("/settings");

      // Bug Report + Steps to Reproduce + screenshot, sent as the verified account.
      let dialog = await openFeedback(page);
      await dialog.locator("#feedback-description").fill(BUG_DESCRIPTION);
      await dialog.locator("#feedback-steps").fill(BUG_STEPS);
      await dialog.locator('input[type="file"]').setInputFiles({ name: "proof.png", mimeType: "image/png", buffer: PNG_FIXTURE });
      await expect(dialog.getByText(/proof\.png/)).toBeVisible();
      await dialog.getByRole("button", { name: "Submit" }).click();
      const bugRef = await submittedRef(dialog);
      publicRefs.push(bugRef);
      const bug = await feedbackRow(pool, bugRef);
      expect(bug).toMatchObject({
        feedbackType: "bug_report", description: BUG_DESCRIPTION, stepsToReproduce: BUG_STEPS,
        contactEmail: email, contactEmailVerified: 1, userId: seekerId, status: "new",
        screenshotMime: "image/png", screenshotBytes: PNG_FIXTURE.length,
      });
      expect(bug.screenshotKey, "the submission stored the consumed upload key").toMatch(/_([0-9a-f]{8})[.]png$/);
      const [consumed] = await pool.execute<RowDataPacket[]>(
        "SELECT state, consumedFeedbackId FROM feedbackScreenshotUploads WHERE uploadId = ?", [uploadIds[0]],
      );
      expect(consumed[0]).toMatchObject({ state: "consumed", consumedFeedbackId: bug.id });

      // Feature Request.
      dialog = await openFeedback(page);
      await dialog.getByRole("radio", { name: "Feature Request" }).click();
      await expect(dialog.locator("#feedback-steps")).toHaveCount(0);
      await dialog.locator("#feedback-description").fill(FEATURE_DESCRIPTION);
      await dialog.getByRole("button", { name: "Submit" }).click();
      const featureRef = await submittedRef(dialog);
      publicRefs.push(featureRef);
      const feature = await feedbackRow(pool, featureRef);
      expect(feature).toMatchObject({
        feedbackType: "feature_request", description: FEATURE_DESCRIPTION, stepsToReproduce: null,
        contactEmail: email, contactEmailVerified: 1, userId: seekerId, screenshotKey: null,
      });

      // General Feedback, signed in with the email checkbox unticked: an anonymous row.
      dialog = await openFeedback(page);
      await dialog.getByRole("radio", { name: "General Feedback" }).click();
      await dialog.locator("#feedback-description").fill(GENERAL_DESCRIPTION);
      const asUser = dialog.getByRole("checkbox", { name: `Send feedback as ${email}` });
      await expect(asUser).toBeChecked();
      await asUser.uncheck();
      await expect(asUser).not.toBeChecked();
      await dialog.getByRole("button", { name: "Submit" }).click();
      const anonymousRef = await submittedRef(dialog);
      publicRefs.push(anonymousRef);
      const anonymous = await feedbackRow(pool, anonymousRef);
      expect(anonymous).toMatchObject({
        feedbackType: "general_feedback", description: GENERAL_DESCRIPTION, stepsToReproduce: null,
        contactEmail: null, contactEmailVerified: 0, userId: null, canonicalPersonId: null, screenshotKey: null,
      });
      await page.close();

      // 3. Admin triage on /admin/feedback with the seeded administrator session.
      const seed = JSON.parse(readFileSync(join(ROOT, "e2e/.auth/seed.json"), "utf8")) as { accounts: Record<string, string> };
      const adminCookie = seed.accounts["qa.admin@example.com"];
      if (!adminCookie) throw new Error("the seeded administrator session is missing");
      const adminContext = await newContext();
      await adminContext.addCookies([{ name: "app_session_id", value: adminCookie, url: baseURL ?? "http://127.0.0.1:3100" }]);
      const adminPage = await adminContext.newPage();
      await adminPage.goto("/admin/feedback");
      await settleConsent(adminPage);
      await expect(adminPage.getByRole("heading", { name: "Turn feedback into fixes." })).toBeVisible();
      // CONSENT-shell-mount: answer the shell's cookie notice so the admin captures show the page, not the notice.
      const adminNotice = adminPage.getByRole("dialog", { name: /^Cookie (?:choices|notice)$/, exact: true });
      if (await adminNotice.count()) {
        const essential = adminNotice.getByRole("button", { name: "Essential only", exact: true });
        if (await essential.count()) await essential.click();
        else await adminNotice.getByRole("button", { name: "Got it", exact: true }).click();
        await expect(adminNotice).toHaveCount(0);
      }
      const bugItem = adminPage.getByRole("button", { name: `${bugRef} · Bug Report` });
      await expect(bugItem).toBeVisible({ timeout: 20_000 });
      await bugItem.click();
      await expect(adminPage.getByRole("heading", { name: bugRef })).toBeVisible();
      await expect(adminPage.getByText(BUG_DESCRIPTION)).toBeVisible();
      await expect(adminPage.getByRole("heading", { name: "Steps to Reproduce" })).toBeVisible();
      await expect(adminPage.getByText(BUG_STEPS)).toBeVisible();
      await expect(adminPage.getByTestId("feedback-contact")).toContainText(`Verified account · ${email}`);
      await expect(adminPage.getByText(`image/png · ${PNG_FIXTURE.length} B`)).toBeVisible();

      await adminPage.locator("#feedback-status").selectOption("triaged");
      await adminPage.locator("#feedback-note").fill(ADMIN_NOTE);
      await adminPage.getByRole("button", { name: "Save status" }).click();
      await expect(adminPage.getByText("Saved as Triaged.")).toBeVisible();
      const triaged = await feedbackRow(pool, bugRef);
      expect(triaged).toMatchObject({ status: "triaged", adminNote: ADMIN_NOTE });
      expect(triaged.reviewedAt, "triage stamps the review time").not.toBeNull();
      const [writes] = await pool.execute<RowDataPacket[]>(
        "SELECT status, adminNote FROM feedbackStatusWrites WHERE feedbackId = ? ORDER BY reviewedAt DESC LIMIT 1", [bug.id],
      );
      expect(writes[0]).toMatchObject({ status: "triaged", adminNote: ADMIN_NOTE });

      const anonymousItem = adminPage.getByRole("button", { name: `${anonymousRef} · General Feedback` });
      await expect(anonymousItem).toBeVisible();
      await anonymousItem.click();
      await expect(adminPage.getByTestId("feedback-contact")).toHaveText("Anonymous — no contact shared");
      await bugItem.click();
      await expect(adminPage.getByRole("heading", { name: bugRef })).toBeVisible();

      // 4. Captures of /admin/feedback at 1280, 390 and 320.
      for (const width of WIDTHS) {
        await adminPage.setViewportSize({ width, height: HEIGHTS[width] });
        await adminPage.evaluate(() => document.fonts.ready);
        await noHorizontalOverflow(adminPage);
        await capture(adminPage, `admin-feedback-${width}`, true);
      }

      if (CAPTURE_DIR) {
        writeFileSync(join(CAPTURE_DIR, "receipt.json"), `${JSON.stringify({
          generatedAt: new Date().toISOString(),
          widths: [...WIDTHS],
          modalStates: MODAL_STATES.map(state => state.slug),
          adminPage: "admin-feedback",
          publicRefs: { bugReport: bugRef, featureRequest: featureRef, anonymousGeneralFeedback: anonymousRef },
          screenshot: { mimeType: "image/png", bytes: PNG_FIXTURE.length, storedAsReceipt: true, providerStubbed: true },
          adminTriage: { status: "triaged", noteRecorded: true },
        }, null, 2)}\n`);
      }
    } finally {
      // Delete only rows this run created, children first.
      for (const ref of publicRefs) {
        const [rows] = await pool.execute<RowDataPacket[]>("SELECT id FROM userFeedback WHERE publicRef = ?", [ref]);
        const feedbackId = Number(rows[0]?.id ?? 0);
        if (feedbackId > 0) {
          await pool.execute("DELETE FROM feedbackStatusWrites WHERE feedbackId = ?", [feedbackId]);
          await pool.execute("DELETE FROM feedbackScreenshotUploads WHERE consumedFeedbackId = ?", [feedbackId]);
        }
        await pool.execute("DELETE FROM userFeedback WHERE publicRef = ?", [ref]);
      }
      for (const uploadId of uploadIds) await pool.execute("DELETE FROM feedbackScreenshotUploads WHERE uploadId = ?", [uploadId]);
      await pool.end();
    }
  });
});
