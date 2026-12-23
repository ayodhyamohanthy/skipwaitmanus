// @vitest-environment node
// QA-final-privacy (D-481, packet §2.1): deterministic tests for the privacy Live QA mode.
// All timestamps, exports and addresses below are fixtures. No secret, export body or archive content
// may be printed or persisted: summaries carry only allowlisted booleans, counts and closed codes.
import { readFileSync } from "node:fs";
import { strToU8, zipSync } from "fflate";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SANDBOX_SEEKER_EMAIL } from "../shared/sandboxRequests";
import { ACCOUNTS, ORIGIN } from "./live-qa-signed-in.mjs";
import { runPrivacyQa } from "./live-qa-privacy.mjs";
import {
  ADMIN_EMAIL, ADMIN_PROBE_ID, CANONICAL_ORIGIN, DECLINE_RESOLUTION, EXPORT_FILES, EXPORT_FORMAT, EXPORT_POLL_INTERVAL_MS,
  EXPORT_POLL_TIMEOUT_MS, EXPORT_SECTIONS, EXPORT_TTL_MS, SUMMARY_PATH, SEEKER_EMAIL, VIEWPORTS, VIEWPORT_LABELS,
  activeErasure, adminDeclinePayload, adminRejectReadiness, adminRequestRow, allowedPrivacyBrowserRequest,
  completenessProblems, deletionPlan, deletionReceivedMessage, deletionRowText, exportCounts, exportOwnershipProblems,
  exportPlan, latestErasure, parsePrivacyRequests, pollExportReady, privacyConfig, readExportArchive, readyExportProblems,
  redactText,
} from "./liveQaPrivacy.mjs";

const NOW = Date.parse("2026-12-16T12:00:00.000Z");
const API = "a".repeat(40), WEB = "b".repeat(40);
const SECRET = "privacy-secret-canary-never-persist";
const ADMIN_SECRET = "privacy-admin-canary-never-persist";
const iso = value => new Date(value).toISOString();

describe("canonical privacy identities and configuration fail closed", () => {
  it("binds the exact demo seeker, origin and both required viewports", () => {
    expect(CANONICAL_ORIGIN).toBe(ORIGIN);
    expect(CANONICAL_ORIGIN).toBe("https://skipwait.me");
    expect(SEEKER_EMAIL).toBe(SANDBOX_SEEKER_EMAIL);
    expect(SEEKER_EMAIL).toBe(ACCOUNTS.seeker.email);
    expect(ADMIN_EMAIL).not.toBe(SEEKER_EMAIL);
    expect(VIEWPORTS.map(viewport => viewport.width)).toEqual([1280, 390]);
    expect(VIEWPORT_LABELS).toEqual(["desktop", "phone"]);
  });

  it("reads only the named secrets and reports missing or invalid names, never values", () => {
    expect(privacyConfig({ REVIEWER_SEEKER_PASSWORD: SECRET })).toEqual({ seekerPassword: SECRET, adminPassword: null, adminProvided: false });
    expect(privacyConfig({ REVIEWER_SEEKER_PASSWORD: SECRET, REVIEWER_ADMIN_PASSWORD: ADMIN_SECRET })).toEqual({ seekerPassword: SECRET, adminPassword: ADMIN_SECRET, adminProvided: true });
    for (const env of [{}, { REVIEWER_SEEKER_PASSWORD: "  " }, { REVIEWER_ADMIN_PASSWORD: ADMIN_SECRET }]) {
      try {
        privacyConfig(env);
        throw new Error("expected a config error");
      } catch (error) {
        const err = error as { name?: string; missing?: string[]; message?: string };
        expect(err.name).toBe("PrivacyQaConfigError");
        expect(err.missing).toContain("REVIEWER_SEEKER_PASSWORD");
        expect(JSON.stringify(err)).not.toContain(SECRET);
        expect(JSON.stringify(err)).not.toContain(ADMIN_SECRET);
      }
    }
    for (const bad of [{ REVIEWER_SEEKER_PASSWORD: "x".repeat(300) }, { REVIEWER_SEEKER_PASSWORD: "line\nbreak" }]) {
      try {
        privacyConfig(bad);
        throw new Error("expected an invalid config error");
      } catch (error) {
        expect((error as { invalid?: string[] }).invalid).toContain("REVIEWER_SEEKER_PASSWORD");
      }
    }
    try {
      privacyConfig({ REVIEWER_SEEKER_PASSWORD: SECRET, REVIEWER_ADMIN_PASSWORD: "admin\nbreak" });
      throw new Error("expected an invalid admin config error");
    } catch (error) {
      expect((error as { invalid?: string[] }).invalid).toContain("REVIEWER_ADMIN_PASSWORD");
    }
  });

  it("redacts every supplied secret and email-shaped string", () => {
    const text = redactText(`secret ${SECRET} admin ${ADMIN_SECRET} ${SEEKER_EMAIL} and someone@example.test`, [SECRET, ADMIN_SECRET]);
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain(ADMIN_SECRET);
    expect(text).not.toContain(SEEKER_EMAIL);
    expect(text).not.toContain("someone@example.test");
    expect(text).toContain("[redacted-email]");
  });
});

