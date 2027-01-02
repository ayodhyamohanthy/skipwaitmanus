// ADMIN-funnel-sandbox-exclusion (D-712, D-393 (a)): the admin sign-in-code and activation funnels
// count real accounts only. Auth events written for the two fixed D-393 sandbox accounts are excluded
// by actor id, hashed email key or masked email, so an event written before the account row exists is
// still excluded.
import { describe, expect, it } from "vitest";
import { buildActivationFunnel, type ActivationFunnelAuthEventRow } from "../shared/activationFunnel";
import { QA_FIXTURE_EMAILS, SANDBOX_REFERRER_EMAIL, SANDBOX_SEEKER_EMAIL } from "../shared/sandboxRequests";
import { authEmailKey, maskEmail } from "./authEvents";
import {
  buildSandboxFunnelFilter,
  isSandboxFunnelAuthEvent,
  withoutSandboxAuthEvents,
  type SandboxFunnelFilter,
} from "./funnelSandboxExclusion";
import { buildSignInCodeFunnel } from "./signInCodeFunnel";
import type { SignInCodeRow } from "../shared/signInCodeFunnel";

const NOW = Date.parse("2026-12-19T00:00:00.000Z");
const DAY = 86_400_000;
const at = (daysAgo: number) => new Date(NOW - daysAgo * DAY).toISOString();
const SECRET = "test-funnel-secret";
const SEEKER_KEY = authEmailKey(SANDBOX_SEEKER_EMAIL, SECRET);
const REFERRER_KEY = authEmailKey(SANDBOX_REFERRER_EMAIL, SECRET);
const SEEKER_MASK = maskEmail(SANDBOX_SEEKER_EMAIL)!;
const REFERRER_MASK = maskEmail(SANDBOX_REFERRER_EMAIL)!;
// QA-FIXTURE-count-exclusion (2 Jan 2027): the filter names every fixed reviewer identity, not only the two
// D-393 sandbox accounts, so a fixture sign-in cannot be counted as a real person.
const ALL_FIXTURE_KEYS = QA_FIXTURE_EMAILS.map(email => authEmailKey(email, SECRET));
// Deduped, because two of the six fixed addresses mask to the same string (seeker, stale and suspended all
// begin with "s") and the builder returns unique masks. Compared without the dedupe the expectation would ask
// for a repeat the filter never produces.
const ALL_FIXTURE_MASKS = Array.from(new Set(QA_FIXTURE_EMAILS.map(email => maskEmail(email)!).filter(Boolean)));

const filter = (over: Partial<SandboxFunnelFilter> = {}): SandboxFunnelFilter => ({
  userIds: [7, 9], emailKeys: [SEEKER_KEY, REFERRER_KEY], maskedEmails: [SEEKER_MASK, REFERRER_MASK], ...over,
});

describe("buildSandboxFunnelFilter (D-712)", () => {
  it("selects every fixed reviewer identity id and omits a real user", () => {
    const built = buildSandboxFunnelFilter([
      { id: 7, email: SANDBOX_SEEKER_EMAIL },
      { id: 9, email: SANDBOX_REFERRER_EMAIL },
      { id: 11, email: "real@acme.example" },
    ], SECRET);
    expect(built.userIds).toEqual([7, 9]);
    expect(built.emailKeys).toEqual(ALL_FIXTURE_KEYS);
    expect(built.maskedEmails).toEqual(ALL_FIXTURE_MASKS);
  });

  it("includes every fixed email key and masked email even when no user row exists", () => {
    const built = buildSandboxFunnelFilter([], SECRET);
    expect(built.userIds).toEqual([]);
    expect(built.emailKeys).toEqual(ALL_FIXTURE_KEYS);
    expect(built.maskedEmails).toEqual(ALL_FIXTURE_MASKS);
    const noSecret = buildSandboxFunnelFilter([], "");
    expect(noSecret.emailKeys).toEqual([]);
    expect(noSecret.maskedEmails).toEqual(ALL_FIXTURE_MASKS);
  });
});

