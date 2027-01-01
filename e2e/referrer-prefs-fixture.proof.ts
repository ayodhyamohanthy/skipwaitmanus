// QA-referrer-prefs-fixture (D-1181): the referrer-prefs Live QA runner core against the real routes, the local
// server and MySQL, with fictional accounts. A dev-plane seeker sends two requests to acme.example; the seeded
// referrer stands in for the demo referrer. The run must prepare (empty area list -> Engineering, Save on both New
// requests), capture both routes at 1280 and 390, and leave the preferences, New and Saved lists exactly as found -
// once cleanly, and once with a lost save answer, a page that cannot be captured and an undo that never left,
// finished by the journal recovery. Run alone: e2e/referrerPrefsFixture.config.ts.
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { APIRequestContext } from "playwright/test";
import { installPageGuard, makeAccountApi, makePageAdapter, recoverFromJournal, runPrefsFixture } from "../scripts/live-qa-referrer-prefs.mjs";
import { PREFS_ROUTES, PREFS_WIDTHS, captureName } from "../scripts/liveQaReferrerPrefs.mjs";
import { SEEDED_REFERRER_EMAIL, attachResume, devSignIn, dismissBothRolesPromptIfShown, expect, expectCreated, sendAsk, test, writeAsk } from "./fixtures";

// The local server has no exact deployed release; the proof injects one fixed pair (release drift is unit-tested).
const RELEASE = { web: "e".repeat(40), api: "e".repeat(40) };
const FILES = PREFS_ROUTES.flatMap(route => PREFS_WIDTHS.map(viewport => captureName(route, viewport.width)));

type Rows = { requests: { id: number }[] };
type Preferences = { preferAreas: string[]; referralCapacity: number };
type Change = { method: string; target: string; body: { saved?: boolean } | undefined };
type Capture = { file: string | null; ok: boolean; problems: string[] };

async function json<T>(request: APIRequestContext, path: string): Promise<T> {
  const response = await request.get(path);
  expect(response.status(), path).toBe(200);
  return (await response.json()) as T;
}
const idsOf = (body: Rows) => body.requests.map(row => row.id).sort((a, b) => a - b);

async function stateOf(referrer: APIRequestContext) {
  return {
    preferences: (await json<{ preferences: Preferences }>(referrer, "/api/referrer-preferences")).preferences,
    fresh: idsOf(await json<Rows>(referrer, "/api/company-referrals/inbox?scope=new")),
    saved: idsOf(await json<Rows>(referrer, "/api/company-referrals/inbox?scope=saved")),
  };
}

function memoryJournal() {
  let stored: string | null = null;
  return {
    load: async () => (stored === null ? null : JSON.parse(stored)),
    save: async (value: unknown) => { stored = JSON.stringify(value); },
    restored: () => (stored === null ? null : (JSON.parse(stored) as { restored: boolean }).restored),
  };
}

