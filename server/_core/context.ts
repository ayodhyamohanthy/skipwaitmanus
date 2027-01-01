import type { CreateExpressContextOptions } from "@trpc/server/adapters/express";
import type { User } from "../../drizzle/schema";
import { resolveWorkosIdentity, workosConfigured } from "./workosAuth";
import { isSessionStoreUnavailableError, resolveDevIdentity } from "./devAuth";

export type TrpcContext = {
  req: CreateExpressContextOptions["req"];
  res: CreateExpressContextOptions["res"];
  user: User | null;
  /** AUTH-session-transient-503: a session cookie was presented and its account or revocation store read failed. */
  authUnavailable?: boolean;
};

export async function createContext(
  opts: CreateExpressContextOptions
): Promise<TrpcContext> {
  let user: User | null = null;
  let authUnavailable = false;

  try {
    if (workosConfigured()) {
      // Production WorkOS plane: the AuthKit SDK JWT (Bearer) or the
      // app_session_id cookie issued at the WorkOS/OTP callbacks.
      const identity = await resolveWorkosIdentity(opts.req);
      user = (identity?.account as User | undefined) ?? null;
    } else {
      // Local development without provider keys: resolve the dev session.
      const identity = await resolveDevIdentity(opts.req);
      user = (identity?.account as User | undefined) ?? null;
    }
  } catch (error) {
    // Authentication is optional for public procedures. A failed account or revocation store read
    // on a presented session stays distinguishable from an invalid or absent session so auth.me
    // can answer 503 (AUTH-session-transient-503); every other error keeps the public user: null.
    if (isSessionStoreUnavailableError(error)) authUnavailable = true;
    user = null;
  }

  return {
    req: opts.req,
    res: opts.res,
    user,
    ...(authUnavailable ? { authUnavailable: true } : {}),
  };
}
