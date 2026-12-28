import { describe, expect, it, vi } from "vitest";
import { containerStartingRetries, fetchContainerWithStoppedRecovery } from "../src/containerRecovery";

const stopped = "Error proxying request to container: The container is not running, consider calling start()";
// @cloudflare/containers answers this when the connection drops because the container just restarted (BUG-3184).
const disconnected = "Container suddenly disconnected, try again";

describe("Cloudflare stopped container recovery", () => {
  it("starts once and replays a safe request once for the exact stopped diagnostic", async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(new Response(stopped, { status: 500 }))
      .mockResolvedValueOnce(new Response("ready", { status: 200 }));
    const start = vi.fn().mockResolvedValue(undefined);
    const request = new Request("https://skipwait.me/api/health");

    const response = await fetchContainerWithStoppedRecovery({ fetch, start }, request);

    expect(response.status).toBe(200);
    expect(await response.text()).toBe("ready");
    expect(start).toHaveBeenCalledTimes(1);
    expect(start).toHaveBeenCalledWith(undefined, expect.objectContaining({ portToCheck: 3000 }));
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[1][0]).toBe(request);
  });

  it.each(["POST", "PATCH", "PUT", "DELETE"])("never starts or replays %s after an ambiguous proxy 500", async (method) => {
    const fetch = vi.fn().mockResolvedValue(new Response(stopped, { status: 500 }));
    const start = vi.fn();
    const request = new Request("https://skipwait.me/api/payment-webhooks/chargebee", { method, body: "payload" });

    const response = await fetchContainerWithStoppedRecovery({ fetch, start }, request);

    expect(response.status).toBe(503);
    expect(response.headers.get("retry-after")).toBe("1");
    expect(start).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("retries a safe request once when the container answers 503 while starting, and says so", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetch = vi.fn()
      .mockResolvedValueOnce(new Response("starting", { status: 503 }))
      .mockResolvedValueOnce(new Response("jobs", { status: 200 }));
    const start = vi.fn().mockResolvedValue(undefined);
    const request = new Request("https://skipwait.me/api/jobs/results?location=India&offset=0");

    const response = await fetchContainerWithStoppedRecovery({ fetch, start }, request);

    expect(response.status).toBe(200);
    expect(await response.text()).toBe("jobs");
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(start).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("503 answered while the container was starting"), expect.objectContaining({ path: "/api/jobs/results", retryStatus: 200 }));
    warn.mockRestore();
  });

  it("returns the 503 when the one retry is still starting, so the failure is never hidden", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetch = vi.fn().mockResolvedValue(new Response("starting", { status: 503 }));
    const start = vi.fn().mockResolvedValue(undefined);
    const request = new Request("https://skipwait.me/api/jobs/results");

    const response = await fetchContainerWithStoppedRecovery({ fetch, start }, request);

    expect(response.status).toBe(503);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it.each(["POST", "PATCH", "PUT", "DELETE"])("never retries %s on a 503: the origin may have applied it", async (method) => {
    const fetch = vi.fn().mockResolvedValue(new Response("starting", { status: 503 }));
    const start = vi.fn();
    const request = new Request("https://skipwait.me/api/payment-webhooks/chargebee", { method, body: "payload" });

    const response = await fetchContainerWithStoppedRecovery({ fetch, start }, request);

    expect(response.status).toBe(503);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(start).not.toHaveBeenCalled();
  });

  it("does not clone or consume an upload body", async () => {
    let pulled = false;
    const body = new ReadableStream({ pull(controller) { pulled = true; controller.enqueue(new Uint8Array([1])); controller.close(); } });
    const request = new Request("https://skipwait.me/api/upload", { method: "POST", body, duplex: "half" } as RequestInit);
    const fetch = vi.fn().mockResolvedValue(new Response(stopped, { status: 500 }));
    const start = vi.fn();

    const response = await fetchContainerWithStoppedRecovery({ fetch, start }, request);

    expect(response.status).toBe(503);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(start).not.toHaveBeenCalled();
    expect(request.bodyUsed).toBe(false);
  });

  it("does not start or retry for an application 500", async () => {
    const original = new Response("internal server error", { status: 500 });
    const fetch = vi.fn().mockResolvedValue(original);
    const start = vi.fn();

    const response = await fetchContainerWithStoppedRecovery(
      { fetch, start },
      new Request("https://skipwait.me/api/health")
    );

    expect(response).toBe(original);
    expect(start).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("replays a safe request once when the container connection dropped (BUG-3184)", async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(new Response(disconnected, { status: 500 }))
      .mockResolvedValueOnce(new Response('{"result":{}}', { status: 200 }));
    const start = vi.fn();
    const request = new Request("https://skipwait.me/api/trpc/auth.me");

    const response = await fetchContainerWithStoppedRecovery({ fetch, start }, request);

    expect(response.status).toBe(200);
    expect(await response.text()).toBe('{"result":{}}');
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[1][0]).toBe(request);
    expect(start).not.toHaveBeenCalled();
  });

  it("starts the container when the replay after a dropped connection finds it stopped", async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(new Response(disconnected, { status: 500 }))
      .mockResolvedValueOnce(new Response(stopped, { status: 500 }))
      .mockResolvedValueOnce(new Response("ready", { status: 200 }));
    const start = vi.fn().mockResolvedValue(undefined);

    const response = await fetchContainerWithStoppedRecovery({ fetch, start }, new Request("https://skipwait.me/api/trpc/auth.me"));

    expect(response.status).toBe(200);
    expect(start).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("replays a dropped connection only once", async () => {
    const fetch = vi.fn().mockImplementation(async () => new Response(disconnected, { status: 500 }));
    const start = vi.fn();

    const response = await fetchContainerWithStoppedRecovery({ fetch, start }, new Request("https://skipwait.me/api/trpc/auth.me"));

    expect(response.status).toBe(500);
    expect(await response.text()).toBe(disconnected);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(start).not.toHaveBeenCalled();
  });

  it.each(["POST", "PATCH", "PUT", "DELETE"])("never replays %s after a dropped connection: the origin may have applied it", async (method) => {
    const original = new Response(disconnected, { status: 500 });
    const fetch = vi.fn().mockResolvedValue(original);
    const start = vi.fn();
    const request = new Request("https://skipwait.me/api/company-referrals", { method, body: "payload" });

    const response = await fetchContainerWithStoppedRecovery({ fetch, start }, request);

    expect(response).toBe(original);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(start).not.toHaveBeenCalled();
    expect(request.bodyUsed).toBe(false);
  });

  it("does not retry a successful response", async () => {
    const fetch = vi.fn().mockResolvedValue(new Response("ok"));
    const start = vi.fn();
    const response = await fetchContainerWithStoppedRecovery(
      { fetch, start },
      new Request("https://skipwait.me/api/health")
    );
    expect(await response.text()).toBe("ok");
    expect(start).not.toHaveBeenCalled();
  });
});

// DEPLOY-restart-503 observability (owner, 20 Dec): the count is the number on /api/health, so it must move for a
// retry that ran and stay put for a 503 that was not retried (an unsafe method).
describe("Cloudflare container retry counter", () => {
  it("counts a retry it served, and only a retry", async () => {
    const before = containerStartingRetries();
    const fetch = vi.fn()
      .mockResolvedValueOnce(new Response("starting", { status: 503 }))
      .mockResolvedValueOnce(new Response("ok", { status: 200 }));
    const response = await fetchContainerWithStoppedRecovery({ fetch, start: vi.fn() }, new Request("https://skipwait.me/api/jobs/results"));
    expect(response.status).toBe(200);
    expect(containerStartingRetries()).toBe(before + 1);

    const post = vi.fn().mockResolvedValue(new Response("starting", { status: 503 }));
    const posted = await fetchContainerWithStoppedRecovery({ fetch: post, start: vi.fn() }, new Request("https://skipwait.me/api/jobs/results", { method: "POST" }));
    expect(posted.status).toBe(503);
    expect(containerStartingRetries()).toBe(before + 1);
  });
});
