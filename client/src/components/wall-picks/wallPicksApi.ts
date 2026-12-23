// WALL-refer-from-careers UI data boundary (D-568): strict REST calls parsed with
// the shared contracts, through referrerData's shared fetch helpers so a D-057
// work-email-code refusal raises the step-up signal and every call carries the
// signed-in referrer's credentials. No JSX or styling lives here.
import { WORK_EMAIL_CODE_REQUIRED } from "@shared/referrerStepUp";
import {
  WALL_CAREERS_PICKS_PATH,
  wallCareersPicksResponseSchema,
  wallCareersPicksTickPath,
  wallCareersPicksTickResponseSchema,
  wallCareersPicksUntickPath,
  wallCareersPicksUntickResponseSchema,
  type WallCareersPicksResponse,
  type WallCareersPicksTickResponse,
  type WallCareersPicksUntickResponse,
  type WallPolicyAnswer,
} from "@shared/wallCareersPicks";
import { ReferrerApiError, getJson, sendJson, type TokenSource } from "@/components/referrer-home/referrerData";

export type { WallCareersPicksResponse, WallCareersPicksTickResponse, WallCareersPicksUntickResponse, WallPolicyAnswer };

export const wallCareersPicksKey = (userId: string | null, query: { q: string; location: string }) =>
  ["wall-careers-picks", userId, query.q, query.location] as const;

export async function fetchWallCareersPicks(getToken: TokenSource, query: { q?: string; location?: string } = {}): Promise<WallCareersPicksResponse> {
  const params = new URLSearchParams();
  const q = query.q?.trim() ?? "";
  const location = query.location?.trim() ?? "";
  if (q) params.set("q", q);
  if (location) params.set("location", location);
  const path = params.size > 0 ? `${WALL_CAREERS_PICKS_PATH}?${params.toString()}` : WALL_CAREERS_PICKS_PATH;
  return getJson(path, getToken, wallCareersPicksResponseSchema, "We could not load your company's roles.");
}

export async function tickWallCareerJob(
  getToken: TokenSource,
  jobId: number,
  input: { policyAnswer: WallPolicyAnswer; showPosterFirstName?: boolean },
): Promise<WallCareersPicksTickResponse> {
  const body = { policyAnswer: input.policyAnswer, ...(input.showPosterFirstName === undefined ? {} : { showPosterFirstName: input.showPosterFirstName }) };
  return sendJson(wallCareersPicksTickPath(jobId), "POST", body, getToken, wallCareersPicksTickResponseSchema, "We could not add that role to your wall.");
}

export async function untickWallCareerJob(getToken: TokenSource, jobId: number): Promise<WallCareersPicksUntickResponse> {
  return sendJson(wallCareersPicksUntickPath(jobId), "POST", {}, getToken, wallCareersPicksUntickResponseSchema, "We could not remove that role from your wall.");
}

/** True when the server refused because this session needs the in-session work-email code (D-057). */
export function isWallPicksStepUp(error: unknown): boolean {
  return error instanceof ReferrerApiError && error.status === 403 && error.code === WORK_EMAIL_CODE_REQUIRED;
}

export function wallPicksErrorCode(error: unknown): string | null {
  return error instanceof ReferrerApiError ? error.code : null;
}
