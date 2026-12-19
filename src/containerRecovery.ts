const STOPPED_CONTAINER_PROXY_ERROR = "Error proxying request to container: The container is not running, consider calling start()";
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

export async function fetchContainerWithStoppedRecovery(
  container: ContainerRecoveryStub,
  request: Request
): Promise<Response> {
  const first = await container.fetch(request);
  // A dropped connection may follow a restart: a safe request is sent once more, and that one attempt still gets
  // the stopped-instance recovery below. A mutation is passed on unchanged: the origin may already have applied it.
  if (isSafeMethod(request) && await isProxyDiagnostic(first, DISCONNECTED_CONTAINER_PROXY_ERROR)) {
    return recoverStoppedContainer(container, request, await container.fetch(request));
  }
  return recoverStoppedContainer(container, request, first);
}

async function recoverStoppedContainer(
  container: ContainerRecoveryStub,
  request: Request,
  first: Response
): Promise<Response> {
  if (!await isProxyDiagnostic(first, STOPPED_CONTAINER_PROXY_ERROR)) return first;
  if (!isSafeMethod(request)) {
    return new Response("Service temporarily unavailable. Retry the request safely.", {
      status: 503,
      headers: { "cache-control": "no-store", "retry-after": "1" },
    });
  }

  // Safe methods may be replayed after the exact stopped-instance diagnostic.
  // Mutations are never cloned or replayed: proxy wording cannot prove that the
  // origin did not apply their effects.
  await container.start(undefined, {
    portToCheck: 3000,
    signal: request.signal,
    retries: 8,
    waitInterval: 500,
  });
  return container.fetch(request);
}

/**
 * For requests the origin treats as idempotent (the scheduled-jobs tick, whose
 * jobRuns leases make a repeat a no-op): after the exact stopped-instance
 * diagnostic, start the container and send a freshly built request once.
 * The factory rebuilds the request so a body or time-bound header is never
 * reused.
 */
export async function fetchContainerReplayingIdempotent(
  container: ContainerRecoveryStub,
  makeRequest: () => Promise<Request>
): Promise<Response> {
  const first = await container.fetch(await makeRequest());
  if (first.status !== 500) return first;
  const diagnostic = await first.clone().text();
  if (diagnostic.trim() !== STOPPED_CONTAINER_PROXY_ERROR) return first;
  await container.start(undefined, { portToCheck: 3000, retries: 8, waitInterval: 500 });
  return container.fetch(await makeRequest());
}
