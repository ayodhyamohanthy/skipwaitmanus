/**
 * `Container.containerFetch` wraps every transport failure from the Cloudflare container proxy in this prefix and
 * appends the runtime's own message. The tail varies: "The container is not running, consider calling start()" when
 * the instance is stopped, "the container is not listening" while its process is restarting, and others (BUG-8142:
 * referrer /settings got `Error proxying request to container: ...` on `auth.me` and `credits/summary` in the window
 * where the exact stopped-instance text did not match, so the raw plain-text 500 reached the browser as invalid JSON).
 */
const CONTAINER_PROXY_ERROR_PREFIX = "Error proxying request to container:";
/**
 * @cloudflare/containers answers this 500 when the connection to the container drops, typically because it just
 * restarted (BUG-3184: a referrer's `auth.me` read got it and the page lost its account menu).
 */
const DISCONNECTED_CONTAINER_PROXY_ERROR = "Container suddenly disconnected, try again";

export type ContainerRecoveryStub = {
  fetch(request: Request): Promise<Response>;
  start(
    startOptions?: { envVars?: Record<string, string>; entrypoint?: string[]; enableInternet?: boolean },
    waitOptions?: { portToCheck: number; signal?: AbortSignal; retries?: number; waitInterval?: number }
  ): Promise<void>;
};

function isSafeMethod(request: Request): boolean {
  const method = request.method.toUpperCase();
  return method === "GET" || method === "HEAD" || method === "OPTIONS";
}

async function isProxyDiagnostic(response: Response, diagnostic: string): Promise<boolean> {
  return response.status === 500 && (await response.clone().text()).trim() === diagnostic;
}

/** Any 500 the Cloudflare container proxy produced instead of an origin answer: same prefix, any runtime message. */
async function isContainerProxyDiagnostic(response: Response): Promise<boolean> {
  if (response.status !== 500) return false;
  return (await response.clone().text()).trim().startsWith(CONTAINER_PROXY_ERROR_PREFIX);
}

/**
 * DEPLOY-restart-503: while a deploy replaces the container, the app answers 503 for a moment before it is ready
 * (19 Dec 2026: two 503s on GET /api/jobs/results at 1,785 ms and 1,926 ms, each inside or beside a deploy run).
 * A safe request is retried once after a short wait so the visitor gets the page instead of an error.
 *
 * One retry, safe methods only, and every retry is logged: the 503 must still be visible in the log and alert
 * stream, or a clean deploy would be concluded from a stream that no longer shows the restarts.
 */
const STARTING_RETRY_DELAY_MS = 400;

/**
 * DEPLOY-validating-503 (#6295): while a deploy rolls the API container, the new instance answers product routes
 * with a retryable 503 `{ ok: false, state: "validating", service: "skipwait-api" }` and `Retry-After: 1` until its
 * schema validation passes (`server/schemaValidatingGate.ts`). The single 400 ms retry above is shorter than that
 * window: on 28 Dec 2026 live QA on /approve recorded 11 of these 503s from one page load three seconds after a
 * deploy switched the container. A safe request that gets this exact answer is retried while the container says it
 * is validating, waiting the Retry-After it names, at most VALIDATING_RETRY_ATTEMPTS times. Every other 503 keeps
 * the one 400 ms retry, mutations are never retried, and a container that never finishes validating returns its
 * 503 once the attempts are spent.
 */
export const VALIDATING_RETRY_ATTEMPTS = 5;
const VALIDATING_MAX_WAIT_MS = 1000;

async function isSchemaValidatingResponse(response: Response): Promise<boolean> {
  if (response.status !== 503) return false;
  try {
    const body = await response.clone().json() as { ok?: unknown; state?: unknown; service?: unknown };
    return body.ok === false && body.state === "validating" && body.service === "skipwait-api";
  } catch {
    return false;
  }
}

function validatingRetryDelayMs(response: Response): number {
  const raw = response.headers.get("retry-after");
  const seconds = raw === null ? NaN : Number(raw);
  if (Number.isFinite(seconds) && seconds > 0) return Math.min(seconds * 1000, VALIDATING_MAX_WAIT_MS);
  return STARTING_RETRY_DELAY_MS;
}

async function retryWhileValidating(
  container: ContainerRecoveryStub,
  request: Request,
  first: Response
): Promise<Response> {
  let last = first;
  for (let attempt = 1; attempt <= VALIDATING_RETRY_ATTEMPTS; attempt += 1) {
    await new Promise(resolve => setTimeout(resolve, validatingRetryDelayMs(last)));
    const retry = await container.fetch(request.clone());
    startingRetries += 1;
    console.warn("[container] 503 answered while the container was validating; retried", {
      path: new URL(request.url).pathname,
      attempt,
      retryStatus: retry.status,
    });
    if (!await isSchemaValidatingResponse(retry)) return retry;
    last = retry;
  }
  return last;
}

