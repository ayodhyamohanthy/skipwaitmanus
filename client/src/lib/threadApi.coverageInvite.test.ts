// ASK-conversation-coverage-invite: the waiting conversation reads the caller's own
// company-coverage invitation code off GET /api/company-referrals/mine so it can show
// the company invite instead of the friend-invite hub (D-2900, D-1004).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadThread } from "./threadApi";

vi.mock("@/lib/clarity", () => ({ trackClarityEvent: vi.fn() }));
vi.mock("@/lib/appBadge", () => ({ notifyInstallSuccess: vi.fn() }));

const token = async () => "t";
const mineRow = (extra: Record<string, unknown> = {}) => ({
  id: 42,
  companyDomain: "sigmoid.com",
  companyName: "Sigmoid",
  jobFunction: null,
  status: "pending",
  referrerId: null,
  queueStatus: "waiting_for_coverage",
  ...extra,
});
let row: Record<string, unknown>;

beforeEach(() => {
  row = mineRow();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ requests: [row] }), { status: 200, headers: { "Content-Type": "application/json" } })));
});
afterEach(() => vi.unstubAllGlobals());

describe("threadApi coverage invitation code (ASK-conversation-coverage-invite)", () => {
  it("carries the caller's coverageInviteCode from the mine row into ThreadRequest", async () => {
    row = mineRow({ coverageInviteCode: "abc123" });
    const { request } = await loadThread(42, token);
    expect(request.coverageInviteCode).toBe("abc123");
  });

  it("leaves coverageInviteCode undefined when the row has none", async () => {
    const { request } = await loadThread(42, token);
    expect(request.coverageInviteCode).toBeUndefined();
  });

  it("treats a malformed or too-long code as absent instead of failing the whole thread", async () => {
    row = mineRow({ coverageInviteCode: "x".repeat(65) });
    await expect(loadThread(42, token)).resolves.toMatchObject({ request: { coverageInviteCode: undefined } });
  });
});
