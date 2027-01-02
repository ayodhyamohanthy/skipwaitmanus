import type { CreateExpressContextOptions } from "@trpc/server/adapters/express";
import type { User } from "../../drizzle/schema";
import { resolveWorkosIdentity, workosConfigured } from "./workosAuth";
import { resolveDevIdentity, sessionReadWasUnavailable } from "./devAuth";
import { SessionReadUnavailableError } from "./sdk";

export type TrpcContext = {
  req: CreateExpressContextOptions["req"];
  res: CreateExpressContextOptions["res"];
  user: User | null;
  /**
   * AUTH-session-read-transient-503 (#7693): the request presented a session that could not be checked because a durable
   * read failed. user stays null (nothing is authorized); auth.me and the protected procedures answer 503, not signed out.
   */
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
    // Authentication is optional for public procedures.
    user = null;
    if (error instanceof SessionReadUnavailableError) authUnavailable = true;
  }
  if (!user && sessionReadWasUnavailable(opts.req)) authUnavailable = true;

  return {
    req: opts.req,
    res: opts.res,
    user,
    authUnavailable,
  };
}