/**
 * DEPLOY-restart-503, made observable (owner, 20 Dec): a plain in-process count of the retries this process has
 * served, exposed on /api/health so a deploy or a probe can see whether the retry has ever fired. It resets when
 * the process restarts, which is honest: it describes the process that is answering.
 */
let startingRetries = 0;
export function containerStartingRetries(): number {
  return startingRetries;
}

async function retryOnceWhenStarting(
  container: ContainerRecoveryStub,
  request: Request,
  response: Response
): Promise<Response> {
  if (response.status !== 503 || !isSafeMethod(request)) return response;
  if (await isSchemaValidatingResponse(response)) return retryWhileValidating(container, request, response);
  await new Promise(resolve => setTimeout(resolve, STARTING_RETRY_DELAY_MS));
  const retry = await container.fetch(request.clone());
  startingRetries += 1;
  console.warn("[container] 503 answered while the container was starting; retried once", {
    path: new URL(request.url).pathname,
    retryStatus: retry.status,
  });
  return retry.status === 503 ? response : retry;
}

export async function fetchContainerWithStoppedRecovery(
  container: ContainerRecoveryStub,
  request: Request
): Promise<Response> {
  const first = await container.fetch(request);
  // A dropped connection may follow a restart: a safe request is sent once more, and that one attempt still gets
  // the stopped-instance recovery below. A mutation is passed on unchanged: the origin may already have applied it.
  if (isSafeMethod(request) && await isProxyDiagnostic(first, DISCONNECTED_CONTAINER_PROXY_ERROR)) {
    return retryOnceWhenStarting(container, request, await recoverProxiedContainer(container, request, await container.fetch(request)));
  }
  return retryOnceWhenStarting(container, request, await recoverProxiedContainer(container, request, first));
}

/** Bounded attempts for a request whose container-proxy diagnostic survives the first start and replay. */
export const CONTAINER_RECOVERY_ATTEMPTS = 3;
const RECOVERY_RETRY_DELAY_MS = 300;

async function startAndReplay(
  container: ContainerRecoveryStub,
  first: Response,
  replay: () => Promise<Request>,
  path: string,
  signal?: AbortSignal
): Promise<Response> {
  // A restart that is still in progress can answer with the same diagnostic once more, so the start and replay are
  // retried a bounded number of times with a short pause for the instance's monitor to catch the exit.
  let last = first;
  for (let attempt = 1; attempt <= CONTAINER_RECOVERY_ATTEMPTS; attempt += 1) {
    try {
      await container.start(undefined, {
        portToCheck: 3000,
        ...(signal ? { signal } : {}),
        retries: 8,
        waitInterval: 500,
      });
    } catch (error) {
      // start() throws when the container does not become ready in its own window; the replay below still runs
      // the library's own start-and-wait-for-ports path, which waits longer, and the failure stays logged.
      console.warn("[container] start failed while recovering a proxied container; retrying the request", {
        path,
        attempt,
        message: error instanceof Error ? error.message : String(error),
      });
    }
    const retried = await container.fetch(await replay());
    if (!await isContainerProxyDiagnostic(retried)) return retried;
    last = retried;
    if (attempt < CONTAINER_RECOVERY_ATTEMPTS) await new Promise(resolve => setTimeout(resolve, RECOVERY_RETRY_DELAY_MS));
  }
  console.warn("[container] container proxy still failing after recovery attempts", {
    path,
    attempts: CONTAINER_RECOVERY_ATTEMPTS,
  });
  return last;
}

async function recoverProxiedContainer(
  container: ContainerRecoveryStub,
  request: Request,
  first: Response
): Promise<Response> {
  if (!await isContainerProxyDiagnostic(first)) return first;
  if (!isSafeMethod(request)) {
    return new Response("Service temporarily unavailable. Retry the request safely.", {
      status: 503,
      headers: { "cache-control": "no-store", "retry-after": "1" },
    });
  }
  // Safe methods may be replayed after a container-proxy diagnostic (the request never reached the origin).
  // Mutations are never cloned or replayed: proxy wording cannot prove that the origin did not apply their effects.
  return startAndReplay(container, first, async () => request, new URL(request.url).pathname, request.signal);
}

/**
 * For requests the origin treats as idempotent (the scheduled-jobs tick, whose
 * jobRuns leases make a repeat a no-op): after a container-proxy diagnostic,
 * start the container and send a freshly built request again, bounded like a
 * safe read. The factory rebuilds the request so a body or time-bound header
 * is never reused.
 */
export async function fetchContainerReplayingIdempotent(
  container: ContainerRecoveryStub,
  makeRequest: () => Promise<Request>
): Promise<Response> {
  const request = await makeRequest();
  const first = await container.fetch(request);
  if (!await isContainerProxyDiagnostic(first)) return first;
  return startAndReplay(container, first, makeRequest, new URL(request.url).pathname);
}
