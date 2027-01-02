// D-054 (D-018/D-204 (3)): the aggregate server-side activation funnel contract and builder.
// Counts only: no person, email, request text or per-person row may enter the contract or the response.
import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import {
  ACTIVATION_FUNNEL_STEPS,
  ACTIVATION_SIGN_IN_ACTIONS,
  activationFunnelSchema,
  buildActivationFunnel,
  emptyActivationFunnel,
  DRAWER_COUNTER_STEPS,
  FUNNEL_COUNTER_STEPS,
  funnelVisitWindowStartDay,
  SEEN_REFERRER_ACTIONS,
  VISIT_COUNTER_STEPS,
  type ActivationFunnelAuthEventRow,
  type ActivationFunnelDraftSaveRow,
  type ActivationFunnelRequestRow,
  type ActivationFunnelTransitionRow,
  type ActivationFunnelViewRow,
  type ActivationFunnelVisitRow,
} from "./activationFunnel";
import { registerPrivateReferralRoutes } from "../server/privateReferralRoutes";

const NOW = Date.parse("2026-12-23T00:00:00.000Z");
const DAY = 86_400_000;
const at = (daysAgo: number) => new Date(NOW - daysAgo * DAY).toISOString();

const requestRow = (overrides: Partial<ActivationFunnelRequestRow> & { id: number }): ActivationFunnelRequestRow => ({
  jobSeekerId: 100 + overrides.id,
  status: "pending",
  coverageVisibleAt: null,
  createdAt: at(1),
  ...overrides,
});

const transition = (overrides: Partial<ActivationFunnelTransitionRow> & { referralRequestId: number }): ActivationFunnelTransitionRow => ({
  action: "approve",
  resultingStatus: "approved",
  createdAt: at(1),
  ...overrides,
});

const authEvent = (overrides: Partial<ActivationFunnelAuthEventRow> & { action: string }): ActivationFunnelAuthEventRow => ({
  outcome: "success",
  actorUserId: null,
  metadata: null,
  createdAt: at(1),
  ...overrides,
});

const signIn = (actorUserId: number | null, createdAt: Date | string = at(3)) => authEvent({
  action: "auth.password_sign_in", actorUserId, createdAt,
  metadata: JSON.stringify({ plane: "seeker", maskedEmail: actorUserId === null ? "m***@example.test" : undefined }),
});
const conversion = (signedInAccounts: number, sendingAccounts: number, conversionPct: number | null) =>
  ({ signedInAccounts, sendingAccounts, conversionPct });

describe("activation funnel contract and builder (D-054)", () => {
  it("returns every step in order and marks visit and ask drafted not measured server-side", () => {
    const funnel = emptyActivationFunnel(30, NOW);
    expect(funnel.windowDays).toBe(30);
    expect(funnel.generatedAt).toBe(new Date(NOW).toISOString());
    expect(funnel.steps.map(step => step.key)).toEqual([...ACTIVATION_FUNNEL_STEPS]);
    const byKey = Object.fromEntries(funnel.steps.map(step => [step.key, step]));
    expect(byKey.visit).toMatchObject({ measured: false, count: null, conversionPct: null });
    expect(byKey.ask_drafted).toMatchObject({ measured: false, count: null, conversionPct: null });
    for (const key of ["sign_in", "request_sent", "seen_by_referrer", "accepted", "referred"]) {
      expect(byKey[key]).toMatchObject({ measured: true, count: 0, conversionPct: null });
    }
  });

  it("counts distinct signed-in people, requests, seen, accepted and referred with conversion shares", () => {
    const authEvents: ActivationFunnelAuthEventRow[] = [
      // Five distinct people: two by actorUserId (one repeated), one by emailKey, one by masked email, one anonymous.
      authEvent({ action: "auth.password_sign_in", actorUserId: 1, metadata: JSON.stringify({ plane: "seeker" }) }),
      authEvent({ action: "auth.social_sign_in", actorUserId: 1, metadata: JSON.stringify({ plane: "seeker" }) }),
      authEvent({ action: "auth.passkey_sign_in", actorUserId: 2, metadata: JSON.stringify({ plane: "seeker" }) }),
      authEvent({ action: "auth.seeker_email_code", metadata: JSON.stringify({ emailKey: "email-key-a", plane: "seeker" }) }),
      authEvent({ action: "auth.password_sign_in", metadata: JSON.stringify({ maskedEmail: "b***@acme.test", plane: "seeker" }) }),
      authEvent({ action: "auth.password_sign_up", metadata: null }),
      // Not sign-ins: a code send, a failed attempt, an admin sign-in and a sign-out.
      authEvent({ action: "auth.seeker_email_code", metadata: JSON.stringify({ reason: "check_email", emailKey: "email-key-a" }) }),
      authEvent({ action: "auth.password_sign_in", outcome: "failure", actorUserId: 9 }),
      authEvent({ action: "auth.admin_sign_in", actorUserId: 10 }),
      authEvent({ action: "auth.sign_out", actorUserId: 1 }),
    ];
    const requests: ActivationFunnelRequestRow[] = [
      requestRow({ id: 1, status: "approved", coverageVisibleAt: at(1) }),
      requestRow({ id: 2, status: "intro_made", coverageVisibleAt: at(1) }),
      requestRow({ id: 3, status: "pending", coverageVisibleAt: at(1) }),
      requestRow({ id: 4, status: "declined", coverageVisibleAt: null }),
    ];
    const transitions: ActivationFunnelTransitionRow[] = [
      transition({ referralRequestId: 1, action: "approve", resultingStatus: "approved" }),
      transition({ referralRequestId: 2, action: "progress", resultingStatus: "intro_made" }),
    ];
    const funnel = buildActivationFunnel({ nowMs: NOW, windowDays: 30, requests, transitions, authEvents, viewedRequestIds: [1, 2, 3] });
    const byKey = Object.fromEntries(funnel.steps.map(step => [step.key, step]));
    expect(byKey.sign_in).toMatchObject({ measured: true, count: 5, conversionPct: null });
    expect(byKey.request_sent).toMatchObject({ measured: true, count: 4, conversionPct: null });
    expect(funnel.requestConversion).toEqual(conversion(2, 0, 0));
    expect(byKey.seen_by_referrer).toMatchObject({ measured: true, count: 3, conversionPct: 75 });
    expect(byKey.accepted).toMatchObject({ measured: true, count: 2, conversionPct: 67 });
    expect(byKey.referred).toMatchObject({ measured: true, count: 1, conversionPct: 50 });
    expect(byKey.visit).toMatchObject({ measured: false, count: null, conversionPct: null });
    expect(byKey.ask_drafted).toMatchObject({ measured: false, count: null, conversionPct: null });
  });

  it("excludes the sandbox seeker's requests from every request step (D-393)", () => {
    const requests: ActivationFunnelRequestRow[] = [
      requestRow({ id: 1, jobSeekerId: 77, status: "approved", coverageVisibleAt: at(1) }),
      requestRow({ id: 2, jobSeekerId: 88, status: "approved", coverageVisibleAt: at(1) }),
    ];
    const transitions: ActivationFunnelTransitionRow[] = [
      transition({ referralRequestId: 1, action: "progress", resultingStatus: "intro_made" }),
      transition({ referralRequestId: 2, action: "progress", resultingStatus: "intro_made" }),
    ];
    const funnel = buildActivationFunnel({ nowMs: NOW, windowDays: 30, sandboxSeekerId: 77, requests, transitions, authEvents: [signIn(88)], viewedRequestIds: [1, 2] });
    expect(funnel.requestConversion).toEqual(conversion(1, 1, 100));
    const byKey = Object.fromEntries(funnel.steps.map(step => [step.key, step]));
    expect(byKey.request_sent.count).toBe(1);
    expect(byKey.seen_by_referrer.count).toBe(1);
    expect(byKey.accepted.count).toBe(1);
    expect(byKey.referred.count).toBe(1);
  });

  it("counts only rows inside the window and uses the baseline's referred definition", () => {
    const requests: ActivationFunnelRequestRow[] = [
      requestRow({ id: 1, createdAt: at(40), status: "approved", coverageVisibleAt: at(39) }),
      requestRow({ id: 2, createdAt: at(1), status: "interview", coverageVisibleAt: at(1) }),
      requestRow({ id: 3, createdAt: at(1), status: "approved", coverageVisibleAt: at(1) }),
    ];
    const transitions: ActivationFunnelTransitionRow[] = [
      // Outside the window: ignored.
      transition({ referralRequestId: 1, action: "progress", resultingStatus: "intro_made", createdAt: at(39) }),
      // Seeker confirmation also marks Referred (same definition as the baseline).
      transition({ referralRequestId: 2, action: "seeker_confirmed_referred", resultingStatus: "intro_made", createdAt: at(1) }),
      // A progress update that is not intro_made is not Referred.
      transition({ referralRequestId: 3, action: "progress", resultingStatus: "interview", createdAt: at(1) }),
    ];
    const authEvents: ActivationFunnelAuthEventRow[] = [
      authEvent({ action: "auth.password_sign_in", actorUserId: 1, metadata: JSON.stringify({ plane: "seeker" }), createdAt: at(40) }),
      authEvent({ action: "auth.password_sign_in", actorUserId: 2, metadata: JSON.stringify({ plane: "seeker" }), createdAt: at(1) }),
    ];
    const funnel = buildActivationFunnel({ nowMs: NOW, windowDays: 30, requests, transitions, authEvents, viewedRequestIds: [1, 2, 3] });
    const byKey = Object.fromEntries(funnel.steps.map(step => [step.key, step]));
    expect(byKey.sign_in.count).toBe(1);
    expect(byKey.request_sent.count).toBe(2);
    expect(byKey.seen_by_referrer.count).toBe(2);
    expect(byKey.accepted.count).toBe(2);
    expect(byKey.referred.count).toBe(1);
  });

  it("counts an approve or review transition as accepted even when the current status moved on", () => {
    const requests: ActivationFunnelRequestRow[] = [
      requestRow({ id: 1, status: "declined", coverageVisibleAt: at(1) }),
      requestRow({ id: 2, status: "pending", coverageVisibleAt: at(1) }),
    ];
    const transitions: ActivationFunnelTransitionRow[] = [
      transition({ referralRequestId: 1, action: "approve", resultingStatus: "approved" }),
      transition({ referralRequestId: 2, action: "review", resultingStatus: "approved" }),
    ];
    const funnel = buildActivationFunnel({ nowMs: NOW, windowDays: 30, requests, transitions, authEvents: [] });
    const byKey = Object.fromEntries(funnel.steps.map(step => [step.key, step]));
    expect(byKey.accepted.count).toBe(2);
  });

  it("never merges anonymous sign-in events and exposes the sign-in action list", () => {
    expect(ACTIVATION_SIGN_IN_ACTIONS).toContain("auth.password_sign_in");
    expect(ACTIVATION_SIGN_IN_ACTIONS).not.toContain("auth.admin_sign_in");
    const funnel = buildActivationFunnel({
      nowMs: NOW, windowDays: 30, requests: [], transitions: [],
      authEvents: [
        authEvent({ action: "auth.social_sign_in", metadata: null }),
        authEvent({ action: "auth.social_sign_in", metadata: null }),
      ],
    });
    expect(funnel.steps.find(step => step.key === "sign_in")?.count).toBe(2);
  });

  it("counts only seeker-plane sign-ins and never referrer, admin or reviewer planes (D-644)", () => {
    const funnel = buildActivationFunnel({
      nowMs: NOW, windowDays: 30, requests: [], transitions: [],
      authEvents: [
        // Referrer sign-ins: work-email code, work-email password and referrer passkey.
        authEvent({ action: "auth.work_email_code_verified", actorUserId: 11, metadata: JSON.stringify({ plane: "referrer" }) }),
        authEvent({ action: "auth.password_sign_in", actorUserId: 12, metadata: JSON.stringify({ plane: "referrer" }) }),
        authEvent({ action: "auth.passkey_sign_in", actorUserId: 13, metadata: JSON.stringify({ plane: "referrer" }) }),
        // Admin and reviewer planes never count.
        authEvent({ action: "auth.password_sign_in", actorUserId: 14, metadata: JSON.stringify({ plane: "admin" }) }),
        authEvent({ action: "auth.passkey_sign_in", actorUserId: 15, metadata: JSON.stringify({ plane: "reviewer" }) }),
        // Seeker-plane sign-ins count once per person.
        authEvent({ action: "auth.password_sign_in", actorUserId: 21, metadata: JSON.stringify({ plane: "seeker" }) }),
        authEvent({ action: "auth.social_sign_in", actorUserId: 21, metadata: JSON.stringify({ plane: "seeker" }) }),
        authEvent({ action: "auth.seeker_email_code", metadata: JSON.stringify({ plane: "seeker", emailKey: "email-key-b" }) }),
        authEvent({ action: "auth.passkey_sign_in", actorUserId: 22, metadata: JSON.stringify({ plane: "seeker" }) }),
      ],
    });
    expect(funnel.steps.find(step => step.key === "sign_in")?.count).toBe(3);
  });

  it("does not let referrer sign-ins dilute the seeker sign-in to request-sent conversion (D-644)", () => {
    const authEvents: ActivationFunnelAuthEventRow[] = [
      ...Array.from({ length: 10 }, (_, i) => authEvent({ action: "auth.password_sign_in", actorUserId: 100 + i, metadata: JSON.stringify({ plane: "seeker" }) })),
      ...Array.from({ length: 10 }, (_, i) => authEvent({ action: "auth.work_email_code_verified", actorUserId: 200 + i, metadata: JSON.stringify({ plane: "referrer" }) })),
    ];
    const requests = Array.from({ length: 5 }, (_, i) => requestRow({ id: i + 1 }));
    const funnel = buildActivationFunnel({ nowMs: NOW, windowDays: 30, requests, transitions: [], authEvents });
    const byKey = Object.fromEntries(funnel.steps.map(step => [step.key, step]));
    expect(byKey.sign_in.count).toBe(10);
    expect(byKey.request_sent).toMatchObject({ count: 5, conversionPct: null });
    expect(funnel.requestConversion).toEqual(conversion(10, 5, 50));
  });

  it("counts legacy no-plane events only when the action is seeker-only by construction (D-644)", () => {
    const funnel = buildActivationFunnel({
      nowMs: NOW, windowDays: 30, requests: [], transitions: [],
      authEvents: [
        authEvent({ action: "auth.social_sign_in", actorUserId: 31 }),
        authEvent({ action: "auth.seeker_email_code", metadata: JSON.stringify({ emailKey: "email-key-c" }) }),
        authEvent({ action: "auth.password_sign_up", actorUserId: 32 }),
        // Never counted without a plane: work-email code is referrer-only; password/passkey are shared by both planes.
        authEvent({ action: "auth.work_email_code_verified", actorUserId: 33 }),
        authEvent({ action: "auth.password_sign_in", actorUserId: 34 }),
        authEvent({ action: "auth.passkey_sign_in", actorUserId: 35 }),
        // A legacy seeker email code send is still not a sign-in.
        authEvent({ action: "auth.seeker_email_code", metadata: JSON.stringify({ reason: "check_email", emailKey: "email-key-c" }) }),
      ],
    });
    expect(funnel.steps.find(step => step.key === "sign_in")?.count).toBe(3);
    expect(funnel.requestConversion).toEqual(conversion(2, 0, 0));
  });
});