const account = { id: 41, name: "Demo seeker", email: SEEKER_EMAIL, createdAt: iso(NOW - 86_400_000), updatedAt: iso(NOW) };
const archiveFixture = (changes: Record<string, unknown> = {}) => {
  const sections: Record<string, unknown> = {
    account,
    profile: {
      accountType: "job_seeker", headline: "Product designer", location: "Remote", bio: null, company: null,
      workEmailDomain: null, workEmailVerifiedAt: null, currentTitle: null, skills: null, experience: null,
      expertise: null, createdAt: iso(NOW - 86_400_000), updatedAt: iso(NOW),
    },
    referralRequests: [{ id: 1, status: "pending", personalPitch: "QA note", referrerMessage: null, createdAt: iso(NOW - 3_600_000), updatedAt: iso(NOW), targetRoleUrl: "https://careers.example.test/job/1", companyDomain: "Wipro" }],
    uploadedDocuments: [{ id: 8, fileName: "qa-demo-resume.pdf", mimeType: "application/pdf", fileSize: 1200, createdAt: iso(NOW - 3_600_000), downloadPath: "/api/documents/8" }],
    acceptedConversations: [{ id: 3, referralRequestId: 1, senderId: 41, recipientId: 99, body: "Hello", readAt: null, createdAt: iso(NOW - 3_000_000) }],
    publishedOpportunities: [],
    creditWallets: [{ role: "seeker", balance: 1, monthlyCreditsRemaining: 1, monthlyAllowance: 3, monthlyCycleKey: "2026-12", plan: "free", subscriptionStatus: null, subscriptionCurrency: null, subscriptionCurrentTermEnd: null, updatedAt: iso(NOW) }],
    creditTransactions: [{ role: "seeker", tokenCount: 0, kind: "grant", createdAt: iso(NOW) }],
    privacyRequests: [{ id: 7, kind: "erasure", status: "declined", source: "account_settings", resolution: null, createdAt: iso(NOW - 60_000), updatedAt: iso(NOW) }],
    pushDevices: [],
    accountPreferences: [], notifications: [], savedRoles: [], jobAlerts: { savedSearches: [], watchedCompanies: [] },
    askDrafts: [], verifiedEmployers: [], loginAliases: [], companySuggestions: [], userFeedback: [], blocks: [],
    safetyReports: [], alertChannels: [],
    consents: { openReferrals: [], referrerSearch: [], referrerSearchExclusions: [], talentDiscovery: [], hiddenCompanies: [] },
    outcomeReports: [], circles: [], drives: [], requestSaves: [], requestPasses: [],
    agentGrants: { grants: [], pausedAt: null, updatedAt: null },
    referrerRequests: { requests: [], transitions: [] }, passkeys: [], shareCards: [], fastTrackLinks: [],
    personalInvites: [], requestShareLinks: [], wallLink: [], verifiedHistoryLinks: [], referralProofLinks: [],
    driveCoHosts: [], openReferralInterests: [], referrerSearchInterests: [], preAcceptQuestions: [],
    landedJourney: [], userFollows: [], exportRequests: [], employmentHistory: [], moderationAppeals: [],
    subscriptionCancellationFeedback: [], seekerLevels: [], trustScoreSnapshots: [], agentDrafts: [],
    agentEvents: [], assistantConnections: [], developerApps: [], askInviteLinks: [], referralReviewDeliveries: [],
    referrerReviewEmailLinks: [], companyClaimChallenges: [], referralDocumentAccessGrants: [],
    referralAvailabilitySlots: [], askWorkItems: [], askOrigins: [], askCosts: [], personalReferralRewards: [],
    companyCoverageRewards: [], planCreditGrants: [], promoCreditGrants: [], bandedReferralBalances: [],
    billingInvoices: [], billingCustomers: [], companyBonusReports: [],
    ...changes,
  };
  const readme = [
    "Your skipwait.me personal data export.",
    `Generated: ${iso(NOW)}`,
    `Format: ${EXPORT_FORMAT}`,
    "",
    "Each file is one section of the data we keep for you, as JSON:",
    ...EXPORT_SECTIONS.map(section => `- ${section}.json`),
    "",
  ].join("\n");
  return { sections, readme };
};
const zipFixture = (archive: { sections: Record<string, unknown>; readme: string } = archiveFixture(), extraFiles: Record<string, Uint8Array> = {}) => {
  const files: Record<string, Uint8Array> = {};
  for (const [section, value] of Object.entries(archive.sections)) files[`${section}.json`] = strToU8(JSON.stringify(value));
  files["README.txt"] = strToU8(archive.readme);
  for (const [name, value] of Object.entries(extraFiles)) files[name] = value;
  return Buffer.from(zipSync(files, { level: 6 }));
};
const identity = { accountId: 41, email: SEEKER_EMAIL };
const problemsOf = (archive: { sections: Record<string, unknown>; readme: string }) => exportOwnershipProblems(archive, identity);

