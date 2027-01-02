// AUTH-session-read-transient-503 (#7693) on REST / BUG-7986: when a presented session could not be checked because a
// durable read failed (a full request-pool queue, a transient DB error), resolveIdentity answers undefined and a REST
// route's `if (!identity) return res.status(401)` tells a signed-in person they are signed out. tRPC already answers
// the retryable 503 with the neutral sentence; this middleware gives every REST route the same answer by turning the
// 401 into a 503 carrying AUTH_TEMPORARILY_UNAVAILABLE_MSG when the request's session read was marked unavailable.
// An absent, invalid, expired, suspended or revoked session is not marked, so its 401/403 answers are unchanged.
import type { NextFunction, Request, Response } from "express";
import { sessionReadWasUnavailable } from "./devAuth";
import { AUTH_TEMPORARILY_UNAVAILABLE_MSG } from "./trpc";

// AUTH-rest-session-unavailable-503 (#7986): the REST answer carries the existing tRPC 503 line as its error, with
// the tRPC SERVICE_UNAVAILABLE code, a retryable flag, Retry-After and no-store, like every other retryable REST 503.
export const REST_UNCHECKED_SESSION_MESSAGE = AUTH_TEMPORARILY_UNAVAILABLE_MSG;
export const REST_UNCHECKED_SESSION_BODY = { error: REST_UNCHECKED_SESSION_MESSAGE, code: "SERVICE_UNAVAILABLE", retryable: true } as const;

export function restUncheckedSessionAs503(req: Request, res: Response, next: NextFunction): void {
  let converted = false;
  const status = res.status.bind(res);
  res.status = ((code: number) => {
    if (code === 401 && sessionReadWasUnavailable(req)) {
      converted = true;
      res.setHeader("Retry-After", "1");
      res.setHeader("Cache-Control", "no-store");
      return status(503);
    }
    return status(code);
  }) as Response["status"];
  const json = res.json.bind(res);
  res.json = ((body: unknown) => {
    if (!converted) return json(body);
    converted = false;
    return json({ ...REST_UNCHECKED_SESSION_BODY });
  }) as Response["json"];
  const send = res.send.bind(res);
  res.send = ((body: unknown) => {
    if (!converted) return send(body);
    converted = false;
    return send({ ...REST_UNCHECKED_SESSION_BODY });
  }) as Response["send"];
  next();
}