describe("observed account conversion (D-1154)", () => {
  it.each([
    { actors: [1], senders: [1, 1], expected: conversion(1, 1, 100) },
    { actors: [1, 2], senders: [1, 1], expected: conversion(2, 1, 50) },
    { actors: [1, 2], senders: [3, 4], expected: conversion(2, 0, 0) },
    { actors: [1, 2], senders: [1, 2], expected: conversion(2, 2, 100) },
    { actors: [1], senders: [], expected: conversion(1, 0, 0) },
    { actors: [null], senders: [1], expected: conversion(0, 0, null) },
  ])("matches $actors to $senders without dividing different units", ({ actors, senders, expected }) => {
    const afterSend = (hours: number) => new Date(NOW - 2 * DAY + hours * 3_600_000);
    const funnel = buildActivationFunnel({
      nowMs: NOW, windowDays: 30, authEvents: actors.map(id => signIn(id)),
      viewedRequestIds: senders.map((_, i) => i + 1),
      visitCounts: [{ day: at(4), step: "landing_link_valid", source: "search", device: "mobile", count: 1 }],
      requests: senders.map((jobSeekerId, i) => requestRow({
        id: i + 1, jobSeekerId, companyDomain: `company${i}.test`, createdAt: at(2), coverageVisibleAt: afterSend(1),
        role: "user", userSuspended: false, personSuspended: false,
      })),
      transitions: senders.length ? [
        transition({ referralRequestId: 1, action: "claim", resultingStatus: "pending", createdAt: afterSend(2) }),
        transition({ referralRequestId: 1, action: "review", createdAt: afterSend(3) }),
        transition({ referralRequestId: 1, action: "progress", resultingStatus: "intro_made", createdAt: afterSend(4) }),
      ] : [],
    });
    expect(activationFunnelSchema.parse(funnel).requestConversion).toEqual(expected);
    const byKey = Object.fromEntries(funnel.steps.map(step => [step.key, step]));
    expect(byKey.visit.count).toBe(1);
    expect(byKey.sign_in).toMatchObject({ count: actors.length, conversionPct: null });
    expect(byKey.request_sent).toMatchObject({ count: senders.length, conversionPct: null });
    expect(byKey.seen_by_referrer.count).toBe(senders.length);
    expect(byKey.accepted.count).toBe(senders.length ? 1 : 0);
    expect(byKey.referred.count).toBe(senders.length ? 1 : 0);
  });

  it("uses the earliest qualifying sign-in and any later send, regardless of order", () => {
    const authEvents = [signIn(1, at(1)), signIn(2), signIn(1), signIn(3)];
    const requests = [
      requestRow({ id: 1, jobSeekerId: 1, createdAt: at(4) }),
      requestRow({ id: 2, jobSeekerId: 2, createdAt: at(4) }), // earlier only
      requestRow({ id: 3, jobSeekerId: 3, createdAt: at(3) }), // tie
      requestRow({ id: 4, jobSeekerId: 1, createdAt: at(2) }), // between sign-ins
    ];
    for (const rows of [{ authEvents, requests }, { authEvents: authEvents.toReversed(), requests: requests.toReversed() }]) {
      const funnel = buildActivationFunnel({ nowMs: NOW, transitions: [], ...rows });
      expect(funnel.requestConversion).toEqual(conversion(3, 2, 67));
    }
  });

  it("includes both exact window edges but nothing a millisecond beyond them", () => {
    const before = new Date(NOW - 30 * DAY - 1);
    const after = new Date(NOW + 1);
    const funnel = buildActivationFunnel({
      nowMs: NOW, windowDays: 30, transitions: [],
      authEvents: [signIn(1, at(30)), signIn(2, at(0)), signIn(3, before), signIn(4, after), signIn(5)],
      requests: [at(30), at(0), at(1), before, after].map((createdAt, i) => requestRow({ id: i + 1, jobSeekerId: i + 1, createdAt })),
    });
    expect(funnel.requestConversion).toEqual(conversion(3, 2, 67));
    expect(funnel.steps.find(step => step.key === "request_sent")?.count).toBe(3);
  });

  it("never links invalid IDs, unlinked metadata, failed attempts or code sends", () => {
    const invalid = [0, -1, 1.5, NaN];
    const metadata = JSON.stringify({ plane: "seeker", emailKey: "shared-key", maskedEmail: "m***@example.test" });
    const funnel = buildActivationFunnel({
      nowMs: NOW, transitions: [],
      authEvents: [
        ...invalid.map(id => signIn(id)), { ...signIn(1), outcome: "failure" },
        authEvent({ action: "auth.seeker_email_code", actorUserId: 2, metadata: JSON.stringify({ reason: "check_email" }) }),
        { ...signIn(null), metadata }, { ...signIn(3, at(1)), metadata },
      ],
      requests: [...invalid, 1, 2, 3].map((jobSeekerId, i) => requestRow({ id: i + 1, jobSeekerId, createdAt: at(2) })),
    });
    expect(funnel.requestConversion).toEqual(conversion(1, 0, 0));
  });

  it("rounds 29 of 200 up to 15%, multiplying before dividing", () => {
    const funnel = buildActivationFunnel({
      nowMs: NOW, transitions: [], authEvents: Array.from({ length: 200 }, (_, i) => signIn(i + 1)),
      requests: Array.from({ length: 29 }, (_, i) => requestRow({ id: i + 1, jobSeekerId: i + 1 })),
    });
    expect(activationFunnelSchema.parse(funnel).requestConversion).toEqual(conversion(200, 29, 15));
    expect(activationFunnelSchema.safeParse({ ...funnel, requestConversion: conversion(200, 29, 14) }).success).toBe(false);
  });
});