describe("isSandboxFunnelAuthEvent and withoutSandboxAuthEvents (D-712)", () => {
  it("excludes sandbox events by actorUserId, emailKey and maskedEmail fallback", () => {
    const f = filter();
    expect(isSandboxFunnelAuthEvent({ actorUserId: 7, metadata: null }, f)).toBe(true);
    expect(isSandboxFunnelAuthEvent({ actorUserId: 9, metadata: "{}" }, f)).toBe(true);
    expect(isSandboxFunnelAuthEvent({ actorUserId: null, metadata: JSON.stringify({ emailKey: SEEKER_KEY }) }, f)).toBe(true);
    expect(isSandboxFunnelAuthEvent({ actorUserId: null, metadata: JSON.stringify({ emailKey: REFERRER_KEY }) }, f)).toBe(true);
    expect(isSandboxFunnelAuthEvent({ actorUserId: null, metadata: JSON.stringify({ maskedEmail: SEEKER_MASK }) }, f)).toBe(true);
    expect(isSandboxFunnelAuthEvent({ actorUserId: null, metadata: JSON.stringify({ maskedEmail: REFERRER_MASK }) }, f)).toBe(true);
  });

  it("keeps a real event with another id/key, null metadata and malformed JSON", () => {
    const f = filter();
    expect(isSandboxFunnelAuthEvent({ actorUserId: 11, metadata: JSON.stringify({ emailKey: authEmailKey("real@acme.example", SECRET) }) }, f)).toBe(false);
    expect(isSandboxFunnelAuthEvent({ actorUserId: null, metadata: JSON.stringify({ emailKey: authEmailKey("real@acme.example", SECRET) }) }, f)).toBe(false);
    expect(isSandboxFunnelAuthEvent({ actorUserId: null, metadata: JSON.stringify({ maskedEmail: maskEmail("real@acme.example") }) }, f)).toBe(false);
    expect(isSandboxFunnelAuthEvent({ actorUserId: null, metadata: null }, f)).toBe(false);
    expect(isSandboxFunnelAuthEvent({ actorUserId: 11, metadata: "{not json" }, f)).toBe(false);
    expect(isSandboxFunnelAuthEvent({ actorUserId: null, metadata: "{not json" }, f)).toBe(false);
    expect(isSandboxFunnelAuthEvent({ actorUserId: 7, metadata: "{not json" }, f)).toBe(true);
  });

  it("returns the remaining rows in order", () => {
    const rows = [
      { id: 1, actorUserId: 11, metadata: null },
      { id: 2, actorUserId: 7, metadata: null },
      { id: 3, actorUserId: null, metadata: JSON.stringify({ emailKey: REFERRER_KEY }) },
      { id: 4, actorUserId: 12, metadata: JSON.stringify({ emailKey: authEmailKey("other@acme.example", SECRET) }) },
    ];
    expect(withoutSandboxAuthEvents(rows, filter()).map(row => row.id)).toEqual([1, 4]);
  });
});

describe("the live funnel contamination fixture (D-712)", () => {
  const sandboxFilter = buildSandboxFunnelFilter([
    { id: 7, email: SANDBOX_SEEKER_EMAIL },
    { id: 9, email: SANDBOX_REFERRER_EMAIL },
  ], SECRET);

  const activationAuthEvents: ActivationFunnelAuthEventRow[] = [
    { action: "auth.password_sign_in", outcome: "success", actorUserId: 11, metadata: JSON.stringify({ plane: "seeker" }), createdAt: at(1) },
    { action: "auth.seeker_email_code", outcome: "success", actorUserId: 7, metadata: JSON.stringify({ plane: "seeker", emailKey: SEEKER_KEY }), createdAt: at(1) },
    { action: "auth.work_email_code_verified", outcome: "success", actorUserId: 9, metadata: JSON.stringify({ plane: "referrer", emailKey: REFERRER_KEY }), createdAt: at(1) },
  ];
  const codeEvents: SignInCodeRow[] = [
    { action: "auth.work_email_code_sent", outcome: "success", metadata: JSON.stringify({ plane: "referrer", emailKey: authEmailKey("real@acme.example", SECRET) }), createdAt: at(1) },
    { action: "auth.work_email_code_verified", outcome: "success", metadata: JSON.stringify({ plane: "referrer", emailKey: authEmailKey("real@acme.example", SECRET) }), createdAt: at(1) },
    { action: "auth.work_email_code_sent", outcome: "success", metadata: JSON.stringify({ plane: "referrer", emailKey: REFERRER_KEY }), createdAt: at(1) },
    { action: "auth.work_email_code_verified", outcome: "success", metadata: JSON.stringify({ plane: "referrer", emailKey: REFERRER_KEY }), createdAt: at(1) },
  ];

  it("counts the sandbox sign-ins before filtering and only the real ones after", () => {
    const before = buildActivationFunnel({ windowDays: 30, nowMs: NOW, sandboxSeekerId: 7, requests: [], transitions: [], authEvents: activationAuthEvents });
    expect(before.steps.find(step => step.key === "sign_in")?.count).toBe(2);
    const after = buildActivationFunnel({ windowDays: 30, nowMs: NOW, sandboxSeekerId: 7, requests: [], transitions: [], authEvents: withoutSandboxAuthEvents(activationAuthEvents, sandboxFilter) });
    expect(after.steps.find(step => step.key === "sign_in")?.count).toBe(1);
  });

  it("counts the sandbox code sends and verifies before filtering and only the real ones after", () => {
    const before = buildSignInCodeFunnel(codeEvents, NOW);
    expect(before).toMatchObject({ sent: 2, verified: 2, peopleSent: 2, peopleFinished: 2 });
    const after = buildSignInCodeFunnel(withoutSandboxAuthEvents(codeEvents, sandboxFilter), NOW);
    expect(after).toMatchObject({ sent: 1, verified: 1, peopleSent: 1, peopleFinished: 1, completionPct: 100 });
  });
});

// QA-FIXTURE-count-exclusion (2 Jan 2027): the reviewer employer signs in to a real production account row,
// so it must not count as a real employer in the admin funnels either. It is a fixture, not a sandbox account.
describe("QA fixture roster (QA-FIXTURE-count-exclusion)", () => {
  it("excludes the reviewer employer by id and by masked email, and keeps a real employer", () => {
    const employer = "employer@reviewer.skipwait.me";
    const built = buildSandboxFunnelFilter([
      { id: 21, email: employer },
      { id: 22, email: "hiring@realcorp.example" },
    ], SECRET);
    expect(built.userIds).toEqual([21]);
    expect(built.maskedEmails).toContain(maskEmail(employer));
    expect(isSandboxFunnelAuthEvent({ actorUserId: 21 }, built)).toBe(true);
    expect(isSandboxFunnelAuthEvent({ actorUserId: 22 }, built)).toBe(false);
  });
});
