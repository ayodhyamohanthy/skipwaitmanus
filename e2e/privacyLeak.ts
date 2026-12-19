// TEST-group-plan-leak-assert: how to assert that a request id is absent from a response body.
//
// A referral request id is a small integer. Checking for its absence with
// `JSON.stringify(body).includes(String(id))` matches the digits wherever they happen to sit inside a
// UUID or a timestamp, so it fails on data rather than on behaviour. On 19 Dec 2026 request id 11 was
// reported as "leaked" into the buyer proposal view because the group's UUID read `908911f642af`
// (Deploy CI, e2e/group-plan.e2e.ts:446). The view carried five fields and no request id.
//
// This walks the value instead. A leaf that equals the id (as a number or as a string), or a key
// named requestId/requestIds, is a real leak. Digits inside a longer string are not, because a UUID
// and an ISO timestamp both contain arbitrary digits and neither carries the id.
const FORBIDDEN_KEYS = ["requestId", "requestIds"];

/**
 * Describe the first place `body` carries `requestId`, or null when it carries none.
 * Arrays, nesting and repeated references are all walked; a cycle is visited once.
 */
export function findRequestIdLeak(body: unknown, requestId: number | string): string | null {
  const digits = String(requestId);
  const numeric = typeof requestId === "number" ? requestId : Number(requestId);
  const seen = new Set<unknown>();

  const walk = (value: unknown, path: string): string | null => {
    if (value === null || typeof value !== "object") {
      if (typeof value === "number" && value === numeric) return `${path} is the request id as a number`;
      if (typeof value === "string" && value === digits) return `${path} is the request id as a string`;
      return null;
    }
    if (seen.has(value)) return null;
    seen.add(value);
    if (Array.isArray(value)) {
      for (let index = 0; index < value.length; index += 1) {
        const found = walk(value[index], `${path}[${index}]`);
        if (found) return found;
      }
      return null;
    }
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      if (FORBIDDEN_KEYS.includes(key)) return `${path === "" ? key : `${path}.${key}`} is a request id key`;
      const found = walk(child, path === "" ? key : `${path}.${key}`);
      if (found) return found;
    }
    return null;
  };

  return walk(body, "");
}