describe("requestConversion wire contract (D-1154)", () => {
  const raw = buildActivationFunnel({ nowMs: NOW, authEvents: [signIn(1), signIn(2)], requests: [requestRow({ id: 1, jobSeekerId: 1 })], transitions: [] });
  const valid = conversion(2, 1, 50);

  it.each([
    null, {}, { ...valid, actorUserId: 1 }, { ...valid, signedInAccounts: "2" },
    conversion(-1, 0, 0), conversion(2, -1, -50), conversion(1.5, 1, 67), conversion(2, 0.5, 25),
    conversion(0, 1, null), conversion(0, 0, 0), conversion(2, 0, null), conversion(2, 1, 49),
    conversion(2, 1, 50.5), conversion(1, 1, 101), conversion(3, 1, 33), conversion(2, 2, 100),
  ])("rejects malformed or contradictory aggregate %j", requestConversion => {
    expect(activationFunnelSchema.safeParse({ ...raw, requestConversion }).success).toBe(false);
  });

  it.each(["sign_in", "request_sent"])("requires a known %s count even for an empty cohort", key => {
    for (const steps of [raw.steps.filter(step => step.key !== key), raw.steps.map(step => step.key === key ? { ...step, count: null } : step)]) {
      expect(activationFunnelSchema.safeParse({ ...raw, steps, requestConversion: conversion(0, 0, null) }).success).toBe(false);
    }
  });

  it("preserves a strict aggregate while accepting earlier replies without it", () => {
    const current = { ...raw, requestConversion: valid };
    expect(activationFunnelSchema.parse(current)).toEqual(current);
    const legacy = { windowDays: 30, generatedAt: at(0), steps: raw.steps.map(step => step.key === "sign_in" ? { ...step, conversionPct: 200 } : step) };
    expect(activationFunnelSchema.parse(legacy)).toEqual(legacy);
  });
});

describe("activation funnel real-ask scope (D-807)", () => {
  const operator = ["skipwait.me", "reviewer.skipwait.me"];
  const ask = (id: number, overrides: Partial<ActivationFunnelRequestRow> = {}): ActivationFunnelRequestRow => requestRow({
    id,
    companyDomain: "acme.com",
    role: "user",
    userSuspended: false,
    personSuspended: false,
    ...overrides,
  });

  it("counts only the real request beside admin, suspended and operator-domain requests", () => {
    const requests: ActivationFunnelRequestRow[] = [
      ask(1, { status: "approved", coverageVisibleAt: at(1) }),
      ask(2, { role: "admin", status: "approved", coverageVisibleAt: at(1) }),
      ask(3, { userSuspended: true, status: "approved", coverageVisibleAt: at(1) }),
      ask(4, { personSuspended: true, status: "approved", coverageVisibleAt: at(1) }),
      ask(5, { companyDomain: "skipwait.me", status: "approved", coverageVisibleAt: at(1) }),
    ];
    const transitions: ActivationFunnelTransitionRow[] = [
      transition({ referralRequestId: 1, action: "progress", resultingStatus: "intro_made" }),
      transition({ referralRequestId: 2, action: "approve", resultingStatus: "approved" }),
      transition({ referralRequestId: 2, action: "progress", resultingStatus: "intro_made" }),
      transition({ referralRequestId: 3, action: "approve", resultingStatus: "approved" }),
      transition({ referralRequestId: 4, action: "approve", resultingStatus: "approved" }),
      transition({ referralRequestId: 5, action: "approve", resultingStatus: "approved" }),
    ];
    const authEvents = requests.map(row => signIn(row.jobSeekerId));
    const funnel = buildActivationFunnel({ nowMs: NOW, windowDays: 30, operatorDomains: operator, requests, transitions, authEvents, viewedRequestIds: [1, 2, 3, 4, 5] });
    expect(funnel.requestConversion).toEqual(conversion(5, 1, 20));
    const byKey = Object.fromEntries(funnel.steps.map(step => [step.key, step]));
    expect(byKey.request_sent.count).toBe(1);
    expect(byKey.seen_by_referrer.count).toBe(1);
    expect(byKey.accepted.count).toBe(1);
    expect(byKey.referred.count).toBe(1);
  });

  it("keeps the real request's accepted and referred transitions and ignores excluded ids", () => {
    const requests: ActivationFunnelRequestRow[] = [
      ask(1, { status: "pending", coverageVisibleAt: at(1) }),
      ask(2, { role: "admin", status: "pending", coverageVisibleAt: at(1) }),
      ask(3, { companyDomain: "reviewer.skipwait.me", status: "pending", coverageVisibleAt: at(1) }),
    ];
    const transitions: ActivationFunnelTransitionRow[] = [
      transition({ referralRequestId: 1, action: "approve", resultingStatus: "approved" }),
      transition({ referralRequestId: 1, action: "progress", resultingStatus: "intro_made" }),
      transition({ referralRequestId: 2, action: "approve", resultingStatus: "approved" }),
      transition({ referralRequestId: 2, action: "progress", resultingStatus: "intro_made" }),
      transition({ referralRequestId: 3, action: "approve", resultingStatus: "approved" }),
      transition({ referralRequestId: 3, action: "progress", resultingStatus: "intro_made" }),
    ];
    const funnel = buildActivationFunnel({ nowMs: NOW, windowDays: 30, operatorDomains: operator, requests, transitions, authEvents: [] });
    const byKey = Object.fromEntries(funnel.steps.map(step => [step.key, step]));
    expect(byKey.request_sent.count).toBe(1);
    expect(byKey.seen_by_referrer.count).toBe(1);
    expect(byKey.accepted.count).toBe(1);
    expect(byKey.referred.count).toBe(1);
  });

  it("keeps calls without operator domains valid and counts rows without the new fields", () => {
    const funnel = buildActivationFunnel({ nowMs: NOW, windowDays: 30, requests: [requestRow({ id: 1 })], transitions: [], authEvents: [] });
    expect(funnel.steps.find(step => step.key === "request_sent")?.count).toBe(1);
  });
});

