#!/usr/bin/env node
// QA-final-privacy (D-481, packet §2.1): manual-dispatch Live QA "privacy" mode on https://skipwait.me.
// As the fixed D-393 demo seeker at 1280 and 390 it requests (or reuses) the personal-data export, waits for
// the hourly sweep, downloads the ZIP and checks it holds only that account's records. It checks the
// account-deletion confirm and plain received state; it submits a deletion request ONLY when a signed-in
// administrator can decline it (the mode probes that gate before any mutation), and it never completes erasure.
// Only a redacted summary and redacted captures are persisted.
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { ORIGIN } from "./live-qa-signed-in.mjs";
import { identityProblem, trpcJson } from "./liveQaJourneyContracts.mjs";
import { isSha, readGitCommitMeta } from "./releaseSmokeCore.mjs";
import {
  ADMIN_EMAIL, ADMIN_PROBE_ID, CAPTURE_DIR, EXPORT_POLL_INTERVAL_MS, EXPORT_POLL_TIMEOUT_MS, PrivacyQaConfigError,
  PrivacyQaError, SEEKER_EMAIL, SUMMARY_PATH, VIEWPORTS, activeErasure, adminDeclinePayload, adminDeclineResponseSchema,
  adminPrivacyRequestsResponseSchema, adminRejectReadiness, adminRequestRow, allowedPrivacyBrowserRequest,
  authMeSchema, completenessProblems, deletionPlan, deletionReceivedMessage, erasureRequestResponseSchema,
  exportCooldownResponseSchema, exportCounts, exportLatestResponseSchema, exportOwnershipProblems, exportPlan,
  exportRequestResponseSchema, latestErasure, parsePrivacyRequests, pollExportReady, privacyConfig,
  readExportArchive, readyExportProblems, redactText,
} from "./liveQaPrivacy.mjs";

const TIMEOUT = 30_000;
const options = { timeout: TIMEOUT, maxRedirects: 0, failOnStatusCode: false };
const sameOriginPath = (url, pathname) => {
  try { const parsed = new URL(url); return parsed.origin === ORIGIN && parsed.pathname === pathname; } catch { return false; }
};
const normalize = value => (typeof value === "string" ? value.trim().toLowerCase() : "");
const escapeRegExp = value => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

async function canonicalRead(target) {
  const response = await fetch(`${ORIGIN}${target}`, { redirect: "manual", signal: AbortSignal.timeout(TIMEOUT), headers: { "cache-control": "no-cache" } });
  const body = target.startsWith("/api/") ? await response.json().catch(() => null) : await response.text().catch(() => "");
  return { status: response.status, body, cacheControl: response.headers.get("cache-control") ?? "" };
}

async function releaseOf(read) {
  try {
    const health = await read("/api/health/ready");
    const home = await read("/");
    const web = readGitCommitMeta(home.body);
    if (health.status === 200 && home.status === 200 && health.body?.ok === true && health.body.state === "ready" && isSha(health.body.commitSha) && isSha(web)) {
      return { api: health.body.commitSha, web };
    }
  } catch { /* Unknown identity never authorizes browser or sign-in. */ }
  return { api: null, web: null };
}