describe("export archive ownership proof", () => {
  it("validates the exact section set, JSON shapes and README, then proves only this account's records", () => {
    const bytes = zipFixture();
    const archive = readExportArchive(bytes);
    expect(Object.keys(archive.sections)).toEqual([...EXPORT_SECTIONS]);
    expect(archive.readme).toContain(`Format: ${EXPORT_FORMAT}`);
    expect(problemsOf(archive)).toEqual([]);
    const nonEmpty = new Set(["account", "profile", "referralRequests", "uploadedDocuments", "acceptedConversations", "creditWallets", "creditTransactions", "privacyRequests"]);
    expect(exportCounts(archive.sections)).toEqual(Object.fromEntries(EXPORT_SECTIONS.map(section => [section, nonEmpty.has(section) ? 1 : 0])));
    expect(EXPORT_FILES).toContain("README.txt");
  });

  it.each([
    ["account_identity_mismatch", { account: { ...account, email: "other@example.test" } }],
    ["foreign_email_field", { profile: { ...archiveFixture().sections.profile as object, email: "other@example.test" } }],
    ["foreign_owner_field", { privacyRequests: [{ id: 7, kind: "erasure", status: "declined", source: "account_settings", resolution: null, createdAt: iso(NOW), updatedAt: iso(NOW), userId: 42 }] }],
    ["message_outside_account", { acceptedConversations: [{ id: 3, referralRequestId: 1, senderId: 77, recipientId: 99, body: "Hello", readAt: null, createdAt: iso(NOW) }] }],
    ["document_path_invalid", { uploadedDocuments: [{ id: 8, fileName: "qa.pdf", mimeType: "application/pdf", fileSize: 1200, createdAt: iso(NOW), downloadPath: "/api/documents/9" }] }],
    ["sensitive_field", { account: { ...account, passwordHash: "never" } }],
    ["sensitive_field", { shareCards: [{ id: 1, referralRequestId: 1, isActive: true, createdAt: iso(NOW), revokedAt: null, shareToken: "never" }] }],
    ["section_unexpected_field", { agentGrants: { grants: [{ id: 1, name: "Agent", keyHash: "never" }], pausedAt: null, updatedAt: null } }],
    ["block_invalid", { blocks: [{ blockedUserId: 41, reason: null, createdAt: iso(NOW) }] }],
  ])("rejects a foreign or leaked record (%s)", (code, changes) => {
    const archive = archiveFixture(changes as Record<string, unknown>);
    expect(problemsOf(archive)).toContain(code);
  });

  it("rejects missing, extra, nested or corrupt archive files and an incomplete README", () => {
    expect(() => readExportArchive(zipFixture(archiveFixture(), { "extra.json": strToU8("{}") }))).toThrow(/export_archive_shape/);
    const missing = archiveFixture();
    delete missing.sections.creditTransactions;
    expect(() => readExportArchive(zipFixture(missing))).toThrow(/export_archive_shape/);
    expect(() => readExportArchive(new Uint8Array([1, 2, 3]))).toThrow(/export_archive_unreadable/);
    expect(() => readExportArchive(new Uint8Array())).toThrow(/export_archive_unreadable/);
    const badReadme = archiveFixture();
    badReadme.readme = "Your skipwait.me personal data export.\nGenerated: now\n";
    expect(problemsOf(badReadme)).toContain("readme_invalid");
    const badJson = archiveFixture();
    (badJson.sections as Record<string, unknown>).referralRequests = "not-an-array";
    expect(problemsOf(badJson)).toContain("section_shape_invalid");
    const badRequest = archiveFixture({ privacyRequests: [{ id: 7, kind: "erasure", status: "approved", source: "account_settings", resolution: null, createdAt: iso(NOW), updatedAt: iso(NOW) }] });
    expect(problemsOf(badRequest)).toContain("privacy_request_invalid");
  });
});