describe("activation funnel sign-in account scope (ADMIN-activation-signin-scope, D-1000000000)", () => {
  const scopedSignIn = (actorUserId: number, overrides: Partial<ActivationFunnelAuthEventRow> = {}): ActivationFunnelAuthEventRow => authEvent({
    action: "auth.password_sign_in",
    actorUserId,
    createdAt: at(3),
    metadata: JSON.stringify({ plane: "seeker" }),
    role: "job_seeker",
    userSuspended: false,
    personSuspended: false,
    ...overrides,
  });

  it("excludes admin-role, suspended-user and suspended-person seeker-plane sign-ins from sign_in and conversion", () => {
    const authEvents: ActivationFunnelAuthEventRow[] = [
      scopedSignIn(5, { role: "admin" }),
      scopedSignIn(6, { userSuspended: true }),
      scopedSignIn(7, { personSuspended: true }),
      scopedSignIn(8),
    ];
    const requests: ActivationFunnelRequestRow[] = [requestRow({ id: 1, jobSeekerId: 8, createdAt: at(1) })];
    const funnel = buildActivationFunnel({ nowMs: NOW, windowDays: 30, requests, transitions: [], authEvents });
    const byKey = Object.fromEntries(funnel.steps.map(step => [step.key, step]));
    expect(byKey.sign_in.count).toBe(1);
    expect(funnel.requestConversion).toEqual(conversion(1, 1, 100));
  });

  it("still counts normal seeker and anonymous sign-ins and still ignores referrer-plane events", () => {
    const funnel = buildActivationFunnel({
      nowMs: NOW, windowDays: 30, requests: [], transitions: [],
      authEvents: [
        scopedSignIn(21),
        authEvent({ action: "auth.password_sign_in", actorUserId: null, metadata: JSON.stringify({ plane: "seeker", maskedEmail: "a***@example.test" }) }),
        scopedSignIn(22, { metadata: JSON.stringify({ plane: "referrer" }) }),
        scopedSignIn(23, { metadata: JSON.stringify({ plane: "admin" }) }),
      ],
    });
    expect(funnel.steps.find(step => step.key === "sign_in")?.count).toBe(2);
    expect(funnel.requestConversion).toEqual(conversion(1, 0, 0));
  });

  it("keeps legacy seeker-only sign-ins without joined scope fields", () => {
    const funnel = buildActivationFunnel({
      nowMs: NOW, windowDays: 30, requests: [], transitions: [],
      authEvents: [authEvent({ action: "auth.social_sign_in", actorUserId: 31, createdAt: at(2) })],
    });
    expect(funnel.steps.find(step => step.key === "sign_in")?.count).toBe(1);
    expect(funnel.requestConversion).toEqual(conversion(1, 0, 0));
  });
});

describe("activation funnel operator-email account scope (ADMIN-activation-operator-email-scope, D-40000000000)", () => {
  const operator = ["skipwait.me", "reviewer.skipwait.me"];
  const scopedAsk = (id: number, jobSeekerId: number, email: string | null): ActivationFunnelRequestRow => requestRow({
    id, jobSeekerId, companyDomain: "acme.com", role: "user", userSuspended: false, personSuspended: false,
    status: "pending", coverageVisibleAt: at(1), createdAt: at(2), email,
  });
  const scopedSignIn = (actorUserId: number, email: string | null): ActivationFunnelAuthEventRow => authEvent({
    action: "auth.password_sign_in", actorUserId, createdAt: at(3),
    metadata: JSON.stringify({ plane: "seeker" }),
    role: "job_seeker", userSuspended: false, personSuspended: false, email,
  });
  const scopedDraft = (actorUserId: number, email: string | null): ActivationFunnelDraftSaveRow => ({
    actorUserId, createdAt: at(1), role: "job_seeker", userSuspended: false, personSuspended: false, email,
  });

  it("excludes operator-domain seeker requests, sign-ins and drafts while the market seeker counts", () => {
    const requests: ActivationFunnelRequestRow[] = [
      scopedAsk(1, 101, "seeker@acme.com"),
      scopedAsk(2, 102, "ops@skipwait.me"),
      scopedAsk(3, 103, "qa@reviewer.skipwait.me"),
      scopedAsk(4, 104, "dev@sub.skipwait.me"),
    ];
    const authEvents: ActivationFunnelAuthEventRow[] = [
      scopedSignIn(101, "seeker@acme.com"),
      scopedSignIn(102, "ops@skipwait.me"),
      scopedSignIn(103, "qa@reviewer.skipwait.me"),
      scopedSignIn(104, "dev@sub.skipwait.me"),
    ];
    const draftSaves: ActivationFunnelDraftSaveRow[] = [
      scopedDraft(101, "seeker@acme.com"),
      scopedDraft(102, "ops@skipwait.me"),
      scopedDraft(103, "qa@reviewer.skipwait.me"),
    ];
    const funnel = buildActivationFunnel({ nowMs: NOW, windowDays: 30, operatorDomains: operator, requests, transitions: [], authEvents, draftSaves, viewedRequestIds: [] });
    const byKey = Object.fromEntries(funnel.steps.map(step => [step.key, step]));
    expect(byKey.sign_in.count).toBe(1);
    expect(byKey.request_sent.count).toBe(1);
    expect(byKey.ask_drafted.count).toBe(1);
    expect(funnel.requestConversion).toEqual(conversion(1, 1, 100));
  });

  it("keeps counting rows without the email field (older callers) and lookalike or malformed emails", () => {
    const requests: ActivationFunnelRequestRow[] = [
      requestRow({ id: 1, jobSeekerId: 201, companyDomain: "acme.com", role: "user", userSuspended: false, personSuspended: false }),
      scopedAsk(2, 202, "seeker@acme.com"),
      scopedAsk(3, 203, "seeker@notskipwait.me"),
      scopedAsk(4, 204, null),
      scopedAsk(5, 205, "skipwait.me"),
      scopedAsk(6, 206, "ops@"),
    ];
    const authEvents: ActivationFunnelAuthEventRow[] = [
      authEvent({ action: "auth.password_sign_in", actorUserId: 201, createdAt: at(3), metadata: JSON.stringify({ plane: "seeker" }) }),
      scopedSignIn(202, "seeker@acme.com"),
      scopedSignIn(203, "seeker@notskipwait.me"),
      scopedSignIn(204, null),
      scopedSignIn(205, "skipwait.me"),
      scopedSignIn(206, "ops@"),
    ];
    const funnel = buildActivationFunnel({ nowMs: NOW, windowDays: 30, operatorDomains: operator, requests, transitions: [], authEvents });
    const byKey = Object.fromEntries(funnel.steps.map(step => [step.key, step]));
    expect(byKey.request_sent.count).toBe(6);
    expect(byKey.sign_in.count).toBe(6);
  });
});

describe("admin flow-health activation funnel route (D-054)", () => {
  const app = (deps: Parameters<typeof registerPrivateReferralRoutes>[1]) => {
    const server = express();
    server.use(express.json());
    registerPrivateReferralRoutes(server, deps);
    return server;
  };
  const identities = {
    member: { account: { id: 3, openId: "member", role: "user" as const } },
    admin: { account: { id: 4, openId: "admin", role: "admin" as const } },
  };
  const funnel = buildActivationFunnel({
    nowMs: NOW, windowDays: 30,
    requests: [requestRow({ id: 1, status: "approved", coverageVisibleAt: at(1) })],
    transitions: [transition({ referralRequestId: 1, action: "progress", resultingStatus: "intro_made" })],
    authEvents: [signIn(101)],
    visitCounts: [{ day: new Date(NOW - DAY).toISOString().slice(0, 10), step: "landing_link_valid", source: "search", device: "mobile", count: 2 }],
  });

  it("returns the additive funnel to an administrator only, with no personal fields", async () => {
    const wired = app({
      resolveIdentity: async req => identities[String(req.header("x-test-user")) as keyof typeof identities],
      recordActivity: async () => {},
      getReferralFlowHealth: async () => ({
        funnel: { requestsCreated: 1, requestsClaimed: 1, decisionsRecorded: 1, waitingForCoverage: 0 },
        coverageGaps: [],
        instrumentation: { uploadedDocuments: 0, recordedFailures: 0, moneyRequestsDetected: 0 },
        activationFunnel: funnel,
      }),
    } as Parameters<typeof registerPrivateReferralRoutes>[1]);

    expect((await request(wired).get("/api/admin/flow-health")).status).toBe(403);
    expect((await request(wired).get("/api/admin/flow-health").set("x-test-user", "member")).status).toBe(403);
    const response = await request(wired).get("/api/admin/flow-health").set("x-test-user", "admin");
    expect(response.status).toBe(200);
    expect(response.header["cache-control"]).toBe("private, no-store");
    expect(response.body.health.activationFunnel).toEqual(funnel);
    expect(response.body.health.activationFunnel.requestConversion).toEqual(conversion(1, 1, 100));
    expect(response.body.health.funnel).toEqual({ requestsCreated: 1, requestsClaimed: 1, decisionsRecorded: 1, waitingForCoverage: 0 });
    expect(JSON.stringify(response.body.health.activationFunnel)).not.toMatch(/"id"|userId|actorUserId|email|jobSeekerId|candidateName|personalPitch|requestId|requestText|metadata/i);
  });

  it("keeps the existing response shape when the funnel is absent", async () => {
    const unwired = app({
      resolveIdentity: async req => identities[String(req.header("x-test-user")) as keyof typeof identities],
      recordActivity: async () => {},
    } as Parameters<typeof registerPrivateReferralRoutes>[1]);
    const response = await request(unwired).get("/api/admin/flow-health").set("x-test-user", "admin");
    expect(response.status).toBe(200);
    expect(response.body.health.activationFunnel).toBeNull();
  });
});

