import { createServer } from "node:http";
import { connect } from "node:net";
import { describe, expect, it } from "vitest";
import { E2E_SERVER_HEADERS_TIMEOUT_MS, E2E_SERVER_KEEP_ALIVE_TIMEOUT_MS, applyE2eServerTimeouts } from "./httpServerTimeouts";

const stubServer = () => ({ keepAliveTimeout: 5_000, headersTimeout: 60_000 });

describe("applyE2eServerTimeouts (CI-e2e-keepalive-reset, D-110001)", () => {
  it("raises the e2e server keep-alive and headers timeouts above any test idle", () => {
    const server = stubServer();
    expect(applyE2eServerTimeouts(server, { NODE_ENV: "test" })).toBe(server);
    expect(server.keepAliveTimeout).toBe(65_000);
    expect(server.headersTimeout).toBe(66_000);
    expect(server.headersTimeout).toBeGreaterThan(server.keepAliveTimeout);
    expect(E2E_SERVER_KEEP_ALIVE_TIMEOUT_MS).toBe(65_000);
    expect(E2E_SERVER_HEADERS_TIMEOUT_MS).toBe(66_000);
  });

  it("leaves production, development and unset environments untouched", () => {
    for (const NODE_ENV of ["production", "development", undefined]) {
      const server = stubServer();
      applyE2eServerTimeouts(server, NODE_ENV === undefined ? {} : { NODE_ENV });
      expect(server.keepAliveTimeout, String(NODE_ENV)).toBe(5_000);
      expect(server.headersTimeout, String(NODE_ENV)).toBe(60_000);
    }
  });

  it("keeps a pooled keep-alive connection answering across an idle under short configured values", async () => {
    const server = createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end("ok");
    });
    applyE2eServerTimeouts(server, { NODE_ENV: "test" }, { keepAliveTimeoutMs: 400, headersTimeoutMs: 420 });
    expect(server.keepAliveTimeout).toBe(400);
    expect(server.headersTimeout).toBe(420);
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("server has no TCP address");
    try {
      const socket = connect(address.port, "127.0.0.1");
      await new Promise<void>((resolve, reject) => {
        socket.once("connect", resolve);
        socket.once("error", reject);
      });
      let received = "";
      socket.on("data", chunk => { received += chunk.toString("utf8"); });
      const request = (path: string) => new Promise<string>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`no response for ${path}`)), 1_500);
        const check = setInterval(() => {
          const end = received.indexOf("ok");
          if (end < 0) return;
          clearTimeout(timer);
          clearInterval(check);
          const response = received.slice(0, end + 2);
          received = received.slice(end + 2);
          resolve(response);
        }, 5);
        socket.once("error", reject);
        socket.write(`GET ${path} HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: keep-alive\r\n\r\n`);
      });
      try {
        expect(await request("/first")).toContain("200");
        await new Promise(resolve => setTimeout(resolve, 180));
        expect(await request("/second")).toContain("200");
      } finally {
        socket.destroy();
      }
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });
});