const readyExport = (changes: Record<string, unknown> = {}) => ({
  id: 5, status: "ready", requestedAt: iso(NOW - 120_000), readyAt: iso(NOW - 60_000),
  expiresAt: iso(NOW - 60_000 + EXPORT_TTL_MS), byteSize: 1536, fileName: "skipwait-personal-data-2026-12-16.zip", ...changes,
});

describe("export planning and the bounded sweep poll", () => {
  it("requests only when no active or ready export exists, waits for a requested one and downloads a valid ready one", () => {
    expect(exportPlan(null, NOW)).toEqual({ action: "request" });
    expect(exportPlan(readyExport({ status: "requested", readyAt: null, expiresAt: null, byteSize: 0, fileName: null }), NOW)).toEqual({ action: "wait", exportId: 5 });
    expect(exportPlan(readyExport({ status: "failed" }), NOW)).toEqual({ action: "request" });
    expect(exportPlan(readyExport({ status: "expired" }), NOW)).toEqual({ action: "request" });
    expect(exportPlan(readyExport(), NOW)).toEqual({ action: "download", exportId: 5 });
    expect(exportPlan(readyExport({ expiresAt: iso(NOW - 1) }), NOW)).toMatchObject({ action: "unavailable", reason: "export_expired" });
    expect(exportPlan(readyExport({ byteSize: 0 }), NOW)).toMatchObject({ action: "unavailable", reason: "empty_export" });
    expect(exportPlan(readyExport({ fileName: "../secret.zip" }), NOW)).toMatchObject({ action: "unavailable", reason: "file_name_invalid" });
    expect(exportPlan(readyExport({ readyAt: iso(NOW + 120_000) }), NOW)).toMatchObject({ action: "unavailable", reason: "ready_at_invalid" });
    expect(exportPlan({ id: "bad" } as never, NOW)).toMatchObject({ action: "unavailable", reason: "export_state_invalid" });
  });

  it("accepts the exact 7-day lifetime and rejects drifted or expired ready summaries", () => {
    expect(readyExportProblems(readyExport(), NOW)).toEqual([]);
    expect(readyExportProblems(readyExport({ expiresAt: iso(NOW - 60_000 + EXPORT_TTL_MS + 61_000) }), NOW)).toContain("export_ttl_invalid");
    expect(readyExportProblems(readyExport({ expiresAt: iso(NOW) }), NOW)).toContain("export_expired");
    expect(readyExportProblems(readyExport({ requestedAt: null }), NOW)).toContain("requested_at_missing");
    expect(readyExportProblems(readyExport({ fileName: "bad" }), NOW)).toContain("file_name_invalid");
    expect(readyExportProblems(readyExport({ status: "requested" }), NOW)).toContain("not_ready");
  });

  it("polls at a bounded interval and never treats a request as a ready file", async () => {
    let clock = NOW, calls = 0;
    const sleeps: number[] = [];
    const readLatest = async () => {
      calls += 1;
      return { status: 200, body: { export: calls < 3 ? readyExport({ status: "requested", readyAt: null, expiresAt: null, byteSize: 0, fileName: null }) : readyExport() } };
    };
    const result = await pollExportReady({ readLatest, requestId: 5, nowMs: () => clock, sleep: async (ms: number) => { sleeps.push(ms); clock += ms; } });
    expect(result.outcome).toBe("ready");
    expect(calls).toBe(3);
    expect(sleeps).toEqual([EXPORT_POLL_INTERVAL_MS, EXPORT_POLL_INTERVAL_MS]);
  });

  it.each([
    ["failed", { status: 200, body: { export: readyExport({ status: "failed", readyAt: null, expiresAt: null, byteSize: 0, fileName: null }) } }, "failed"],
    ["timeout", { status: 200, body: { export: readyExport({ status: "requested", readyAt: null, expiresAt: null, byteSize: 0, fileName: null }) } }, "timeout"],
    ["missing", { status: 200, body: { export: readyExport({ id: 9 }) } }, "error"],
    ["malformed", { status: 200, body: { export: { id: 5, private: "x" } } }, "error"],
    ["http", { status: 503, body: null }, "error"],
  ])("reports a bounded %s outcome instead of a ready export", async (_name, reply, outcome) => {
    let clock = NOW;
    let calls = 0;
    const result = await pollExportReady({
      readLatest: async () => { calls += 1; return reply; }, requestId: 5, nowMs: () => clock,
      sleep: async (ms: number) => { clock += ms; }, timeoutMs: 60_000, intervalMs: 10_000,
    });
    expect(result.outcome).toBe(outcome);
    if (outcome === "timeout") { expect(result).toMatchObject({ waitedMs: 60_000 }); expect(calls).toBe(7); }
  });

  it("fails closed on a throwing read, an invalid request id or invalid poll configuration", async () => {
    const base = { requestId: 5, nowMs: () => NOW, sleep: async () => {}, timeoutMs: 1000, intervalMs: 100 };
    expect(await pollExportReady({ ...base, readLatest: async () => { throw Error("offline"); } })).toEqual({ outcome: "error", reason: "latest_read_failed" });
    expect(await pollExportReady({ ...base, requestId: 0, readLatest: async () => ({ status: 200, body: { export: readyExport() } }) })).toEqual({ outcome: "error", reason: "export_not_found" });
    expect(await pollExportReady({ ...base, readLatest: async () => ({ status: 200, body: { export: readyExport() } }), intervalMs: 0 })).toEqual({ outcome: "error", reason: "invalid_config" });
  });
});

