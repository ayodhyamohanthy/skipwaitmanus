import { NOT_ADMIN_ERR_MSG, UNAUTHED_ERR_MSG } from '@shared/const';
import { POOL_BUSY_MESSAGE } from '@shared/poolBusy';
import { initTRPC, TRPCError } from "@trpc/server";
import { isPoolQueueFull, notePoolBusyRefusal } from "../db";
import superjson from "superjson";
import { ZodError } from "zod";
import type { TrpcContext } from "./context";

// P1-client-error-boundary: what a failed call may tell the browser.
// Unexpected failures get one fixed line; only messages classified here as
// intentional and safe pass through. Never pass an arbitrary exception message.
export const NEUTRAL_INTERNAL_ERROR_MESSAGE = "Something went wrong. Please try again.";

// Intentional application auth/permission lines (exact match, explicit list).
export const SAFE_CLIENT_ERROR_MESSAGES: ReadonlySet<string> = new Set([
  UNAUTHED_ERR_MSG,
  NOT_ADMIN_ERR_MSG,
  "Use the private company referral flow for this action",
]);

// AUTH-session-read-transient-503 (#7693): the session could not be checked because a durable read failed. Retryable;
// says nothing about the account, the cookie or the cause.
export const AUTH_TEMPORARILY_UNAVAILABLE_MSG = "We could not check your sign-in just now. Please try again.";

const NEUTRAL_BY_CODE: Partial<Record<TRPCError["code"], string>> = {
  PARSE_ERROR: "The request could not be read.",
  BAD_REQUEST: "The request was not valid.",
  UNAUTHORIZED: "Please sign in to continue.",
  FORBIDDEN: "You do not have permission to do that.",
  NOT_FOUND: "Not found.",
  METHOD_NOT_SUPPORTED: "That request method is not supported.",
  TIMEOUT: "The request took too long. Please try again.",
  CONFLICT: "That could not be done right now. Please try again.",
  PRECONDITION_FAILED: "That could not be done right now. Please try again.",
  PAYLOAD_TOO_LARGE: "The request was too large.",
  UNPROCESSABLE_CONTENT: "The request was not valid.",
  TOO_MANY_REQUESTS: "Too many requests. Please wait a moment and try again.",
  CLIENT_CLOSED_REQUEST: "The request was cancelled.",
  SERVICE_UNAVAILABLE: "This is temporarily unavailable. Please try again.",
};

/**
 * POOL-split (1 Jan 2027): a caller the request pool refused because its queue was full is a retryable condition, not a
 * server fault. It answers 503 with a neutral message, the same shape the unchecked-session refusal already uses, so a
 * client that knows what to do with a 503 does it and one that does not gets a sentence rather than a silence.
 */
export const POOL_BUSY_MSG = POOL_BUSY_MESSAGE;

/** The 503 for a pool that refused a waiter, or null when this error is something else. */
export function poolBusyError(error: unknown): TRPCError | null {
  return isPoolQueueFull(error) ? new TRPCError({ code: "SERVICE_UNAVAILABLE", message: POOL_BUSY_MSG }) : null;
}

/** The message the client may see for this error, by explicit classification. */
export function clientSafeErrorMessage(error: TRPCError): string {
  if (error.code === "INTERNAL_SERVER_ERROR") return NEUTRAL_INTERNAL_ERROR_MESSAGE;
  // Input validation from a procedure's own schema: the schema's messages.
  if (error.code === "BAD_REQUEST" && error.cause instanceof ZodError) return error.message;
  if (error.code === "SERVICE_UNAVAILABLE" && (error.message === AUTH_TEMPORARILY_UNAVAILABLE_MSG || error.message === POOL_BUSY_MSG)) return error.message;
  if ((error.code === "UNAUTHORIZED" || error.code === "FORBIDDEN") && SAFE_CLIENT_ERROR_MESSAGES.has(error.message)) {
    return error.message;
  }
  return NEUTRAL_BY_CODE[error.code] ?? NEUTRAL_INTERNAL_ERROR_MESSAGE;
}

const t = initTRPC.context<TrpcContext>().create({
  transformer: superjson,
  errorFormatter({ shape, error }) {
    // Only the routing facts the client already uses: code, status, path. No stack or cause.
    return {
      message: clientSafeErrorMessage(error),
      code: shape.code,
      data: { code: shape.data.code, httpStatus: shape.data.httpStatus, path: shape.data.path },
    };
  },
});

export const router = t.router;

/**
 * POOL-split (1 Jan 2027): every procedure runs behind this. A resolver whose database call was refused because the
 * request pool's queue was full answers 503 instead of a 500 or a 20-second silence - the bound is only worth having if
 * the answer to it is a fast, honest refusal.
 */
const refuseWhenPoolSaturated = t.middleware(async ({ next }) => {
  try {
    return await next();
  } catch (error) {
    const busy = poolBusyError(error);
    // Counted here rather than where the error is raised: this is the one place a refusal becomes an answer.
    if (busy) notePoolBusyRefusal();
    throw busy ?? error;
  }
});

export const publicProcedure = t.procedure.use(refuseWhenPoolSaturated);

/**
 * AUTH-session-read-transient-503 (#7693): a presented session that could not be checked answers a retryable 503, never
 * "signed out" and never access. A request with no session, or an invalid, expired, suspended or revoked one, is unchanged.
 */
export function refuseUncheckedSession(ctx: Pick<TrpcContext, "user" | "authUnavailable">): void {
  if (!ctx.user && ctx.authUnavailable) throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: AUTH_TEMPORARILY_UNAVAILABLE_MSG });
}

const requireUser = t.middleware(async opts => {
  const { ctx, next } = opts;

  refuseUncheckedSession(ctx);
  if (!ctx.user) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: UNAUTHED_ERR_MSG });
  }

  return next({
    ctx: {
      ...ctx,
      user: ctx.user,
    },
  });
});

export const protectedProcedure = t.procedure.use(refuseWhenPoolSaturated).use(requireUser);

export const adminProcedure = t.procedure.use(refuseWhenPoolSaturated).use(
  t.middleware(async opts => {
    const { ctx, next } = opts;

    refuseUncheckedSession(ctx);
    if (!ctx.user || ctx.user.role !== 'admin') {
      throw new TRPCError({ code: "FORBIDDEN", message: NOT_ADMIN_ERR_MSG });
    }

    return next({
      ctx: {
        ...ctx,
        user: ctx.user,
      },
    });
  }),
);
