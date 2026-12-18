import assert from "node:assert/strict";
import { absent, assertInert, button, fieldFor, hasStatus, hasValue, keyboardOpen, repeatedActivation, rowCount, rowFor, savedRoot, visible } from "./journey-checks.mjs";

const ENDPOINT = "/api/seeker-alerts";
const DOMAIN = "northstar-climate-research-and-operations.example.com";
const DRAFT = "juniper-career-research.example.com";
const LOAD_ERROR = "We could not load your saved alerts";
const SAVE_ERROR = "We could not save this alert";
const UPDATE_ERROR = "We could not update this alert";
const DELETE_ERROR = "We could not remove this alert";
const created = { id: 9041, companyDomain: DOMAIN, paused: false, notifiedAt: null, createdAt: "2026-10-08T04:30:00.000Z" };

async function enterSaved(page, origin) {
  await page.goto(`${origin}/alerts`, { waitUntil: "domcontentloaded", timeout: 20000 });
  await visible(page.getByTestId("goal-alerts"));
  await button(page.getByRole("group", { name: "Alerts view", exact: true }), "Saved alerts").click();
  await visible(savedRoot(page));
}

async function checkError(page, text) {
  await visible(savedRoot(page).getByRole("alert").filter({ hasText: text }));
}

async function createFlow(page, api, proof) {
  const root = savedRoot(page);
  const input = fieldFor(page);
  const keyboard = await keyboardOpen(page);
  proof.record("explicit field label and keyboard focus", keyboard);
  await input.fill(DOMAIN);
  await proof.capture("form-focus");
  const failed = api.hold("create-failure", "POST", ENDPOINT, { companyDomain: DOMAIN }, { status: 500, body: { error: SAVE_ERROR } });
  await button(root, "Save alert").click();
  await failed.received();
  await rowCount(page, 0);
  await failed.release();
  await checkError(page, SAVE_ERROR);
  await hasValue(input, DOMAIN);
  await rowCount(page, 0);
  proof.record("failed create retains domain and adds no row");
  await proof.capture("save-error");

  const success = api.hold("create-success", "POST", ENDPOINT, { companyDomain: DOMAIN }, { status: 201, body: { alert: created } }, () => api.setRows([created]));
  await button(root, "Save alert").click();
  await success.received();
  const saving = button(root, "Saving…");
  await visible(saving);
  await assertInert(saving);
  await repeatedActivation(page, saving);
  await rowCount(page, 0);
  await hasValue(input, DOMAIN);
  await proof.capture("create-pending");
  assert.equal(api.count("POST"), 2, "One failed and one pending create; repeated activation adds none");
  await success.release();
  await visible(rowFor(page, DOMAIN));
  await absent(input);
  await rowCount(page, 1);
  await hasStatus(rowFor(page, DOMAIN), "Watching · instant");
  await visible(root.getByText("Free: 3 alerts", { exact: true }));
  proof.record("slow create adds exactly one row after confirmation", { postCount: api.count("POST") });
  await proof.capture("long-domain-populated");
}

async function rowMutation(page, api, proof, { label, method, paused, statusBefore, statusAfter, fail }) {
  const root = savedRoot(page);
  const row = rowFor(page, DOMAIN);
  const path = `${ENDPOINT}/${created.id}`;
  const body = method === "PATCH" ? { paused } : null;
  const error = method === "PATCH" ? UPDATE_ERROR : DELETE_ERROR;
  const response = fail ? { status: 500, body: { error } } : { status: 200, body: method === "PATCH" ? { alert: { paused } } : { deleted: true, id: created.id } };
  const before = api.count(method, path);
  const reply = api.hold(label, method, path, body, response, () => api.setRows(method === "PATCH" ? [{ ...created, paused }] : []));
  const name = method === "DELETE" ? `Delete alert for ${DOMAIN}` : `${statusBefore === "Paused" ? "Resume" : "Pause"} alert for ${DOMAIN}`;
  const control = button(row, name);
  await control.click();
  await reply.received();
  await visible(row);
  await hasStatus(row, statusBefore);
  for (const action of await row.getByRole("button").all()) await assertInert(action);
  await repeatedActivation(page, control);
  await proof.capture(`${label}-pending`);
  assert.equal(api.count(method, path), before + 1, `${label}: repeated activation sends once`);
  await reply.release();
  if (fail) {
    await checkError(page, error);
    await visible(row);
    await hasStatus(row, statusBefore);
    proof.record(`${label}: failure preserves row and status`, { method, count: api.count(method, path) });
    await proof.capture(`${label}-error`);
  } else if (method === "DELETE") {
    await absent(row);
    await rowCount(page, 0);
    await visible(root.getByRole("heading", { name: "Get told when a door opens.", exact: true }));
    proof.record("delete removes row only after confirmation");
  } else {
    await hasStatus(row, statusAfter);
    await visible(button(row, `${paused ? "Resume" : "Pause"} alert for ${DOMAIN}`));
    proof.record(`${label}: status changes only after confirmation`, { method, count: api.count(method, path) });
  }
}