const privacyRow = (id: number, status: string, createdAt = iso(NOW)) => ({ id, kind: "erasure", status, resolution: null, createdAt, updatedAt: createdAt });
const adminRow = (changes: Record<string, unknown> = {}) => ({
  id: 7, kind: "erasure", status: "requested", source: "account_settings", resolution: null,
  createdAt: iso(NOW), updatedAt: iso(NOW), userId: 41, requesterName: "Demo seeker", requesterEmail: SEEKER_EMAIL,
  reviewedByUserId: null, reviewedAt: null, ...changes,
});

describe("account-deletion and administrator-decline contracts", () => {
  it("parses privacy request lists and picks the one active request", () => {
    const rows = parsePrivacyRequests({ requests: [privacyRow(3, "declined", iso(NOW - 1000)), privacyRow(5, "requested", iso(NOW)), privacyRow(6, "in_review", iso(NOW + 1000))] });
    expect(rows).not.toBeNull();
    expect(activeErasure(rows!)?.id).toBe(6);
    expect(latestErasure(rows!)?.id).toBe(6);
    expect(deletionPlan(rows!)).toEqual({ action: "already_active", requestId: 6 });
    expect(deletionPlan([privacyRow(3, "declined")])).toEqual({ action: "request" });
    expect(parsePrivacyRequests({ requests: [{ id: 1, kind: "erasure", status: "bogus" }] })).toBeNull();
    expect(parsePrivacyRequests({})).toBeNull();
  });

  it("states the exact received message and row for new and repeated requests", () => {
    expect(deletionReceivedMessage(false)).toBe("Your account deletion request is now awaiting review.");
    expect(deletionReceivedMessage(true)).toBe("Your deletion request is already awaiting review.");
    expect(deletionRowText("requested")).toBe("Deletion request · requested");
    expect(deletionRowText("in_review", "note")).toBe("Deletion request · in review · note");
  });

  it("requires a signed-in administrator, an accessible queue and a decline-capable review route before any request", () => {
    expect(adminRejectReadiness({})).toEqual({ ready: false, code: "admin_credentials_missing" });
    expect(adminRejectReadiness({ adminProvided: true, adminSignInStatus: 401 })).toEqual({ ready: false, code: "admin_sign_in_unavailable" });
    expect(adminRejectReadiness({ adminProvided: true, adminSignInStatus: 200, identityOk: false })).toEqual({ ready: false, code: "admin_identity_unverified" });
    expect(adminRejectReadiness({ adminProvided: true, adminSignInStatus: 200, identityOk: true, listStatus: 403 })).toEqual({ ready: false, code: "admin_access_unverified" });
    expect(adminRejectReadiness({ adminProvided: true, adminSignInStatus: 200, identityOk: true, listStatus: 200, probeStatus: 409 })).toEqual({ ready: false, code: "erasure_decline_unavailable" });
    expect(adminRejectReadiness({ adminProvided: true, adminSignInStatus: 200, identityOk: true, listStatus: 200, probeStatus: 500 })).toEqual({ ready: false, code: "admin_decline_probe_failed" });
    expect(adminRejectReadiness({ adminProvided: true, adminSignInStatus: 200, identityOk: true, listStatus: 200, probeStatus: 404 })).toEqual({ ready: true, code: null });
    expect(adminDeclinePayload()).toEqual({ status: "declined", resolution: DECLINE_RESOLUTION });
    expect(ADMIN_PROBE_ID).toBe(2_147_483_647);
  });

  it("finds only the exact demo request row in the administrator queue", () => {
    expect(adminRequestRow([adminRow()], 7, SEEKER_EMAIL)?.id).toBe(7);
    expect(adminRequestRow([adminRow({ requesterEmail: "other@example.test" })], 7, SEEKER_EMAIL)).toBeNull();
    expect(adminRequestRow([adminRow({ id: 8 })], 7, SEEKER_EMAIL)).toBeNull();
    expect(adminRequestRow([{ id: 7, private: "x" }], 7, SEEKER_EMAIL)).toBeNull();
    expect(adminRequestRow(null, 7, SEEKER_EMAIL)).toBeNull();
  });
});