describe("activation funnel visit counts by source and device (D-937)", () => {
  const day = (daysAgo: number) => new Date(NOW - daysAgo * DAY).toISOString().slice(0, 10);
  const visit = (overrides: Partial<ActivationFunnelVisitRow> = {}): ActivationFunnelVisitRow => ({
    day: day(1), step: "landing_link_valid", source: "search", device: "mobile", count: 1, ...overrides,
  });

  it("keeps the counter step set closed, and lists the drawer steps the app reports itself", () => {
    // FUNNEL-drawer-open: the set gained the three self-reported steps; it stays a closed set, and
    // every label in it is a label the server validates before a row is written.
    expect([...FUNNEL_COUNTER_STEPS]).toEqual([
      "landing_link_valid", "ask_link_valid", "search_executed", "ask_drawer_opened", "ask_drafted_from_search", "demand_saved",
    ]);
  });

  it("marks visit measured with the total and source/device breakdown, and keeps ask drafted not measured", () => {
    const funnel = buildActivationFunnel({
      nowMs: NOW, windowDays: 30, requests: [], transitions: [],
      authEvents: [authEvent({ action: "auth.password_sign_in", actorUserId: 1, metadata: JSON.stringify({ plane: "seeker" }) })],
      visitCounts: [
        visit({ step: "landing_link_valid", source: "search", device: "mobile", count: 4 }),
        visit({ step: "landing_link_valid", source: "search", device: "mobile", count: 1 }),
        visit({ step: "ask_link_valid", source: "direct", device: "desktop", count: 2 }),
      ],
    });
    const byKey = Object.fromEntries(funnel.steps.map(step => [step.key, step]));
    expect(byKey.visit).toMatchObject({ measured: true, count: 7, conversionPct: null, label: "Valid job-link previews" });
    expect(byKey.sign_in).toMatchObject({ measured: true, count: 1, conversionPct: null });
    expect(funnel.requestConversion).toEqual(conversion(1, 0, 0));
    expect(byKey.ask_drafted).toMatchObject({ measured: false, count: null, conversionPct: null });
    expect(funnel.visitCounts).toEqual({
      total: 7,
      bySource: [{ source: "direct", count: 2 }, { source: "search", count: 5 }],
      byDevice: [{ device: "desktop", count: 2 }, { device: "mobile", count: 5 }],
    });
  });

  it("keeps visit not measured when the counts are absent or null rather than inventing zero", () => {
    for (const visitCounts of [undefined, null]) {
      const funnel = buildActivationFunnel({ nowMs: NOW, windowDays: 30, requests: [], transitions: [], authEvents: [], visitCounts });
      expect(funnel.steps.find(step => step.key === "visit")).toMatchObject({ measured: false, count: null, conversionPct: null });
      expect(funnel.visitCounts).toBeNull();
    }
  });

  it("counts an empty visit read as measured zero, distinct from not measured", () => {
    const funnel = buildActivationFunnel({ nowMs: NOW, windowDays: 30, requests: [], transitions: [], authEvents: [], visitCounts: [] });
    expect(funnel.steps.find(step => step.key === "visit")).toMatchObject({ measured: true, count: 0, conversionPct: null });
    expect(funnel.visitCounts).toEqual({ total: 0, bySource: [], byDevice: [] });
  });

  it("ignores invalid labels, non-positive counts and days outside the window", () => {
    const funnel = buildActivationFunnel({
      nowMs: NOW, windowDays: 30, requests: [], transitions: [], authEvents: [],
      visitCounts: [
        visit({ step: "landing_link_valid", source: "search", device: "mobile", count: 3 }),
        visit({ step: "not_a_step", source: "search", device: "mobile", count: 50 }),
        visit({ step: "landing_link_valid", source: "carrier_pigeon", device: "mobile", count: 50 }),
        visit({ step: "landing_link_valid", source: "search", device: "toaster", count: 50 }),
        visit({ step: "landing_link_valid", source: "search", device: "mobile", count: 0 }),
        visit({ step: "landing_link_valid", source: "search", device: "mobile", count: 50, day: day(40) }),
      ],
    });
    expect(funnel.visitCounts).toEqual({ total: 3, bySource: [{ source: "search", count: 3 }], byDevice: [{ device: "mobile", count: 3 }] });
  });

  it("excludes the partial UTC boundary day when the window starts mid-day (D-1495)", () => {
    const nowMs = Date.parse("2026-12-28T18:00:00.000Z");
    const funnel = buildActivationFunnel({
      nowMs, windowDays: 30, requests: [], transitions: [], authEvents: [],
      visitCounts: [
        visit({ day: "2026-11-28", count: 100 }),
        visit({ day: "2026-11-29", count: 5 }),
        visit({ day: "2026-12-28", count: 1 }),
      ],
    });
    expect(funnel.steps.find(step => step.key === "visit")).toMatchObject({ measured: true, count: 6 });
    expect(funnel.visitCounts).toEqual({ total: 6, bySource: [{ source: "search", count: 6 }], byDevice: [{ device: "mobile", count: 6 }] });
  });

  it("pins the visit step and the request steps to the same exact-instant window (D-1495)", () => {
    const nowMs = Date.parse("2026-12-28T18:00:00.000Z");
    const funnel = buildActivationFunnel({
      nowMs, windowDays: 30,
      requests: [
        requestRow({ id: 1, createdAt: "2026-11-28T10:00:00.000Z" }),
        requestRow({ id: 2, createdAt: "2026-11-28T19:00:00.000Z" }),
      ],
      transitions: [], authEvents: [],
      visitCounts: [visit({ day: "2026-11-28", count: 100 })],
    });
    expect(funnel.steps.find(step => step.key === "request_sent")).toMatchObject({ measured: true, count: 1 });
    expect(funnel.steps.find(step => step.key === "visit")).toMatchObject({ measured: true, count: 0 });
  });

  it("keeps the boundary UTC day when the window starts at exact midnight (D-1495)", () => {
    const nowMs = Date.parse("2026-12-28T00:00:00.000Z");
    const funnel = buildActivationFunnel({
      nowMs, windowDays: 30, requests: [], transitions: [], authEvents: [],
      visitCounts: [visit({ day: "2026-11-28", count: 4 })],
    });
    expect(funnel.steps.find(step => step.key === "visit")).toMatchObject({ measured: true, count: 4 });
  });

  it("funnelVisitWindowStartDay returns the first UTC midnight at or after the window start (D-1495)", () => {
    expect(funnelVisitWindowStartDay(Date.parse("2026-11-28T00:00:00.000Z"))).toBe("2026-11-28");
    expect(funnelVisitWindowStartDay(Date.parse("2026-11-27T23:59:59.999Z"))).toBe("2026-11-28");
    expect(funnelVisitWindowStartDay(Date.parse("2026-11-28T18:00:00.000Z"))).toBe("2026-11-29");
  });

  it("parses an older API payload without visitCounts and keeps the visit step as sent", () => {
    const older = {
      windowDays: 30,
      generatedAt: new Date(NOW).toISOString(),
      steps: emptyActivationFunnel(30, NOW).steps.map(step => ({ ...step })),
    };
    const parsed = activationFunnelSchema.parse(older);
    expect(parsed.visitCounts).toBeUndefined();
    expect(parsed.steps.find(step => step.key === "visit")?.measured).toBe(false);
  });
});