test("referrer-prefs prepares, captures and restores the referrer on success and on injected failure", async ({ referrerPage, newContext, baseURL }, testInfo) => {
  test.setTimeout(300_000);
  const origin = new URL(baseURL!).origin;
  const referrerRequest = referrerPage.context().request;

  const seekerContext = await newContext();
  const { email: seekerEmail } = await devSignIn(seekerContext, "Prefs Fixture Seeker");
  for (let sent = 0; sent < 2; sent += 1) {
    const page = await seekerContext.newPage();
    await page.goto("/ask");
    await writeAsk(page);
    await attachResume(page);
    expectCreated((await sendAsk(page)).status);
    await dismissBothRolesPromptIfShown(page);
    await page.close();
  }
  const mine = idsOf(await json<Rows>(seekerContext.request, "/api/company-referrals/mine"));
  expect(mine, "the fictional seeker's two requests").toHaveLength(2);

  // Other journeys share the seeded referrer. Their New requests are parked as Saved, so the run sees only this
  // seeker's two and must keep those prior saves; the area list starts empty so the area change runs. All undone below.
  const original = await stateOf(referrerRequest);
  const parked = original.fresh.filter(id => !mine.includes(id));
  let capacityRaised = false;
  try {
    for (const id of parked) expect((await referrerRequest.post(`/api/company-referrals/${id}/save`, { data: { saved: true } })).status()).toBe(200);
    if (original.preferences.preferAreas.length) expect((await referrerRequest.put("/api/referrer-preferences", { data: { preferAreas: [] } })).status()).toBe(200);
    const bundle = await json<{ home: { routing: { state: string } } | null }>(referrerRequest, "/api/referrer/home-bundle");
    if (bundle.home?.routing.state === "at_capacity") {
      expect((await referrerRequest.put("/api/referrer-preferences", { data: { referralCapacity: 15 } })).status()).toBe(200);
      capacityRaised = true;
    }
    const before = await stateOf(referrerRequest);
    expect(before.fresh).toEqual(mine);
    expect(before.preferences.preferAreas).toEqual([]);

    const seeker = makeAccountApi({ request: seekerContext.request, origin, audience: "seeker", expectedEmail: seekerEmail });
    const referrer = makeAccountApi({ request: referrerRequest, origin, audience: "referrer", expectedEmail: SEEDED_REFERRER_EMAIL });
    expect(await seeker.identity(), "the seeker's identity check").toBeNull();
    expect(await referrer.identity(), "the referrer's identity check").toBeNull();

    // The runner's pages: a separate, guarded referrer context, as on the live site.
    const pagesContext = await newContext();
    await pagesContext.addCookies((await referrerPage.context().storageState()).cookies);
    await pagesContext.addInitScript(() => { (window as unknown as { __swQaTraffic?: boolean }).__swQaTraffic = true; });
    const blocked = await installPageGuard(pagesContext, origin);
    const outDir = testInfo.outputPath("referrer-prefs");
    const pages = makePageAdapter({ context: pagesContext, origin, outDir });

    // 1. A clean run.
    const journal = memoryJournal();
    const clean = await runPrefsFixture({ seeker, referrer, pages, release: async () => RELEASE, journal });
    expect(clean.summary.problems).toEqual([]);
    expect(clean.summary.preflight).toMatchObject({ newCount: 2, savedCount: parked.length, areasWereEmpty: true, stop: null });
    expect(clean.summary.changes).toEqual({ areas: 1, saves: 2 });
    expect((clean.summary.captures as Capture[]).map(entry => [entry.file, entry.ok, entry.problems])).toEqual(FILES.map(file => [file, true, []]));
    expect(clean.summary.restoration).toBe("verified");
    expect(clean.code).toBe(0);
    for (const file of FILES) expect(existsSync(join(outDir, file)), file).toBe(true);
    expect(journal.restored()).toBe(true);
    expect(await stateOf(referrerRequest), "everything restored after the clean run").toEqual(before);
    const evidence = JSON.stringify(clean.summary);
    for (const value of [seekerEmail, SEEDED_REFERRER_EMAIL, "requestId"]) expect(evidence).not.toContain(value);

    // 2. A lost save answer (sent, never answered), a page that cannot be captured and an undo that never left.
    let lost = 0;
    let dropped = 0;
    const faulty = {
      ...referrer,
      write: async (method: string, target: string, body: Change["body"]) => {
        if (body?.saved === true && lost === 0) { lost += 1; await referrer.write(method, target, body); throw new Error("socket hang up"); }
        if (body?.saved === false && dropped === 0) { dropped += 1; throw new Error("connection reset before sending"); }
        return referrer.write(method, target, body);
      },
    };
    const brokenPages = {
      ...pages,
      visit: async (route: string, viewport: { width: number; height: number }, file: string) => {
        if (route === "/referrer-setup" && viewport.width === 390) throw new Error("the browser crashed");
        return pages.visit(route, viewport, file);
      },
    };
    const failedJournal = memoryJournal();
    const failed = await runPrefsFixture({ seeker, referrer: faulty, pages: brokenPages, release: async () => RELEASE, journal: failedJournal });
    expect([lost, dropped]).toEqual([1, 1]);
    expect(failed.code).toBe(1);
    expect(failed.summary.changes).toEqual({ areas: 1, saves: 2 });
    expect((failed.summary.captures as Capture[]).filter(entry => !entry.ok)).toHaveLength(1);
    expect(failed.summary.restoration).toBe("failed");
    expect(failed.summary.problems.join(" ")).toMatch(/undo for one saved request did not apply/);
    expect(failedJournal.restored()).toBe(false);
    const leftover = await stateOf(referrerRequest);
    expect(leftover.saved.filter(id => mine.includes(id)), "one of this run's saves is still in place").toHaveLength(1);

    // The workflow's always() step: reconcile from the journal the failed run left behind.
    const recovered = await recoverFromJournal({ seeker, referrer, journal: failedJournal });
    expect(recovered.summary.problems).toEqual([]);
    expect(recovered.summary.restoration).toBe("verified");
    expect(recovered.code).toBe(0);
    expect(failedJournal.restored()).toBe(true);
    expect(await stateOf(referrerRequest), "everything restored after recovery").toEqual(before);
    testInfo.annotations.push({ type: "page requests the guard refused", description: String(blocked.count) });
    console.log(`referrer-prefs proof: the page guard refused ${blocked.count} browser requests`);
  } finally {
    // Put the shared referrer back as the other journeys left it, and withdraw this seeker's two requests.
    if (capacityRaised) await referrerRequest.put("/api/referrer-preferences", { data: { referralCapacity: original.preferences.referralCapacity } });
    if (original.preferences.preferAreas.length) await referrerRequest.put("/api/referrer-preferences", { data: { preferAreas: original.preferences.preferAreas } });
    for (const id of parked) await referrerRequest.post(`/api/company-referrals/${id}/save`, { data: { saved: false } });
    for (const id of mine) await seekerContext.request.post(`/api/company-referrals/${id}/withdraw`);
  }
  const after = await stateOf(referrerRequest);
  expect(after.preferences).toEqual(original.preferences);
  expect(after.saved).toEqual(original.saved);
});