describe("canonical browser boundary", () => {
  it("allows same-origin app traffic and read-only cross-origin assets, never foreign navigations or credential URLs", () => {
    expect(allowedPrivacyBrowserRequest({ method: "POST", url: `${CANONICAL_ORIGIN}/api/privacy/requests/erasure`, navigation: false })).toBe(true);
    expect(allowedPrivacyBrowserRequest({ method: "GET", url: `${CANONICAL_ORIGIN}/admin/privacy-requests`, navigation: true })).toBe(true);
    expect(allowedPrivacyBrowserRequest({ method: "GET", url: "https://fonts.googleapis.com/css2?family=Inter", navigation: false })).toBe(true);
    expect(allowedPrivacyBrowserRequest({ method: "GET", url: "https://cdn.example.test/app.css", navigation: false })).toBe(true);
    expect(allowedPrivacyBrowserRequest({ method: "GET", url: "https://outside.example.test/", navigation: true })).toBe(false);
    expect(allowedPrivacyBrowserRequest({ method: "POST", url: "https://outside.example.test/collect", navigation: false })).toBe(false);
    expect(allowedPrivacyBrowserRequest({ method: "GET", url: "https://user:pass@skipwait.me/settings", navigation: true })).toBe(false);
    expect(allowedPrivacyBrowserRequest({ method: "GET", url: "javascript:alert(1)", navigation: false })).toBe(false);
    expect(allowedPrivacyBrowserRequest({ method: "GET", url: "https://skipwait.me/\n", navigation: true })).toBe(false);
  });
});

const stepEntry = (viewport: string, phase: string, step: string) => ({
  viewport, phase, step, status: 200,
  captures: [`${phase}-${step}-${viewport}.png`], snapshots: [`${phase}-${step}-${viewport}.yml`], fails: [],
});
const summaryFixture = (deletionStatus: "verified" | "blocked") => {
  const steps = VIEWPORT_LABELS.flatMap(viewport => [
    stepEntry(viewport, "export", "export-ready"),
    ...(viewport === "desktop" ? [stepEntry(viewport, "export", "export-start")] : []),
    ...deletionStatus === "verified"
      ? ["deletion-confirm", "deletion-received", "deletion-relisted", "admin-found", "admin-declined", "deletion-declined"].map(name => stepEntry(viewport, name.startsWith("admin") ? "admin" : "deletion", name))
      : [stepEntry(viewport, "deletion", "deletion-preview")],
  ]);
  return {
    origin: CANONICAL_ORIGIN,
    mode: "privacy",
    release: { api: API, web: WEB },
    stableRelease: true,
    signIn: { ok: true, identityVerified: true, status: 200 },
    phases: {
      export: { status: "verified", verified: true, requestedInRun: true, reusedExisting: false, byteSize: 1536, counts: Object.fromEntries(EXPORT_SECTIONS.map(section => [section, 0])) },
      deletion: { status: deletionStatus, requestedInRun: deletionStatus === "verified", reusedExisting: false },
      admin: { status: deletionStatus === "verified" ? "verified" : "blocked", provided: deletionStatus === "verified", declineSupported: deletionStatus === "verified" },
    },
    steps,
    failureCode: deletionStatus === "blocked" ? "erasure_decline_unavailable" : null,
    failures: [],
  };
};

describe("complete evidence and failure accounting", () => {
  it("accepts a full verified journey for both viewports", () => {
    expect(completenessProblems(summaryFixture("verified"))).toEqual([]);
  });

  it("never passes a missing capture, step, release, identity or duplicate artifact", () => {
    const summary = summaryFixture("verified");
    const withoutStep = { ...summary, steps: summary.steps.filter(step => step.step !== "admin-declined") };
    expect(completenessProblems(withoutStep)).not.toEqual([]);
    const withoutCapture = { ...summary, steps: summary.steps.map((step, index) => index === 0 ? { ...step, captures: [] } : step) };
    expect(completenessProblems(withoutCapture)).not.toEqual([]);
    const duplicate = { ...summary, steps: summary.steps.map((step, index) => index === 1 ? { ...step, captures: summary.steps[0].captures, snapshots: summary.steps[0].snapshots } : step) };
    expect(completenessProblems(duplicate)).toContain("Duplicate privacy QA evidence artifact");
    expect(completenessProblems({ ...summary, stableRelease: false })).not.toEqual([]);
    expect(completenessProblems({ ...summary, signIn: { ok: true, identityVerified: false, status: 200 } })).not.toEqual([]);
    expect(completenessProblems({ ...summary, failureCode: "export_download_failed" })).not.toEqual([]);
  });

  it("never treats a blocked deletion journey as a pass, and requires the admin proof for a verified one", () => {
    expect(completenessProblems(summaryFixture("blocked"))).not.toEqual([]);
    const blocked = summaryFixture("blocked");
    const withoutPreview = { ...blocked, steps: blocked.steps.filter(step => step.step !== "deletion-preview") };
    expect(completenessProblems(withoutPreview)).not.toEqual([]);
    const verified = summaryFixture("verified");
    expect(completenessProblems({ ...verified, phases: { ...verified.phases, admin: { ...verified.phases.admin, status: "blocked" } } })).not.toEqual([]);
    expect(completenessProblems({ ...verified, phases: { ...verified.phases, export: { ...verified.phases.export, verified: false } } })).not.toEqual([]);
  });
});