async function offlineFlow(page, context, api, proof, offlineCopy) {
  const root = savedRoot(page);
  const input = fieldFor(page);
  const row = rowFor(page, DOMAIN);
  await keyboardOpen(page);
  await input.fill(DRAFT);
  const before = api.count();
  api.setOffline(true);
  await context.setOffline(true);
  await visible(root.getByText(offlineCopy, { exact: true }));
  assert.equal(await page.evaluate(() => navigator.onLine), false);
  await visible(row);
  await hasStatus(row, "Watching · instant");
  await hasValue(input, DRAFT);
  for (const control of [button(root, "Save alert"), button(row, `Pause alert for ${DOMAIN}`), button(row, `Delete alert for ${DOMAIN}`)]) {
    await assertInert(control);
    await repeatedActivation(page, control);
  }
  await input.focus();
  await page.keyboard.press("Enter");
  await hasValue(input, DRAFT);
  await hasStatus(row, "Watching · instant");
  await proof.capture("offline-cached-row-and-form");
  assert.equal(api.count(), before, "Offline form/row actions send no API requests");
  proof.record("offline preserves cached row, open form and input without sends", { requestsBefore: before, requestsAfter: api.count(), navigatorOnline: false });
  api.setOffline(false);
  await context.setOffline(false);
  await absent(root.getByText(offlineCopy, { exact: true }));
  assert.equal(await page.evaluate(() => navigator.onLine), true);
  await hasValue(input, DRAFT);
  await visible(row);
  const save = button(root, "Save alert");
  assert.notEqual(await save.getAttribute("aria-disabled"), "true");
  await proof.capture("reconnected-retained-form");
  const recovered = { ...created, id: 9042, companyDomain: DRAFT };
  const restored = api.hold("reconnected-save", "POST", ENDPOINT, { companyDomain: DRAFT }, { status: 201, body: { alert: recovered } }, () => api.setRows([recovered, created]));
  await save.click();
  await restored.received();
  await hasValue(input, DRAFT);
  await rowCount(page, 1);
  await restored.release();
  const recoveredRow = rowFor(page, DRAFT);
  await visible(recoveredRow);
  await absent(input);
  await rowCount(page, 2);
  proof.record("reconnection saves the retained domain only after confirmation");
  await proof.capture("reconnected-confirmed-save");
  const cleanup = api.hold("delete-recovered-alert", "DELETE", `${ENDPOINT}/${recovered.id}`, null, { status: 200, body: { deleted: true, id: recovered.id } }, () => api.setRows([created]));
  await button(recoveredRow, `Delete alert for ${DRAFT}`).click();
  await cleanup.received();
  await visible(recoveredRow);
  await cleanup.release();
  await absent(recoveredRow);
  await rowCount(page, 1);
}

export async function runJourney(page, context, api, proof, origin, offlineCopy) {
  const first = api.hold("initial-list-failure", "GET", ENDPOINT, null, { status: 500, body: { error: LOAD_ERROR } });
  await enterSaved(page, origin);
  await first.received();
  await visible(savedRoot(page).getByText("Loading your saved alerts…", { exact: true }));
  await absent(button(savedRoot(page), "New alert"));
  await rowCount(page, 0);
  await proof.capture("loading");
  await first.release();
  await checkError(page, LOAD_ERROR);
  await proof.capture("list-error");
  const retry = api.hold("retry-empty", "GET", ENDPOINT, null, { status: 200, body: { alerts: [] } });
  await button(savedRoot(page), "Try again").click();
  await retry.received();
  await retry.release();
  await visible(savedRoot(page).getByRole("heading", { name: "Get told when a door opens.", exact: true }));
  await visible(savedRoot(page).getByText("Free: 3 alerts", { exact: true }));
  await absent(savedRoot(page).getByRole("alert"));
  await proof.capture("empty");
  proof.record("failed list recovers through Try again to honest empty state");
  await createFlow(page, api, proof);
  await rowMutation(page, api, proof, { label: "pause-failure", method: "PATCH", paused: true, statusBefore: "Watching · instant", fail: true });
  await rowMutation(page, api, proof, { label: "pause", method: "PATCH", paused: true, statusBefore: "Watching · instant", statusAfter: "Paused" });
  await rowMutation(page, api, proof, { label: "resume-failure", method: "PATCH", paused: false, statusBefore: "Paused", fail: true });
  await rowMutation(page, api, proof, { label: "resume", method: "PATCH", paused: false, statusBefore: "Paused", statusAfter: "Watching · instant" });
  await rowMutation(page, api, proof, { label: "delete-failure", method: "DELETE", statusBefore: "Watching · instant", fail: true });
  await offlineFlow(page, context, api, proof, offlineCopy);
  await rowMutation(page, api, proof, { label: "delete", method: "DELETE", statusBefore: "Watching · instant" });
  await proof.capture("deleted-empty");
  assert.equal(api.count("POST"), 3);
  assert.equal(api.count("PATCH"), 4);
  assert.equal(api.count("DELETE"), 3);
  proof.record("final mutation counts", { POST: api.count("POST"), PATCH: api.count("PATCH"), DELETE: api.count("DELETE") });
}

export async function capturePopulated(page, api, proof, origin, fixture) {
  const list = fixture.routes.find(item => item.method === "GET" && item.path === ENDPOINT).body.alerts;
  api.setRows(list);
  await enterSaved(page, origin);
  for (const [name, status] of [["Quillmint Labs", "Watching · instant"], ["Lunar Field", "Paused"], ["harbor.example.com", "Notified — door open"]]) await hasStatus(rowFor(page, name), status);
  await rowCount(page, 3);
  await visible(savedRoot(page).getByText("Free: 3 alerts", { exact: true }));
  await proof.capture("populated-fixture");
  proof.record("immutable populated fixture preserves all three status labels and directory names");
}
