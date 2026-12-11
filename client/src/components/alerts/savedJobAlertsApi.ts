// Fetchers for saved job searches (ALERTS-ui). The wire envelope is the shared
// contract in shared/seekerJobAlerts.ts (SEEKER_JOB_ALERTS_PATH); ALERTS-backend
// serves it. The server owns validation, duplicates and the saved-search limit;
// the client parses every reply strictly so a malformed payload reads as an
// error, never as data, and changes a row only after the server confirms.
import { z } from "zod";
import {
  SEEKER_JOB_ALERTS_PATH, savedJobAlertDeleteResponseSchema, savedJobAlertInputSchema,
  savedJobAlertListResponseSchema, savedJobAlertResponseSchema,
  type SavedJobAlert, type SavedJobAlertInput,
} from "@shared/seekerJobAlerts";
import { readApiJson } from "@/lib/apiResponse";

export const JOB_ALERTS_LOAD_ERROR = "We could not load your saved job searches";
export const JOB_ALERT_SAVE_ERROR = "We could not save this alert";
export const JOB_ALERT_UPDATE_ERROR = "We could not update this alert";
export const JOB_ALERT_REMOVE_ERROR = "We could not remove this alert";
export const JOB_ALERTS_NETWORK_ERROR = "We could not reach skipwait.me. Check your connection and try again.";

export type TokenSource = () => Promise<string | null | undefined>;

/** One cache entry per signed-in account, shared by /alerts and the search-result button. */
export const savedJobAlertsKey = (userId: string | null | undefined) => ["alerts", "job-searches", userId ?? "session"] as const;

async function send(url: string, getToken: TokenSource, init: { method?: "POST" | "PATCH" | "DELETE"; body?: unknown } = {}): Promise<Response> {
  const token = await getToken();
  const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
  if (init.body !== undefined) headers["Content-Type"] = "application/json";
  try {
    return await fetch(url, {
      ...(init.method ? { method: init.method } : {}),
      credentials: "include",
      headers,
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    });
  } catch {
    throw new Error(JOB_ALERTS_NETWORK_ERROR);
  }
}

async function readParsed<T>(response: Response, schema: z.ZodType<T>, fallback: string): Promise<T> {
  const payload = await readApiJson<Record<string, unknown>>(response, fallback);
  if (!response.ok) throw new Error(typeof payload.error === "string" && payload.error ? payload.error : fallback);
  const parsed = schema.safeParse(payload);
  if (!parsed.success) throw new Error(fallback);
  return parsed.data;
}

export async function fetchSavedJobAlerts(getToken: TokenSource): Promise<SavedJobAlert[]> {
  return (await readParsed(await send(SEEKER_JOB_ALERTS_PATH, getToken), savedJobAlertListResponseSchema, JOB_ALERTS_LOAD_ERROR)).alerts;
}

/** Sends exactly the validated input; a retry with the same idempotencyKey returns the same alert. */
export async function createSavedJobAlert(input: SavedJobAlertInput, getToken: TokenSource): Promise<SavedJobAlert> {
  const body = savedJobAlertInputSchema.safeParse(input);
  if (!body.success) throw new Error(JOB_ALERT_SAVE_ERROR);
  return (await readParsed(await send(SEEKER_JOB_ALERTS_PATH, getToken, { method: "POST", body: body.data }), savedJobAlertResponseSchema, JOB_ALERT_SAVE_ERROR)).alert;
}

export async function setSavedJobAlertPaused(alertId: number, paused: boolean, getToken: TokenSource): Promise<SavedJobAlert> {
  return (await readParsed(await send(`${SEEKER_JOB_ALERTS_PATH}/${alertId}`, getToken, { method: "PATCH", body: { paused } }), savedJobAlertResponseSchema, JOB_ALERT_UPDATE_ERROR)).alert;
}

/** Resolves with the id only when the server confirmed deleting that exact alert. */
export async function deleteSavedJobAlert(alertId: number, getToken: TokenSource): Promise<number> {
  const reply = await readParsed(await send(`${SEEKER_JOB_ALERTS_PATH}/${alertId}`, getToken, { method: "DELETE" }), savedJobAlertDeleteResponseSchema, JOB_ALERT_REMOVE_ERROR);
  if (reply.id !== alertId) throw new Error(JOB_ALERT_REMOVE_ERROR);
  return reply.id;
}
