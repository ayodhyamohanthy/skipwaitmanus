// Executable blocker probe for FEEDBACK-api §6.1, not screenshot-runtime acceptance.
// The production adapter and pinned AWS retry middleware run against an injected
// in-memory HTTP transport. No network, provider request or database write occurs.
import type { S3ClientConfig } from "@aws-sdk/client-s3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GIVE_FEEDBACK_ENABLED } from "@shared/feedback";

interface ProbeTransport {
  mode: "ack" | "lost_ack" | "late_write";
  maxAttempts: number | undefined;
  requests: string[];
  objects: Set<string>;
  pendingWrites: Array<() => void>;
}
const transport = vi.hoisted<ProbeTransport>(() => ({
  mode: "ack", maxAttempts: undefined, requests: [], objects: new Set(), pendingWrites: [],
}));

vi.mock("@aws-sdk/client-s3", async importOriginal => {
  const original = await importOriginal<typeof import("@aws-sdk/client-s3")>();
  return {
    ...original,
    S3Client: class extends original.S3Client {
      constructor(config: S3ClientConfig) {
        super({
          ...config,
          ...(transport.maxAttempts === undefined ? {} : { maxAttempts: transport.maxAttempts }),
          requestHandler: {
            async handle(request: { path: string }) {
              const key = decodeURIComponent(request.path.replace(/^\//, ""));
              transport.requests.push(key);
              const commit = () => { transport.objects.add(key); };
              if (transport.mode === "late_write") transport.pendingWrites.push(commit);
              else commit();
              if (transport.mode !== "ack") {
                // A disconnected caller cannot determine whether/when R2 commits.
                const error = new Error("probe_response_lost");
                error.name = "TimeoutError";
                throw error;
              }
              return { response: { statusCode: 200, headers: {}, body: new Uint8Array() } };
            },
          },
        });
      }
    },
  };
});

const uploadId = "1a070480-2186-400a-84b9-a36af33e7657";
const intendedKey = `feedback-screenshots/2026-12/${uploadId}.png`;
const basename = intendedKey.slice(0, -4);
const bytes = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);
const listRegisteredBasename = () => [...transport.objects].filter(key => key.startsWith(`${basename}_`));
const acknowledgePendingWrites = () => { for (const commit of transport.pendingWrites.splice(0)) commit(); };

/** Strongly consistent list/delete/relist is deliberately stronger than today's exact-key erasure port. */
function deleteAllCurrentlyVisibleObjects() {
  const before = listRegisteredBasename();
  for (const key of before) transport.objects.delete(key);
  return { deleted: before.length, remaining: listRegisteredBasename() };
}

beforeEach(() => {
  vi.resetModules();
  transport.mode = "ack";
  transport.maxAttempts = undefined;
  transport.requests = [];
  transport.objects.clear();
  transport.pendingWrites = [];
  // Synthetic fixture configuration; all requests are intercepted by handle above.
  vi.stubEnv("R2_ACCOUNT_ID", "feedback-probe");
  vi.stubEnv("R2_ACCESS_KEY_ID", "probe-access-key");
  vi.stubEnv("R2_SECRET_ACCESS_KEY", "probe-secret-key");
  vi.stubEnv("R2_BUCKET", "feedback-probe");
  vi.stubEnv("AWS_MAX_ATTEMPTS", "3");
  vi.stubEnv("AWS_RETRY_MODE", "standard");
});
afterEach(() => { vi.unstubAllEnvs(); });

describe("feedback screenshot write-settlement blocker (no live R2)", () => {
  it("ships feedback on (false is the rollback) and confirms the actual adapter's random suffix is only returned after ACK", async () => {
    expect(GIVE_FEEDBACK_ENABLED).toBe(true);
    const { storagePut } = await import("./storageCloudflare");
    const result = await storagePut(intendedKey, bytes, "image/png");
    expect(result.key).toMatch(new RegExp(`^${basename}_[0-9a-f]{8}\\.png$`));
    expect(transport.requests).toEqual([result.key]);
    expect(listRegisteredBasename()).toEqual([result.key]);
  });

  it("reproduces a stored object with no returned actual key after all default SDK attempts lose the ACK", async () => {
    transport.mode = "lost_ack";
    const { storagePut } = await import("./storageCloudflare");
    await expect(storagePut(intendedKey, bytes, "image/png")).rejects.toThrow("probe_response_lost");
    expect(transport.requests).toHaveLength(3);
    // Retries reuse the same Put key, but each is an external write attempt.
    expect(new Set(transport.requests).size).toBe(1);
    expect(listRegisteredBasename()).toHaveLength(1);
    expect(deleteAllCurrentlyVisibleObjects()).toEqual({ deleted: 1, remaining: [] });
  });

  it("reproduces resurrection after empty list/delete/relist even when the SDK permits only one attempt", async () => {
    transport.mode = "late_write";
    transport.maxAttempts = 1;
    const { storagePut } = await import("./storageCloudflare");
    await expect(storagePut(intendedKey, bytes, "image/png")).rejects.toThrow("probe_response_lost");
    expect(transport.requests).toHaveLength(1);
    expect(transport.pendingWrites).toHaveLength(1);
    expect(deleteAllCurrentlyVisibleObjects()).toEqual({ deleted: 0, remaining: [] });
    // A timeout, expired DB lease or absent object is not a provider write fence.
    acknowledgePendingWrites();
    expect(listRegisteredBasename()).toHaveLength(1);
    // A later scan can remove it, but the earlier empty scan proved no settlement.
    expect(deleteAllCurrentlyVisibleObjects()).toEqual({ deleted: 1, remaining: [] });
  });

  it("reproduces an orphan after deletion of a visible object while a previous accepted attempt is unsettled", async () => {
    transport.mode = "late_write";
    const { storagePut } = await import("./storageCloudflare");
    await expect(storagePut(intendedKey, bytes, "image/png")).rejects.toThrow("probe_response_lost");
    expect(transport.requests).toHaveLength(3);
    const firstCommit = transport.pendingWrites.shift();
    if (!firstCommit) throw new Error("Probe did not capture the first write");
    firstCommit();
    expect(deleteAllCurrentlyVisibleObjects()).toEqual({ deleted: 1, remaining: [] });
    acknowledgePendingWrites();
    expect(listRegisteredBasename()).toHaveLength(1);
  });
});