// ADMIN-funnel-ask-drafted (D-1325): "Drafted a request" is measured from the existing
// `ask_draft.saved` activity rows, for the same real-seeker cohort as the request steps.
describe("activation funnel drafted step from ask_draft.saved rows (ADMIN-funnel-ask-drafted, D-1325)", () => {
  const draft = (overrides: Partial<ActivationFunnelDraftSaveRow>): ActivationFunnelDraftSaveRow => ({
    actorUserId: 1, createdAt: at(1), role: "user", userSuspended: false, personSuspended: false, ...overrides,
  });
  const draftedStep = (input: Parameters<typeof buildActivationFunnel>[0]) =>
    buildActivationFunnel({ nowMs: NOW, windowDays: 30, requests: [], transitions: [], authEvents: [], ...input })
      .steps.find(step => step.key === "ask_drafted");

  it("keeps ask drafted not measured when draft saves are absent or null", () => {
    for (const draftSaves of [undefined, null]) {
      expect(draftedStep({ draftSaves })).toMatchObject({ measured: false, count: null, conversionPct: null });
    }
  });

  it("marks ask drafted measured from distinct accounts in the window, counting one account once", () => {
    const funnel = buildActivationFunnel({
      nowMs: NOW, windowDays: 30, requests: [], transitions: [],
      authEvents: [signIn(1), signIn(2), signIn(3), signIn(4)],
      draftSaves: [draft({ actorUserId: 1, createdAt: at(1) }), draft({ actorUserId: 1, createdAt: at(2) }), draft({ actorUserId: 2, createdAt: at(3) })],
    });
    const byKey = Object.fromEntries(funnel.steps.map(step => [step.key, step]));
    expect(byKey.sign_in).toMatchObject({ measured: true, count: 4 });
    expect(byKey.ask_drafted).toMatchObject({ measured: true, count: 2, conversionPct: 50 });
  });

  it("marks an empty draft-save read as measured zero, distinct from not measured", () => {
    expect(draftedStep({ draftSaves: [] })).toMatchObject({ measured: true, count: 0, conversionPct: null });
  });

  it("counts only accounts that signed in within the window at or before the save, so the share never exceeds 100% (D-1530)", () => {
    const over = buildActivationFunnel({
      nowMs: NOW, windowDays: 30, requests: [], transitions: [],
      authEvents: [signIn(1, at(2))],
      draftSaves: [draft({ actorUserId: 1, createdAt: at(1) }), draft({ actorUserId: 2, createdAt: at(1) })],
    });
    const byKey = Object.fromEntries(over.steps.map(step => [step.key, step]));
    expect(byKey.sign_in).toMatchObject({ measured: true, count: 1 });
    expect(byKey.ask_drafted).toMatchObject({ measured: true, count: 1, conversionPct: 100 });

    const onlyBefore = draftedStep({
      authEvents: [signIn(3, at(2))],
      draftSaves: [draft({ actorUserId: 3, createdAt: at(3) })],
    });
    expect(onlyBefore).toMatchObject({ measured: true, count: 0, conversionPct: 0 });

    const atOrAfter = draftedStep({
      authEvents: [signIn(4, at(3))],
      draftSaves: [draft({ actorUserId: 4, createdAt: at(3) }), draft({ actorUserId: 4, createdAt: at(1) })],
    });
    expect(atOrAfter).toMatchObject({ measured: true, count: 1, conversionPct: 100 });
  });

  it("excludes the sandbox seeker, admins, suspended users and suspended people", () => {
    const funnel = buildActivationFunnel({
      nowMs: NOW, windowDays: 30, requests: [], transitions: [], authEvents: [signIn(5)],
      sandboxSeekerId: 77,
      draftSaves: [
        draft({ actorUserId: 77 }),
        draft({ actorUserId: 2, role: "admin" }),
        draft({ actorUserId: 3, userSuspended: true }),
        draft({ actorUserId: 4, personSuspended: true }),
        draft({ actorUserId: 5 }),
      ],
    });
    expect(funnel.steps.find(step => step.key === "ask_drafted")).toMatchObject({ measured: true, count: 1 });
  });

  it("ignores saves outside the window and non-positive or missing accounts", () => {
    const funnel = buildActivationFunnel({
      nowMs: NOW, windowDays: 30, requests: [], transitions: [], authEvents: [signIn(6)],
      draftSaves: [
        draft({ actorUserId: 1, createdAt: at(31) }),
        draft({ actorUserId: 2, createdAt: new Date(NOW + DAY).toISOString() }),
        draft({ actorUserId: 0 }),
        draft({ actorUserId: -4 }),
        draft({ actorUserId: null }),
        draft({ actorUserId: 6, createdAt: at(0) }),
      ],
    });
    expect(funnel.steps.find(step => step.key === "ask_drafted")).toMatchObject({ measured: true, count: 1 });
  });
});

// ADMIN-funnel-seen-referrer (D-1405): "Seen by a verified referrer" counts asks a referrer opened
// (verified-employee-guarded view activity rows) or acted on (claim/approve/review/pass/decline),
// never visibility alone (`coverageVisibleAt` is set at creation for covered asks).
describe("activation funnel seen-by-referrer from views and referrer actions (ADMIN-funnel-seen-referrer, D-1405)", () => {
  const seenStep = (input: Partial<Parameters<typeof buildActivationFunnel>[0]>) =>
    buildActivationFunnel({ nowMs: NOW, windowDays: 30, requests: [], transitions: [], authEvents: [], ...input })
      .steps.find(step => step.key === "seen_by_referrer");

  it("keeps the referrer action list closed", () => {
    expect([...SEEN_REFERRER_ACTIONS]).toEqual(["claim", "approve", "review", "pass", "decline"]);
  });

  it("does not count an ask that only became visible as seen", () => {
    const requests = [requestRow({ id: 1, coverageVisibleAt: at(1) })];
    expect(seenStep({ requests })).toMatchObject({ measured: true, count: 0, conversionPct: 0 });
  });

  it("counts a cohort request named once or twice in viewedRequestIds once", () => {
    const requests = [requestRow({ id: 1, coverageVisibleAt: at(1) }), requestRow({ id: 2, coverageVisibleAt: at(1) })];
    const funnel = buildActivationFunnel({ nowMs: NOW, windowDays: 30, requests, transitions: [], authEvents: [], viewedRequestIds: [1, 1] });
    const byKey = Object.fromEntries(funnel.steps.map(step => [step.key, step]));
    expect(byKey.request_sent.count).toBe(2);
    expect(byKey.seen_by_referrer).toMatchObject({ measured: true, count: 1, conversionPct: 50 });
    expect(seenStep({ requests: requests.slice(0, 1), viewedRequestIds: [1, 1] })).toMatchObject({ count: 1 });
    expect(seenStep({ requests, viewedRequestIds: [1, 2] })).toMatchObject({ count: 2 });
  });

  it.each(["claim", "approve", "review", "pass", "decline"])("counts a %s transition as seen with no view id", action => {
    const requests = [requestRow({ id: 1, coverageVisibleAt: at(1) })];
    const transitions = [transition({ referralRequestId: 1, action, resultingStatus: "pending" })];
    expect(seenStep({ requests, transitions })).toMatchObject({ measured: true, count: 1 });
  });

  it("does not count other transitions or a transition outside the window as seen", () => {
    const requests = [requestRow({ id: 1, coverageVisibleAt: at(1) })];
    expect(seenStep({ requests, transitions: [transition({ referralRequestId: 1, action: "progress", resultingStatus: "intro_made" })] })).toMatchObject({ count: 0 });
    expect(seenStep({ requests, transitions: [transition({ referralRequestId: 1, action: "seeker_confirmed_referred", resultingStatus: "intro_made" })] })).toMatchObject({ count: 0 });
    expect(seenStep({ requests, transitions: [transition({ referralRequestId: 1, action: "claim", resultingStatus: "pending", createdAt: at(40) })] })).toMatchObject({ count: 0 });
  });

  it("counts a request with no coverageVisibleAt when a referrer viewed it", () => {
    const requests = [requestRow({ id: 1, coverageVisibleAt: null })];
    expect(seenStep({ requests, viewedRequestIds: [1] })).toMatchObject({ measured: true, count: 1 });
  });

  it("deduplicates a view and a referrer action on the same request", () => {
    const requests = [requestRow({ id: 1, coverageVisibleAt: at(1) })];
    const transitions = [transition({ referralRequestId: 1, action: "approve", resultingStatus: "approved" })];
    expect(seenStep({ requests, transitions, viewedRequestIds: [1] })).toMatchObject({ count: 1 });
  });

  it("ignores view ids outside the cohort and non-positive or non-safe ids", () => {
    const requests = [
      requestRow({ id: 1, jobSeekerId: 101, coverageVisibleAt: at(1) }),
      requestRow({ id: 2, jobSeekerId: 77, coverageVisibleAt: at(1) }),
      requestRow({ id: 3, jobSeekerId: 103, coverageVisibleAt: at(1), role: "admin" }),
      requestRow({ id: 4, jobSeekerId: 104, coverageVisibleAt: at(1), createdAt: at(40) }),
    ];
    const viewedRequestIds = [1, 2, 3, 4, 5, 0, -1, 1.5, NaN, Number.MAX_SAFE_INTEGER + 1];
    expect(seenStep({ requests, sandboxSeekerId: 77, viewedRequestIds })).toMatchObject({ measured: true, count: 1 });
  });

  it("accepts an empty or absent view list without inventing seen asks", () => {
    const requests = [requestRow({ id: 1, coverageVisibleAt: at(1) })];
    expect(seenStep({ requests, viewedRequestIds: [] })).toMatchObject({ count: 0 });
    expect(seenStep({ requests })).toMatchObject({ count: 0 });
  });
});

