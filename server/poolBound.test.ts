// @vitest-environment node
// POOL-split (1 Jan 2027): the request pool had no bound on waiting for a connection. Ten connections, no queue limit,
// no acquisition timeout - a caller queued until the client gave up, which is what a 20-second silence looks like from
// the outside. This is the test that would have caught it: more callers than the pool can serve, and the ones past the
// bound refused quickly rather than queued.
//
// It runs against a socket that accepts and never speaks MySQL, so every connection stays pending and the pool is
// saturated deterministically with no database, no credentials and no network. The limits are the production ones -
// REQUEST_POOL_CONNECTION_LIMIT connections and REQUEST_POOL_QUEUE_LIMIT waiters, both derived in dbPoolSizing.ts - so
// the test saturates the same shape the site runs rather than a shape it used to run.
import { createServer, type AddressInfo, type Socket } from "node:net";
import mysql from "mysql2/promise";
import { describe, expect, it } from "vitest";
import { isPoolQueueFull, REQUEST_POOL_CONNECTION_LIMIT, REQUEST_POOL_QUEUE_LIMIT } from "./db";
import { POOL_BUSY_MSG, poolBusyError } from "./_core/trpc";

const CONNECTION_LIMIT = REQUEST_POOL_CONNECTION_LIMIT;

async function silentServer(): Promise<{ port: number; close: () => void }> {
  const sockets: Socket[] = [];
  const server = createServer(socket => {
    sockets.push(socket);
    socket.on("error", () => undefined);
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    port,
    close: () => {
      for (const socket of sockets) socket.destroy();
      server.close();
    },
  };
}

describe("the request pool's queue bound", () => {
  it("refuses the caller past ten connections plus the queue, quickly, instead of queueing it", async () => {
    const silent = await silentServer();
    const pool = mysql.createPool({
      host: "127.0.0.1",
      port: silent.port,
      user: "u",
      password: "p",
      database: "d",
      connectionLimit: CONNECTION_LIMIT,
      waitForConnections: true,
      queueLimit: REQUEST_POOL_QUEUE_LIMIT,
      connectTimeout: 30_000,
    });
    try {
      // Ten connections opening and twenty waiters queued behind them: everything the pool will accept.
      const held = Array.from({ length: CONNECTION_LIMIT + REQUEST_POOL_QUEUE_LIMIT }, () =>
        pool.query("SELECT 1").then(() => undefined, () => undefined),
      );
      const started = Date.now();
      const refused = await pool.query("SELECT 1").then(() => null, (error: unknown) => error);
      const waited = Date.now() - started;
      expect(refused).not.toBeNull();
      expect(isPoolQueueFull(refused)).toBe(true);
      // Refused, not queued: the whole point is that this is fast enough to answer rather than to time out.
      expect(waited).toBeLessThan(1_000);
      void Promise.allSettled(held);
    } finally {
      silent.close();
      void pool.end().catch(() => undefined);
    }
  }, 20_000);

  it("turns that refusal into a retryable 503 rather than a 500", () => {
    const busy = poolBusyError(new Error("Queue limit reached"));
    expect(busy?.code).toBe("SERVICE_UNAVAILABLE");
    expect(busy?.message).toBe(POOL_BUSY_MSG);
    // Drizzle wraps the driver's refusal in a DrizzleQueryError whose cause is the mysql2 error (BUG-8041).
    expect(isPoolQueueFull(new Error("Failed query: select 1", { cause: new Error("Queue limit reached.") }))).toBe(true);
    // Anything that is not the pool's refusal is left exactly as it was.
    expect(poolBusyError(new Error("connect ECONNREFUSED 127.0.0.1:3306"))).toBeNull();
    expect(poolBusyError(undefined)).toBeNull();
  });
});