describe("live QA workflow wiring", () => {
  const workflow = readFileSync(new URL("../.github/workflows/live-qa.yml", import.meta.url), "utf8");
  const start = workflow.indexOf("\n  privacy:\n");
  const job = start < 0 ? "" : workflow.slice(start);

  it("adds privacy as a manual-only dispatch mode isolated from scheduled navigation", () => {
    const options = workflow.match(/options: \[(navigate[^\]\n]+)\]/)?.[1].split(", ").map(value => value.trim()) ?? [];
    expect(options).toContain("privacy");
    expect(workflow).toContain("inputs.mode != 'privacy'");
    expect(job).toContain("if: github.event_name == 'workflow_dispatch' && inputs.mode == 'privacy'");
    expect(job).toContain("ref: ${{ github.ref }}");
    expect(job).toMatch(/permissions:\n      contents: read\n    timeout-minutes:/);
    expect(job).not.toMatch(/issues: write|qa-file-bugs|GH_TOKEN/);
  });

  it("masks the demo passwords before running, passes them only through env and retains redacted evidence", () => {
    const command = "node scripts/live-qa-privacy.mjs";
    expect(job.indexOf("::add-mask::$SEEKER")).toBeGreaterThan(0);
    expect(job.indexOf("::add-mask::$ADMIN")).toBeGreaterThan(0);
    expect(job.indexOf("::add-mask::$SEEKER")).toBeLessThan(job.indexOf(command));
    expect(job.indexOf("::add-mask::$ADMIN")).toBeLessThan(job.indexOf(command));
    expect(job).toContain("REVIEWER_SEEKER_PASSWORD: ${{ secrets.REVIEWER_SEEKER_PASSWORD }}");
    expect(job).toContain("REVIEWER_ADMIN_PASSWORD: ${{ secrets.REVIEWER_ADMIN_PASSWORD }}");
    expect(job).toContain(command);
    expect(job).toContain("pnpm install --frozen-lockfile");
    expect(job).toContain("pnpm exec playwright install --with-deps chromium");
    expect(job).toContain("always() && hashFiles('live-qa/privacy/summary.json') != ''");
    expect(job).toContain(`path: live-qa/privacy/`);
    expect(job).not.toMatch(/\/api\/payments|chargebee|stripe|razorpay|paypal/i);
  });

  it("keeps the job long enough for the hourly export sweep and never runs on a release or schedule", () => {
    const timeout = Number(job.match(/timeout-minutes: (\d+)/)?.[1]);
    expect(timeout).toBeGreaterThanOrEqual(75);
    expect(job).not.toMatch(/schedule|workflow_run/);
    expect(SUMMARY_PATH).toBe("live-qa/privacy/summary.json");
    expect(EXPORT_POLL_TIMEOUT_MS).toBeLessThanOrEqual(timeout * 60_000);
  });
});