// ADMIN-funnel-drawer-counters (D-1365): the three self-reported drawer steps are rows in the
// same `funnelDaily` read as the visit counters. They get their own closed contract field so the
// visit total keeps counting previews only, and ask_drafted keeps reading ask_draft.saved rows.
describe("activation funnel drawer counter steps (ADMIN-funnel-drawer-counters, D-1365)", () => {
  const day = (daysAgo: number) => new Date(NOW - daysAgo * DAY).toISOString().slice(0, 10);
  const row = (overrides: Partial<ActivationFunnelVisitRow> = {}): ActivationFunnelVisitRow => ({
    day: day(1), step: "search_executed", source: "search", device: "mobile", count: 1, ...overrides,
  });
  const build = (
    visitCounts: readonly ActivationFunnelVisitRow[] | null | undefined,
    extra: Partial<Parameters<typeof buildActivationFunnel>[0]> = {},
  ) => buildActivationFunnel({ nowMs: NOW, windowDays: 30, requests: [], transitions: [], authEvents: [], visitCounts, ...extra });

  it("keeps the drawer counter step list closed and outside the visit counter labels", () => {
    expect([...DRAWER_COUNTER_STEPS]).toEqual(["search_executed", "ask_drawer_opened", "ask_drafted_from_search", "demand_saved"]);
    for (const step of DRAWER_COUNTER_STEPS) expect(FUNNEL_COUNTER_STEPS).toContain(step);
    for (const step of VISIT_COUNTER_STEPS) expect(DRAWER_COUNTER_STEPS as readonly string[]).not.toContain(step);
  });

  it("keeps the visit total on previews only and reports the four drawer counts with their source/device breakdown", () => {
    const funnel = build([
      row({ step: "landing_link_valid", source: "search", device: "mobile", count: 2 }),
      row({ step: "landing_link_valid", source: "direct", device: "desktop", count: 1 }),
      row({ step: "search_executed", source: "search", device: "desktop", count: 6 }),
      row({ step: "search_executed", source: "direct", device: "mobile", count: 3 }),
      row({ step: "ask_drawer_opened", source: "search", device: "mobile", count: 4 }),
      row({ step: "ask_drawer_opened", source: "direct", device: "desktop", count: 1 }),
      row({ step: "ask_drafted_from_search", source: "search", device: "mobile", count: 2 }),
      row({ step: "demand_saved", source: "internal", device: "desktop", count: 4 }),
      row({ step: "demand_saved", source: "direct", device: "mobile", count: 1 }),
    ]);
    expect(funnel.visitCounts).toEqual({
      total: 3,
      bySource: [{ source: "direct", count: 1 }, { source: "search", count: 2 }],
      byDevice: [{ device: "desktop", count: 1 }, { device: "mobile", count: 2 }],
    });
    expect(funnel.steps.find(step => step.key === "visit")).toMatchObject({ measured: true, count: 3 });
    expect(funnel.drawerCounts).toEqual({
      measured: true,
      steps: [
        {
          key: "search_executed", count: 9,
          bySource: [{ source: "direct", count: 3 }, { source: "search", count: 6 }],
          byDevice: [{ device: "desktop", count: 6 }, { device: "mobile", count: 3 }],
        },
        {
          key: "ask_drawer_opened", count: 5,
          bySource: [{ source: "direct", count: 1 }, { source: "search", count: 4 }],
          byDevice: [{ device: "desktop", count: 1 }, { device: "mobile", count: 4 }],
        },
        {
          key: "ask_drafted_from_search", count: 2,
          bySource: [{ source: "search", count: 2 }],
          byDevice: [{ device: "mobile", count: 2 }],
        },
        {
          key: "demand_saved", count: 5,
          bySource: [{ source: "direct", count: 1 }, { source: "internal", count: 4 }],
          byDevice: [{ device: "desktop", count: 4 }, { device: "mobile", count: 1 }],
        },
      ],
    });
  });

  it("keeps drawer counts not measured when the funnelDaily read is absent or null", () => {
    for (const visitCounts of [undefined, null]) {
      expect(build(visitCounts).drawerCounts).toBeNull();
    }
  });

  it("counts an empty funnelDaily read as measured zero drawer steps, distinct from not measured", () => {
    expect(build([]).drawerCounts).toEqual({
      measured: true,
      steps: [
        { key: "search_executed", count: 0, bySource: [], byDevice: [] },
        { key: "ask_drawer_opened", count: 0, bySource: [], byDevice: [] },
        { key: "ask_drafted_from_search", count: 0, bySource: [], byDevice: [] },
        { key: "demand_saved", count: 0, bySource: [], byDevice: [] },
      ],
    });
  });

  it("ignores invalid labels, non-positive counts and days outside the window for the drawer steps", () => {
    const funnel = build([
      row({ step: "search_executed", source: "search", device: "mobile", count: 4 }),
      row({ step: "not_a_step", source: "search", device: "mobile", count: 50 }),
      row({ step: "search_executed", source: "carrier_pigeon", device: "mobile", count: 50 }),
      row({ step: "ask_drawer_opened", source: "search", device: "toaster", count: 50 }),
      row({ step: "ask_drafted_from_search", source: "search", device: "mobile", count: 0 }),
      row({ step: "ask_drawer_opened", source: "search", device: "mobile", count: 50, day: day(40) }),
      row({ step: "ask_drafted_from_search", source: "search", device: "mobile", count: 2, day: day(-2) }),
      row({ step: "demand_saved", source: "search", device: "mobile", count: 0 }),
    ]);
    expect(funnel.drawerCounts?.steps).toEqual([
      { key: "search_executed", count: 4, bySource: [{ source: "search", count: 4 }], byDevice: [{ device: "mobile", count: 4 }] },
      { key: "ask_drawer_opened", count: 0, bySource: [], byDevice: [] },
      { key: "ask_drafted_from_search", count: 0, bySource: [], byDevice: [] },
      { key: "demand_saved", count: 0, bySource: [], byDevice: [] },
    ]);
  });

  it("keeps ask drafted measured from draftSaves only, never from ask_drafted_from_search counter rows", () => {
    const counterRows = [row({ step: "ask_drafted_from_search", source: "search", device: "mobile", count: 7 })];
    const withoutSaves = build(counterRows);
    expect(withoutSaves.steps.find(step => step.key === "ask_drafted")).toMatchObject({ measured: false, count: null, conversionPct: null });
    expect(withoutSaves.drawerCounts?.steps.find(step => step.key === "ask_drafted_from_search")?.count).toBe(7);
    const withSaves = build(counterRows, {
      authEvents: [signIn(1, at(3))],
      draftSaves: [{ actorUserId: 1, createdAt: at(1), role: "user", userSuspended: false, personSuspended: false }],
    });
    expect(withSaves.steps.find(step => step.key === "ask_drafted")).toMatchObject({ measured: true, count: 1 });
  });

  it("parses an older API payload without drawerCounts, and rejects an unknown drawer label", () => {
    const older = {
      windowDays: 30,
      generatedAt: new Date(NOW).toISOString(),
      steps: emptyActivationFunnel(30, NOW).steps.map(step => ({ ...step })),
    };
    expect(activationFunnelSchema.parse(older).drawerCounts).toBeUndefined();
    const measured = build([
      row({ step: "search_executed", count: 9 }),
      row({ step: "ask_drawer_opened", count: 5 }),
      row({ step: "ask_drafted_from_search", count: 2 }),
      row({ step: "demand_saved", count: 4 }),
    ]);
    expect(activationFunnelSchema.parse(measured).drawerCounts).toEqual(measured.drawerCounts);
    expect(activationFunnelSchema.safeParse({
      ...measured,
      drawerCounts: { measured: true, steps: [{ key: "landing_link_valid", count: 1, bySource: [], byDevice: [] }] },
    }).success).toBe(false);
  });
});

