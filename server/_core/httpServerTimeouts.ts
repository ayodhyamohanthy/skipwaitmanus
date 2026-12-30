// CI-e2e-keepalive-reset (D-110001, issue #5391): a Playwright APIRequestContext pools sockets; Node's
// default 5 s keepAliveTimeout can close an idle socket just as a cleanup POST reuses it (ECONNRESET).
// The e2e server runs with NODE_ENV=test, so raise both timeouts there only; production keeps Node's defaults.

export const E2E_SERVER_KEEP_ALIVE_TIMEOUT_MS = 65_000;
export const E2E_SERVER_HEADERS_TIMEOUT_MS = 66_000;

export type E2eServerTimeoutOverrides = {
  keepAliveTimeoutMs?: number;
  headersTimeoutMs?: number;
};

export function applyE2eServerTimeouts<T extends { keepAliveTimeout: number; headersTimeout: number }>(
  server: T,
  env: NodeJS.ProcessEnv = process.env,
  overrides: E2eServerTimeoutOverrides = {},
): T {
  if (env.NODE_ENV !== "test") return server;
  const keepAlive = overrides.keepAliveTimeoutMs ?? E2E_SERVER_KEEP_ALIVE_TIMEOUT_MS;
  const headers = overrides.headersTimeoutMs ?? E2E_SERVER_HEADERS_TIMEOUT_MS;
  server.keepAliveTimeout = keepAlive;
  server.headersTimeout = Math.max(headers, keepAlive + 1);
  return server;
}