describe("privacy runner failure boundaries", () => {
  const artifacts = new Map<string, string>();
  const fixture = (options: { authStatus?: number; authThrows?: boolean; email?: string; healthStatus?: number } = {}) => {
    artifacts.clear();
    const post = vi.fn(async () => {
      if (options.authThrows) throw Error(`${SECRET} private@example.test`);
      return { status: () => options.authStatus ?? 401 };
    });
    const get = vi.fn(async () => ({
      status: () => 200,
      json: async () => ({ result: { data: { id: 41, email: options.email ?? SEEKER_EMAIL, role: "user" } } }),
    }));
    const context = {
      route: vi.fn(async () => {}),
      request: { post, get },
      storageState: vi.fn(async () => ({ cookies: [], origins: [] })),
      newPage: vi.fn(async () => { throw Error(`${SECRET} page failure private@example.test`); }),
      setOffline: vi.fn(async () => {}),
      close: vi.fn(async () => {}),
    };
    const browser = { newContext: vi.fn(async () => context), close: vi.fn(async () => {}) };
    const launch = vi.fn(async () => browser);
    const read = vi.fn(async (route: string) => {
      if (route === "/api/health/ready") return { status: options.healthStatus ?? 200, body: options.healthStatus ? null : { ok: true, state: "ready", commitSha: API }, cacheControl: "no-store" };
      if (route === "/") return { status: 200, body: `<meta name="git-commit" content="${WEB}">`, cacheControl: "no-cache" };
      throw Error("unexpected fixture read");
    });
    const run = (password = SECRET, adminPassword = "") => runPrivacyQa({
      password, adminPassword, launch, read, outDir: "fixture-evidence",
      makeDir: vi.fn(async () => {}), persist: vi.fn(async (file: string, text: string) => { artifacts.set(file, text); }),
    });
    return { run, read, launch, browser, context, get, post };
  };
  const assertSanitized = () => {
    const summary = artifacts.get("fixture-evidence/summary.json") ?? "";
    expect(summary).not.toBe("");
    for (const text of artifacts.values()) {
      expect(text).not.toContain(SECRET);
      expect(text).not.toContain(ADMIN_SECRET);
      expect(text).not.toContain(SEEKER_EMAIL);
      expect(text).not.toContain(ADMIN_EMAIL);
      expect(text).not.toMatch(/private@example\.test/);
    }
    const parsed = JSON.parse(summary) as { failures: string[]; failureCode: string | null };
    expect(parsed.failureCode).toBeTruthy();
    expect(parsed.failures.length).toBeGreaterThan(0);
  };

  beforeEach(() => {
    vi.stubEnv("GITHUB_ACTIONS", "true");
    vi.stubEnv("GITHUB_EVENT_NAME", "workflow_dispatch");
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); artifacts.clear(); });

  it.each(["schedule", "workflow_run", "push"])("refuses %s before reads, browser or authentication", async event => {
    vi.stubEnv("GITHUB_EVENT_NAME", event);
    const h = fixture();
    const result = await h.run();
    expect(result.code).toBe(1);
    expect(result.summary.failureCode).toBe("invalid_dispatch_context");
    expect(h.read).not.toHaveBeenCalled();
    expect(h.launch).not.toHaveBeenCalled();
    expect(h.post).not.toHaveBeenCalled();
    assertSanitized();
  });

  it("requires the existing seeker secret before any canonical read", async () => {
    const h = fixture();
    const result = await h.run("");
    expect(result.code).toBe(1);
    expect(result.summary.failureCode).toBe("demo_credentials_missing");
    expect(h.read).not.toHaveBeenCalled();
    expect(h.launch).not.toHaveBeenCalled();
    assertSanitized();
  });

  it("rejects an invalid optional admin secret before reads or browser launch", async () => {
    const h = fixture();
    const result = await h.run(SECRET, "admin\nbreak");
    expect(result.code).toBe(1);
    expect(result.summary.failureCode).toBe("admin_credentials_invalid");
    expect(h.launch).not.toHaveBeenCalled();
    assertSanitized();
  });

  it("fails closed before browser or sign-in when either release identity is unreadable", async () => {
    const h = fixture({ healthStatus: 503 });
    const result = await h.run();
    expect(result.code).toBe(1);
    expect(result.summary.failureCode).toBe("release_unavailable");
    expect(h.launch).not.toHaveBeenCalled();
    expect(h.post).not.toHaveBeenCalled();
    assertSanitized();
  });

  it.each([
    { authStatus: 401, code: "sign_in_rejected" },
    { authThrows: true, code: "sign_in_request_failed" },
    { email: "other-private@example.test", code: "identity_unverified" },
  ])("never opens a page or retries after $code", async ({ code, ...options }) => {
    const h = fixture({ authStatus: 200, ...options });
    const result = await h.run();
    expect(result.code).toBe(1);
    expect(result.summary.failureCode).toBe(code);
    expect(h.post).toHaveBeenCalledTimes(1);
    expect(h.post).toHaveBeenCalledWith(`${ORIGIN}/api/auth/reviewer/sign-in`, expect.objectContaining({ data: { email: SEEKER_EMAIL, password: SECRET }, maxRedirects: 0 }));
    for (const call of h.browser.newContext.mock.calls) expect(call).toBeTruthy();
    expect(h.context.newPage).not.toHaveBeenCalled();
    expect(h.context.close).toHaveBeenCalledTimes(1);
    expect(h.browser.close).toHaveBeenCalledTimes(1);
    assertSanitized();
  });
});