// FUNNEL-ref-scope (D-054, D-1405, D-807, D-1000000000, D-40000000000): Seen, Accepted and
// Referred count the same market-only actor population as the request, sign-in and draft cohorts:
// a view activity row or transition event taken by an admin-role, suspended or operator-domain
// account adds nothing; a normal actor or an actor-less row counts as today.
describe("activation funnel referrer actor scope (FUNNEL-ref-scope)", () => {
  const operator = ["skipwait.me", "reviewer.skipwait.me"];
  const scopedTransition = (overrides: Partial<ActivationFunnelTransitionRow> = {}): ActivationFunnelTransitionRow => ({
    ...transition({ referralRequestId: 1, action: "claim", resultingStatus: "pending" }),
    actorUserId: 11, role: "job_seeker", userSuspended: false, personSuspended: false, email: "referrer@acme.com",
    ...overrides,
  });
  const view = (overrides: Partial<ActivationFunnelViewRow> = {}): ActivationFunnelViewRow => ({
    requestId: 1, actorUserId: 11, role: "job_seeker", userSuspended: false, personSuspended: false, email: "referrer@acme.com",
    ...overrides,
  });
  const counts = (input: Partial<Parameters<typeof buildActivationFunnel>[0]>) => {
    const funnel = buildActivationFunnel({ nowMs: NOW, windowDays: 30, requests: [], transitions: [], authEvents: [], ...input });
    return Object.fromEntries(funnel.steps.map(step => [step.key, step.count]));
  };

  it("excludes admin-role, suspended-user, suspended-person and operator-domain actors from Seen, Accepted and Referred", () => {
    const requests = [requestRow({ id: 1, coverageVisibleAt: at(1) }), requestRow({ id: 2, coverageVisibleAt: at(1) }), requestRow({ id: 3, coverageVisibleAt: at(1) })];
    const transitions: ActivationFunnelTransitionRow[] = [
      scopedTransition({ referralRequestId: 1, action: "claim", role: "admin" }),
      scopedTransition({ referralRequestId: 1, action: "approve", resultingStatus: "approved", userSuspended: true }),
      scopedTransition({ referralRequestId: 2, action: "approve", resultingStatus: "approved", personSuspended: true }),
      scopedTransition({ referralRequestId: 2, action: "approve", resultingStatus: "approved", email: "ops@skipwait.me" }),
      scopedTransition({ referralRequestId: 1, action: "progress", resultingStatus: "intro_made", role: "admin" }),
      scopedTransition({ referralRequestId: 2, action: "progress", resultingStatus: "intro_made", email: "qa@reviewer.skipwait.me" }),
      scopedTransition({ referralRequestId: 3, action: "seeker_confirmed_referred", resultingStatus: "intro_made", userSuspended: true }),
    ];
    const c = counts({ operatorDomains: operator, requests, transitions });
    expect(c.seen_by_referrer).toBe(0);
    expect(c.accepted).toBe(0);
    expect(c.referred).toBe(0);
  });

  it("counts the same transitions by a normal actor or with no actor as today", () => {
    const requests = [requestRow({ id: 1, coverageVisibleAt: at(1) }), requestRow({ id: 2, coverageVisibleAt: at(1) })];
    const transitions: ActivationFunnelTransitionRow[] = [
      scopedTransition({ referralRequestId: 1, action: "claim" }),
      scopedTransition({ referralRequestId: 1, action: "approve", resultingStatus: "approved" }),
      scopedTransition({ referralRequestId: 1, action: "progress", resultingStatus: "intro_made" }),
      { ...transition({ referralRequestId: 2, action: "claim", resultingStatus: "pending" }), actorUserId: null },
      { ...transition({ referralRequestId: 2, action: "approve", resultingStatus: "approved" }), actorUserId: null },
      { ...transition({ referralRequestId: 2, action: "progress", resultingStatus: "intro_made" }), actorUserId: null },
    ];
    const c = counts({ operatorDomains: operator, requests, transitions });
    expect(c.seen_by_referrer).toBe(2);
    expect(c.accepted).toBe(2);
    expect(c.referred).toBe(2);
  });

  it("adds a view row to Seen only when its actor is market or absent", () => {
    const requests = [requestRow({ id: 1, coverageVisibleAt: at(1) }), requestRow({ id: 2, coverageVisibleAt: at(1) }), requestRow({ id: 3, coverageVisibleAt: at(1) })];
    const requestViews: ActivationFunnelViewRow[] = [
      view({ requestId: 1, role: "admin" }),
      view({ requestId: 1, userSuspended: true }),
      view({ requestId: 1, personSuspended: true }),
      view({ requestId: 1, email: "ops@skipwait.me" }),
      view({ requestId: 2 }),
      view({ requestId: 3, actorUserId: null, role: null, userSuspended: null, personSuspended: null, email: null }),
    ];
    expect(counts({ operatorDomains: operator, requests, requestViews }).seen_by_referrer).toBe(2);
  });

  it("keeps viewedRequestIds counting as today and ignores invalid view request ids", () => {
    const requests = [requestRow({ id: 1, coverageVisibleAt: at(1) })];
    const requestViews: ActivationFunnelViewRow[] = [
      view({ requestId: 0 }), view({ requestId: -1 }), view({ requestId: 1.5 }), view({ requestId: Number.MAX_SAFE_INTEGER + 1 }),
      view({ requestId: 99 }),
    ];
    expect(counts({ operatorDomains: operator, requests, requestViews }).seen_by_referrer).toBe(0);
    expect(counts({ operatorDomains: operator, requests, viewedRequestIds: [1] }).seen_by_referrer).toBe(1);
  });
});

// FUNNEL-accepted-status-scope: Accepted counts approval evidence recorded by a market actor. An
// approval taken by an excluded account must not come back through the request's current status,
// which is the fallback only for a request with no approval evidence in the window (imported or
// historical acceptance). Seen, Referred and the request cohort keep the FUNNEL-ref-scope rule.
describe("activation funnel accepted status scope (FUNNEL-accepted-status-scope)", () => {
  const operator = ["skipwait.me", "reviewer.skipwait.me"];
  const counts = (input: Partial<Parameters<typeof buildActivationFunnel>[0]>) => {
    const funnel = buildActivationFunnel({ nowMs: NOW, windowDays: 30, requests: [], transitions: [], authEvents: [], ...input });
    return Object.fromEntries(funnel.steps.map(step => [step.key, step.count]));
  };
  // The four current statuses ACCEPTED_STATUSES treats as accepted.
  const acceptedStatuses = ["approved", "intro_made", "interview", "offer"];
  const excludedActors: Array<{ label: string; scope: Partial<ActivationFunnelTransitionRow> }> = [
    { label: "admin role", scope: { role: "admin" } },
    { label: "suspended user", scope: { userSuspended: true } },
    { label: "suspended canonical person", scope: { personSuspended: true } },
    { label: "operator email domain", scope: { email: "ops@skipwait.me" } },
  ];
  const approval = (requestId: number, action: string, overrides: Partial<ActivationFunnelTransitionRow> = {}): ActivationFunnelTransitionRow => ({
    referralRequestId: requestId, action, resultingStatus: "approved", createdAt: at(1),
    actorUserId: 11, role: "job_seeker", userSuspended: false, personSuspended: false, email: "referrer@acme.com", ...overrides,
  });

  it("never counts an approval by an excluded actor, whatever the request's current status", () => {
    for (const actor of excludedActors) {
      for (const status of acceptedStatuses) {
        for (const action of ["approve", "review"]) {
          const requests = [requestRow({ id: 1, status, coverageVisibleAt: at(1) })];
          const transitions = [approval(1, action, actor.scope)];
          const c = counts({ operatorDomains: operator, requests, transitions });
          // The request's current status is the real resulting status here, so the status fallback
          // is what inflates Accepted today; Seen stays 0 because the actor is excluded.
          expect([actor.label, status, action, c.accepted, c.seen_by_referrer]).toEqual([actor.label, status, action, 0, 0]);
        }
      }
    }
  });

  it("keeps the current-status fallback for a request with no approval evidence", () => {
    for (const status of acceptedStatuses) {
      const requests = [requestRow({ id: 1, status, coverageVisibleAt: at(1) })];
      expect([status, counts({ operatorDomains: operator, requests, transitions: [] }).accepted]).toEqual([status, 1]);
    }
    expect(counts({ operatorDomains: operator, requests: [requestRow({ id: 1, status: "pending" })], transitions: [] }).accepted).toBe(0);
    // A view, claim, pass or progress event is not approval evidence: the fallback still applies.
    const requests = [requestRow({ id: 1, status: "approved", coverageVisibleAt: at(1) })];
    const transitions = [
      approval(1, "claim", { resultingStatus: "pending" }),
      approval(1, "progress", { resultingStatus: "interview" }),
      approval(1, "pass", { resultingStatus: "declined" }),
    ];
    expect(counts({ operatorDomains: operator, requests, transitions }).accepted).toBe(1);
  });

  it("counts a request once when a valid approval sits beside an excluded one, in either order", () => {
    const requests = [requestRow({ id: 1, status: "approved", coverageVisibleAt: at(1) })];
    const valid = approval(1, "approve");
    const excluded = approval(1, "review", { role: "admin" });
    expect(counts({ operatorDomains: operator, requests, transitions: [valid, excluded] }).accepted).toBe(1);
    expect(counts({ operatorDomains: operator, requests, transitions: [excluded, valid] }).accepted).toBe(1);
    // An actor-less approval is still valid approval evidence.
    const actorless = approval(1, "approve", { actorUserId: null, role: null, email: null });
    expect(counts({ operatorDomains: operator, requests, transitions: [excluded, actorless] }).accepted).toBe(1);
  });

  it("scopes approval evidence to its own request", () => {
    const requests = [requestRow({ id: 1, status: "approved", coverageVisibleAt: at(1) }), requestRow({ id: 2, status: "approved", coverageVisibleAt: at(1) })];
    const transitions = [approval(1, "approve", { role: "admin" })];
    const c = counts({ operatorDomains: operator, requests, transitions });
    // Request 1's only approval is excluded; request 2 has no approval evidence and keeps the fallback.
    expect(c.accepted).toBe(1);
    expect(c.seen_by_referrer).toBe(0);
  });

  it("does not revive through duplicate excluded approvals or out-of-window evidence", () => {
    const requests = [requestRow({ id: 1, status: "offer", coverageVisibleAt: at(1) })];
    const duplicates = [approval(1, "approve", { role: "admin" }), approval(1, "review", { email: "qa@reviewer.skipwait.me" })];
    expect(counts({ operatorDomains: operator, requests, transitions: duplicates }).accepted).toBe(0);
    // An approval event outside the window is not evidence, so the status fallback still applies.
    const outOfWindow = [approval(1, "approve", { role: "admin", createdAt: at(40) })];
    expect(counts({ operatorDomains: operator, requests, transitions: outOfWindow }).accepted).toBe(1);
  });
});