export async function runPrivacyQa({
  password = "",
  adminPassword = "",
  launch = () => chromium.launch(),
  read = canonicalRead,
  fetchUnauthenticated = (url, init) => fetch(url, init),
  outDir = CAPTURE_DIR,
  persist = writeFile,
  makeDir = mkdir,
  appendSummary = async () => {},
  setOutput = async () => {},
  now = Date.now,
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
} = {}) {
  const sanitize = text => redactText(text, [password, adminPassword, SEEKER_EMAIL, ADMIN_EMAIL]);
  const summary = {
    origin: ORIGIN,
    mode: "privacy",
    release: { api: null, web: null },
    stableRelease: false,
    signIn: { ok: false, identityVerified: false, status: null },
    phases: {
      export: { status: "not_started", verified: false, requestedInRun: false, reusedExisting: false, byteSize: null, downloadedBytes: 0, counts: null },
      deletion: { status: "not_started", requestedInRun: false, reusedExisting: false },
      admin: { status: "not_started", provided: false, declineSupported: null, blocker: null },
    },
    steps: [],
    failureCode: null,
    failures: [],
    certification: "UI and API proof of the demo seeker's data export and account-deletion request states only. Erasure is never completed; a deletion request is submitted only when a signed-in administrator can decline it. Separate release evidence stays required.",
  };
  let browser;
  let account = null;
  const contexts = [];

  const fail = code => {
    const error = new PrivacyQaError(code);
    summary.failureCode ??= code;
    throw error;
  };

  const routeHandler = async route => {
    const request = route.request();
    if (allowedPrivacyBrowserRequest({ method: request.method(), url: request.url(), navigation: request.isNavigationRequest() })) await route.continue();
    else await route.abort("blockedbyclient");
  };
  const newContext = async (optionsForContext) => {
    const context = await browser.newContext(optionsForContext);
    contexts.push(context);
    await context.route("**/*", routeHandler);
    return context;
  };
  const signIn = async (context, email, secret) => {
    try { return await context.request.post(`${ORIGIN}/api/auth/reviewer/sign-in`, { ...options, data: { email, password: secret } }); }
    catch { return null; }
  };
  const authMe = async context => {
    const response = await context.request.get(`${ORIGIN}/api/trpc/auth.me`, options);
    return { status: response.status(), user: trpcJson(await response.json().catch(() => null)) };
  };
  const visible = locator => locator.waitFor({ state: "visible", timeout: TIMEOUT });
  const gotoAndWait = async (page, target, pathname) => {
    const responseWait = pathname
      ? page.waitForResponse(response => sameOriginPath(response.url(), pathname) && response.request().method() === "GET", { timeout: TIMEOUT })
      : Promise.resolve(null);
    const response = await page.goto(`${ORIGIN}${target}`, { waitUntil: "domcontentloaded", timeout: TIMEOUT });
    if (response?.status() !== 200) fail("page_load_failed");
    let current;
    try { current = new URL(page.url()); } catch { fail("page_load_failed"); }
    if (current.origin !== ORIGIN) fail("page_load_failed");
    try { await visible(page.locator("main").first()); } catch { fail("page_load_failed"); }
    if (pathname) { try { await responseWait; } catch { fail("page_load_failed"); } }
  };
  const capture = async (page, viewport, phase, step) => {
    const entry = { viewport: viewport.label, phase, step, status: 200, captures: [], snapshots: [], fails: [] };
    summary.steps.push(entry);
    try {
      await makeDir(outDir, { recursive: true });
      const name = `${phase}-${step}-${viewport.width}`;
      await page.screenshot({ path: path.join(outDir, `${name}.png`), fullPage: true, mask: [page.getByText(/@/)], timeout: TIMEOUT });
      entry.captures.push(`${name}.png`);
      await persist(path.join(outDir, `${name}.yml`), sanitize(await page.locator("body").ariaSnapshot({ timeout: TIMEOUT })));
      entry.snapshots.push(`${name}.yml`);
    } catch {
      entry.fails.push("evidence_failed");
      fail("capture_failed");
    }
    return entry;
  };
  const latestFor = async context => {
    const response = await context.request.get(`${ORIGIN}/api/privacy/export-requests/latest`, options);
    if (response.status() !== 200) fail("export_latest_failed");
    const parsed = exportLatestResponseSchema.safeParse(await response.json().catch(() => null));
    if (!parsed.success) fail("export_latest_malformed");
    const cacheControl = response.headers()["cache-control"] ?? "";
    if (!cacheControl.split(",").some(value => value.trim().toLowerCase() === "no-store")) fail("export_latest_cache_invalid");
    return parsed.data.export;
  };
  const waitForSweep = async (context, requestId) => {
    const polled = await pollExportReady({
      readLatest: async () => {
        const response = await context.request.get(`${ORIGIN}/api/privacy/export-requests/latest`, options);
        return { status: response.status(), body: await response.json().catch(() => null) };
      },
      requestId, nowMs: now, sleep, timeoutMs: EXPORT_POLL_TIMEOUT_MS, intervalMs: EXPORT_POLL_INTERVAL_MS,
    });
    if (polled.outcome === "ready") return polled.export;
    if (polled.outcome === "failed") fail("export_failed");
    if (polled.outcome === "timeout") fail("export_sweep_timeout");
    fail(polled.reason || "export_sweep_failed");
  };

  const runExport = async (context, viewport, page) => {
    const latest = await latestFor(context);
    const plan = exportPlan(latest, now());
    let ready = null;
    if (plan.action === "download") {
      ready = latest;
      summary.phases.export.reusedExisting = true;
    } else if (plan.action === "request") {
      await gotoAndWait(page, "/settings?section=privacy", "/api/privacy/export-requests/latest");
      const requestButton = page.getByRole("button", { name: "Request my data", exact: true });
      try { await visible(requestButton); } catch { fail("export_request_button_missing"); }
      await capture(page, viewport, "export", "export-start");
      const replyWait = page.waitForResponse(response => sameOriginPath(response.url(), "/api/privacy/export-requests") && response.request().method() === "POST", { timeout: TIMEOUT });
      await requestButton.click();
      let reply;
      try { reply = await replyWait; } catch { fail("export_request_failed"); }
      const body = await reply.json().catch(() => null);
      if (reply.status() === 429) {
        const cooldown = exportCooldownResponseSchema.safeParse(body);
        const current = await latestFor(context).catch(() => null);
        if (!cooldown.success || !cooldown.data.id || !current || current.id !== cooldown.data.id || current.status === "failed" || current.status === "expired") fail("export_request_cooldown");
        summary.phases.export.reusedExisting = true;
        ready = current;
      } else {
        const parsed = reply.status() === 200 || reply.status() === 201 ? exportRequestResponseSchema.safeParse(body) : { success: false };
        if (!parsed.success) fail("export_request_failed");
        if (parsed.data.alreadyRequested === true) summary.phases.export.reusedExisting = true;
        else summary.phases.export.requestedInRun = true;
        try {
          await page.waitForFunction(() => {
            const text = document.body?.innerText ?? "";
            return text.includes("Preparing your export.") || /Your export is ready/.test(text);
          }, { timeout: 20_000 });
          const text = await page.locator("body").innerText();
          if (text.includes("Preparing your export.")) await capture(page, viewport, "export", "export-preparing");
        } catch { fail("export_preparing_missing"); }
        ready = await waitForSweep(context, parsed.data.id);
      }
    } else if (plan.action === "wait") {
      await gotoAndWait(page, "/settings?section=privacy", "/api/privacy/export-requests/latest");
      const text = await page.locator("body").innerText().catch(() => "");
      if (text.includes("Preparing your export.")) await capture(page, viewport, "export", "export-preparing");
      summary.phases.export.reusedExisting = true;
      ready = await waitForSweep(context, plan.exportId);
    } else {
      fail(plan.reason || "export_state_invalid");
    }
    await gotoAndWait(page, "/settings?section=privacy", "/api/privacy/export-requests/latest");
    const readyBanner = page.getByText(/Your export is ready \(/).first();
    try { await visible(readyBanner); } catch { fail("export_ready_ui_missing"); }
    const downloadButton = page.getByRole("button", { name: "Download my data", exact: true });
    try { await visible(downloadButton); } catch { fail("export_ready_ui_missing"); }
    await capture(page, viewport, "export", "export-ready");
    const downloadPath = `/api/privacy/export-requests/${ready.id}/download`;
    const downloadWait = page.waitForResponse(response => sameOriginPath(response.url(), downloadPath) && response.request().method() === "GET", { timeout: TIMEOUT });
    await downloadButton.click();
    let downloadReply;
    try { downloadReply = await downloadWait; } catch { fail("export_download_failed"); }
    if (downloadReply.status() !== 200) fail("export_download_failed");
    const headers = downloadReply.headers();
    const cacheControl = headers["cache-control"] ?? "";
    if (!String(headers["content-type"] ?? "").toLowerCase().startsWith("application/zip")
      || !/attachment/i.test(String(headers["content-disposition"] ?? ""))
      || !cacheControl.split(",").some(value => value.trim().toLowerCase() === "no-store")) fail("export_download_headers_invalid");
    // The browser fetch feeds a Blob download; read the same session's ZIP bytes through the context request
    // so the archive content is verified from the server rather than an evicted page-response body.
    const directReply = await context.request.get(`${ORIGIN}${downloadPath}`, options).catch(() => null);
    if (!directReply || directReply.status() !== 200) fail("export_download_failed");
    const directHeaders = directReply.headers();
    const directCache = directHeaders["cache-control"] ?? "";
    if (!String(directHeaders["content-type"] ?? "").toLowerCase().startsWith("application/zip")
      || !/attachment/i.test(String(directHeaders["content-disposition"] ?? ""))
      || !directCache.split(",").some(value => value.trim().toLowerCase() === "no-store")) fail("export_download_headers_invalid");
    const bytes = await directReply.body().catch(() => null);
    summary.phases.export.downloadedBytes = bytes?.byteLength ?? 0;
    if (!bytes) fail("export_download_failed");
    let archive;
    try { archive = readExportArchive(bytes); } catch (error) { fail(error instanceof PrivacyQaError ? error.code : "export_archive_unreadable"); }
    const problems = exportOwnershipProblems(archive, { accountId: account.id, email: account.email });
    if (problems.length) fail(problems[0]);
    const sizeProblems = readyExportProblems(ready, now());
    if (sizeProblems.length) fail(sizeProblems[0]);
    if (bytes.byteLength !== ready.byteSize) fail("export_size_mismatch");
    let unauthenticated;
    try {
      unauthenticated = await fetchUnauthenticated(`${ORIGIN}${downloadPath}`, { redirect: "manual", signal: AbortSignal.timeout(TIMEOUT), headers: { "cache-control": "no-cache" } });
    } catch { fail("export_download_failed"); }
    if (unauthenticated.status !== 401) fail("export_unauthenticated_download_allowed");
    summary.phases.export.byteSize = bytes.byteLength;
    summary.phases.export.counts = exportCounts(archive.sections);
  };

  const deletionUiOpen = async (page) => {
    try { await visible(page.getByRole("heading", { name: "Delete account", exact: true })); } catch { fail("deletion_ui_missing"); }
    const openButton = page.getByRole("button", { name: "Request account deletion", exact: true });
    try { await visible(openButton); } catch { fail("deletion_ui_missing"); }
    await openButton.click();
    const dialog = page.getByRole("alertdialog");
    try { await visible(dialog); } catch { fail("deletion_ui_missing"); }
    try { await visible(dialog.getByRole("heading", { name: "Request account deletion review?", exact: true })); } catch { fail("deletion_ui_missing"); }
    return dialog;
  };

  const deletionPreview = async (page, viewport) => {
    await gotoAndWait(page, "/settings?section=account", "/api/privacy/requests");
    const dialog = await deletionUiOpen(page);
    await capture(page, viewport, "deletion", "deletion-preview");
    const keep = dialog.getByRole("button", { name: "Keep my account", exact: true });
    try { await visible(keep); } catch { fail("deletion_ui_missing"); }
    await keep.click();
    try { await dialog.waitFor({ state: "hidden", timeout: TIMEOUT }); } catch { fail("deletion_ui_missing"); }
  };

  const deletionStep = async (context, page, viewport) => {
    const beforeReply = await context.request.get(`${ORIGIN}/api/privacy/requests`, options);
    if (beforeReply.status() !== 200) fail("privacy_requests_read_failed");
    const before = parsePrivacyRequests(await beforeReply.json().catch(() => null));
    if (!before) fail("privacy_requests_malformed");
    const plan = deletionPlan(before);
    await gotoAndWait(page, "/settings?section=account", "/api/privacy/requests");
    const dialog = await deletionUiOpen(page);
    await capture(page, viewport, "deletion", "deletion-confirm");
    const reviewButton = dialog.getByRole("button", { name: "Request review", exact: true });
    try { await visible(reviewButton); } catch { fail("deletion_ui_missing"); }
    const replyWait = page.waitForResponse(response => sameOriginPath(response.url(), "/api/privacy/requests/erasure") && response.request().method() === "POST", { timeout: TIMEOUT });
    await reviewButton.click();
    let reply;
    try { reply = await replyWait; } catch { fail("deletion_request_failed"); }
    const body = await reply.json().catch(() => null);
    const parsed = reply.status() === 200 || reply.status() === 201 ? erasureRequestResponseSchema.safeParse(body) : { success: false };
    if (!parsed.success) fail("deletion_request_failed");
    const created = parsed.data.request;
    if (plan.action === "request" && reply.status() === 201) summary.phases.deletion.requestedInRun = true;
    else if (plan.action === "request" && created.alreadyRequested === true) summary.phases.deletion.reusedExisting = true;
    else summary.phases.deletion.reusedExisting = true;
    if (plan.action === "already_active" && (created.id !== plan.requestId || created.alreadyRequested !== true)) fail("deletion_state_unexpected");
    const notice = page.getByText(deletionReceivedMessage(created.alreadyRequested), { exact: true });
    try { await visible(notice); } catch { fail("deletion_received_missing"); }
    const row = page.getByText(/^Deletion request · /).first();
    try { await visible(row); } catch { fail("deletion_received_missing"); }
    await capture(page, viewport, "deletion", "deletion-received");
    await gotoAndWait(page, "/settings?section=account", "/api/privacy/requests");
    const persistedRow = page.getByText(new RegExp(`^${escapeRegExp(`Deletion request · ${created.status.replace("_", " ")}`)}`)).first();
    try { await visible(persistedRow); } catch { fail("deletion_relisted_missing"); }
    await capture(page, viewport, "deletion", "deletion-relisted");
    return created.id;
  };

  const adminReadiness = async () => {
    if (!config.adminProvided) return { ...adminRejectReadiness({ adminProvided: false }), context: null };
    const adminContext = await newContext({ viewport: { width: VIEWPORTS[0].width, height: VIEWPORTS[0].height }, serviceWorkers: "block" });
    const reply = await signIn(adminContext, ADMIN_EMAIL, config.adminPassword);
    const adminSignInStatus = reply ? reply.status() : null;
    let identityOk = false;
    if (adminSignInStatus === 200) {
      const me = await authMe(adminContext).catch(() => null);
      const parsed = me && me.status === 200 ? authMeSchema.safeParse(me.user) : { success: false };
      identityOk = parsed.success && normalize(parsed.data.email) === ADMIN_EMAIL && parsed.data.role === "admin";
    }
    let listStatus = null;
    if (identityOk) {
      const list = await adminContext.request.get(`${ORIGIN}/api/admin/privacy-requests?limit=100`, options).catch(() => null);
      listStatus = list ? list.status() : null;
    }
    let probeStatus = null;
    if (listStatus === 200) {
      const probe = await adminContext.request.post(`${ORIGIN}/api/admin/privacy-requests/${ADMIN_PROBE_ID}/review`, { ...options, data: adminDeclinePayload() }).catch(() => null);
      probeStatus = probe ? probe.status() : null;
    }
    return { ...adminRejectReadiness({ adminProvided: true, adminSignInStatus, identityOk, listStatus, probeStatus }), context: adminContext, listStatus, probeStatus };
  };

  const runDeletionAndAdmin = async (desktopPage, phonePage, readiness) => {
    const adminContext = readiness.context;
    const requestId = await deletionStep(seeker, desktopPage, VIEWPORTS[0]);
    const phoneRequestId = await deletionStep(seekerPhone, phonePage, VIEWPORTS[1]);
    if (phoneRequestId !== requestId) fail("deletion_state_unexpected");

    const readAdminRows = async () => {
      const response = await adminContext.request.get(`${ORIGIN}/api/admin/privacy-requests?limit=100`, options);
      if (response.status() !== 200) fail("admin_access_unverified");
      const parsed = adminPrivacyRequestsResponseSchema.safeParse(await response.json().catch(() => null));
      if (!parsed.success) fail("admin_access_unverified");
      return parsed.data.requests;
    };
    const rows = await readAdminRows();
    const row = adminRequestRow(rows, requestId, SEEKER_EMAIL);
    if (!row) fail("admin_request_missing");
    if (row.status !== "requested" && row.status !== "in_review") fail("deletion_state_unexpected");

    const adminStorage = await adminContext.storageState();
    const adminPages = [];
    for (const viewport of VIEWPORTS) {
      const adminViewport = await newContext({ viewport: { width: viewport.width, height: viewport.height }, storageState: adminStorage, serviceWorkers: "block" });
      const page = await adminViewport.newPage();
      adminPages.push({ page, viewport });
      await gotoAndWait(page, "/admin/privacy-requests", "/api/admin/privacy-requests");
      const queueRow = page.getByRole("button").filter({ hasText: SEEKER_EMAIL }).first();
      try { await visible(queueRow); } catch { fail("admin_request_missing"); }
      await queueRow.click();
      try { await visible(page.getByRole("heading", { name: "Account deletion review", exact: true })); } catch { fail("admin_request_missing"); }
      try { await visible(page.getByText(/^(Requested|In review)$/).first()); } catch { fail("admin_request_missing"); }
      await capture(page, viewport, "admin", "admin-found");
    }
    const decline = await adminContext.request.post(`${ORIGIN}/api/admin/privacy-requests/${requestId}/review`, { ...options, data: adminDeclinePayload() });
    const declineBody = await decline.json().catch(() => null);
    const declineParsed = decline.status() === 200 ? adminDeclineResponseSchema.safeParse(declineBody) : { success: false };
    if (!declineParsed.success || declineParsed.data.request.id !== requestId) fail("admin_decline_failed");
    const declinedRows = await readAdminRows();
    const declinedRow = adminRequestRow(declinedRows, requestId, SEEKER_EMAIL);
    if (!declinedRow || declinedRow.status !== "declined") fail("admin_decline_unverified");

    for (const { page, viewport } of adminPages) {
      await gotoAndWait(page, "/admin/privacy-requests", "/api/admin/privacy-requests");
      const queueRow = page.getByRole("button").filter({ hasText: SEEKER_EMAIL }).first().filter({ hasText: "Declined" });
      try { await visible(queueRow); } catch { fail("admin_decline_unverified"); }
      await capture(page, viewport, "admin", "admin-declined");
    }

    const afterReply = await seeker.request.get(`${ORIGIN}/api/privacy/requests`, options);
    if (afterReply.status() !== 200) fail("deletion_declined_unverified");
    const after = parsePrivacyRequests(await afterReply.json().catch(() => null));
    if (!after) fail("deletion_declined_unverified");
    const latest = latestErasure(after);
    if (!latest || latest.id !== requestId || latest.status !== "declined" || activeErasure(after) !== null) fail("deletion_declined_unverified");
    for (const [index, viewport] of VIEWPORTS.entries()) {
      const [context, page] = index === 0 ? [seeker, desktopPage] : [seekerPhone, phonePage];
      await gotoAndWait(page, "/settings?section=account", "/api/privacy/requests");
      const declinedSeekerRow = page.getByText(/^Deletion request · declined/).first();
      try { await visible(declinedSeekerRow); } catch { fail("deletion_declined_unverified"); }
      await capture(page, viewport, "deletion", "deletion-declined");
      const me = await authMe(context).catch(() => null);
      const parsed = me && me.status === 200 ? authMeSchema.safeParse(me.user) : { success: false };
      if (!parsed.success || identityProblem("seeker", parsed.data.email)) fail("deletion_declined_unverified");
    }
    summary.phases.admin.status = "verified";
    summary.phases.deletion.status = "verified";
  };

  let config = null;
  let seeker = null;
  let seekerPhone = null;
  try {
    if (process.env.GITHUB_ACTIONS !== "true" || process.env.GITHUB_EVENT_NAME !== "workflow_dispatch") fail("invalid_dispatch_context");
    try { config = privacyConfig({ REVIEWER_SEEKER_PASSWORD: password ?? "", ...(adminPassword ? { REVIEWER_ADMIN_PASSWORD: adminPassword } : {}) }); }
    catch (error) {
      if (error instanceof PrivacyQaConfigError) {
        if (error.missing.includes("REVIEWER_SEEKER_PASSWORD")) fail("demo_credentials_missing");
        if (error.invalid.includes("REVIEWER_SEEKER_PASSWORD")) fail("demo_credentials_invalid");
        if (error.invalid.includes("REVIEWER_ADMIN_PASSWORD")) fail("admin_credentials_invalid");
      }
      fail("demo_credentials_missing");
    }
    summary.phases.admin.provided = config.adminProvided;
    summary.release = await releaseOf(read);
    if (!summary.release.api || !summary.release.web) fail("release_unavailable");
    await makeDir(outDir, { recursive: true });
    await persist(path.join(outDir, "summary.json"), sanitize(JSON.stringify({ ...summary, failures: completenessProblems(summary) }, null, 2)));
    browser = await launch();

    seeker = await newContext({ viewport: { width: VIEWPORTS[0].width, height: VIEWPORTS[0].height }, serviceWorkers: "block" });
    const reply = await signIn(seeker, SEEKER_EMAIL, password);
    if (!reply) fail("sign_in_request_failed");
    summary.signIn.status = reply.status();
    if (reply.status() !== 200) fail("sign_in_rejected");
    const me = await authMe(seeker).catch(() => null);
    const parsedMe = me && me.status === 200 ? authMeSchema.safeParse(me.user) : { success: false };
    if (!parsedMe.success || identityProblem("seeker", parsedMe.data.email)) fail("identity_unverified");
    account = { id: parsedMe.data.id, email: parsedMe.data.email };
    summary.signIn.ok = true;
    summary.signIn.identityVerified = true;

    const storage = await seeker.storageState();
    seekerPhone = await newContext({ viewport: { width: VIEWPORTS[1].width, height: VIEWPORTS[1].height }, storageState: storage, serviceWorkers: "block" });
    const phoneMe = await authMe(seekerPhone).catch(() => null);
    const parsedPhone = phoneMe && phoneMe.status === 200 ? authMeSchema.safeParse(phoneMe.user) : { success: false };
    if (!parsedPhone.success || parsedPhone.data.id !== account.id || identityProblem("seeker", parsedPhone.data.email)) fail("identity_unverified");

    const desktopPage = await seeker.newPage();
    await runExport(seeker, VIEWPORTS[0], desktopPage);
    const phonePage = await seekerPhone.newPage();
    await runExport(seekerPhone, VIEWPORTS[1], phonePage);
    summary.phases.export.status = "verified";
    summary.phases.export.verified = true;

    const readiness = await adminReadiness();
    if (!readiness.ready) {
      summary.phases.admin.status = "blocked";
      summary.phases.admin.declineSupported = false;
      summary.phases.admin.blocker = readiness.code;
      summary.phases.deletion.status = "blocked";
      // Capture the read-only confirm dialog first so a real UI defect is reported under its own code.
      await deletionPreview(desktopPage, VIEWPORTS[0]);
      await deletionPreview(phonePage, VIEWPORTS[1]);
      summary.failureCode ??= readiness.code;
    } else {
      summary.phases.admin.declineSupported = true;
      await runDeletionAndAdmin(desktopPage, phonePage, readiness);
    }
  } catch (error) {
    if (error instanceof PrivacyQaError) summary.failureCode ??= error.code;
    else summary.failureCode ??= "journey_failed";
  } finally {
    for (const context of contexts) {
      try { await context.setOffline?.(false); await context.close(); } catch { summary.failureCode ??= "cleanup_failed"; }
    }
    try { await browser?.close(); } catch { summary.failureCode ??= "cleanup_failed"; }
  }
  if (summary.release.api && summary.release.web) {
    const after = await releaseOf(read);
    summary.stableRelease = after.api === summary.release.api && after.web === summary.release.web;
    if (!summary.stableRelease) summary.failureCode ??= "release_drift";
  }
  summary.failures = completenessProblems(summary);
  if (summary.failureCode && !summary.failures.some(value => value.includes(summary.failureCode))) summary.failures.push(summary.failureCode);
  await makeDir(outDir, { recursive: true });
  await persist(path.join(outDir, "summary.json"), sanitize(JSON.stringify(summary, null, 2)));
  await appendSummary(sanitize(`## Live QA (privacy)\n\nAPI ${summary.release.api ?? "unknown"}; web ${summary.release.web ?? "unknown"}.\n\n${summary.failures.length ? summary.failures.map(value => `- FAIL: ${value}`).join("\n") : "All required demo privacy scenarios passed."}\n\n${summary.certification}\n`));
  if (summary.release.web) await setOutput(`web_sha=${summary.release.web}`);
  return { code: summary.failures.length ? 1 : 0, summary };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = await runPrivacyQa({
      password: process.env.REVIEWER_SEEKER_PASSWORD ?? "",
      adminPassword: process.env.REVIEWER_ADMIN_PASSWORD ?? "",
      appendSummary: text => process.env.GITHUB_STEP_SUMMARY ? appendFile(process.env.GITHUB_STEP_SUMMARY, text) : Promise.resolve(),
      setOutput: text => process.env.GITHUB_OUTPUT ? appendFile(process.env.GITHUB_OUTPUT, `${text}\n`) : Promise.resolve(),
    });
    console.log(`privacy QA: ${result.code ? "FAIL (incomplete evidence)" : "PASS (data export verified; account-deletion journey verified or explicitly blocked)"}`);
    process.exitCode = result.code;
  } catch {
    console.error("Privacy QA could not persist complete sanitized evidence");
    process.exitCode = 1;
  }
}
